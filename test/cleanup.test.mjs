#!/usr/bin/env node
/**
 * file-cleanup 的测试。
 *
 * 全部在临时目录里跑，用完即删：不会碰真实工作区，也不会碰真实的 DSH_HOME。
 *
 *   node test/cleanup.test.mjs
 */

import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { zstdCompressSync } from 'node:zlib';

import {
	CleanupError,
	SCOPES,
	classifyFileName,
	clean,
	dshHomePath,
	isCacheDirName,
	isSkippedDirName,
	isWithin,
	revalidateClaims,
	resolvePlan,
	scan,
	validateRoot,
} from '../lib/core.js';
import { apply, handleRequest, listWorkspaces } from '../lib/index.js';

/** 建一个临时父目录，注册退出时清理。 */
const parents = [];
function makeParent() {
	const dir = mkdtempSync(join(tmpdir(), 'file-cleanup-test-'));
	parents.push(dir);
	return dir;
}
process.on('exit', () => {
	for (const dir of parents) {
		try {
			rmSync(dir, { recursive: true, force: true });
		} catch {
			/* 忽略 */
		}
	}
});

/** 写文件（自动建父目录）。 */
function write(path, content = 'x') {
	mkdirSync(join(path, '..'), { recursive: true });
	writeFileSync(path, content, 'utf8');
}

/** 建目录。 */
function mkdir(path) {
	mkdirSync(path, { recursive: true });
}

/** 建一个附件对象文件（content-addressed：前两位目录 + 64 位 hash，没有扩展名）。 */
function addAttachment(home, hash, content = 'image') {
	const file = join(home, 'attachments', 'v1', 'objects', hash.slice(0, 2), hash);
	write(file, content);
	return file;
}

/** 写一条会话日志；默认 zstd 压缩，与 DSH 的 session.v4.jsonl.zstd 一致。 */
function writeSessionLog(home, id, rows, compressed = true) {
	const file = join(home, 'sessions', 'project', id, 'session.v4.jsonl.zstd');
	mkdir(join(file, '..'));
	const body = Buffer.from(rows.map((row) => JSON.stringify(row)).join('\n'), 'utf8');
	writeFileSync(file, compressed ? zstdCompressSync(body) : body);
	return file;
}

/** 一条带 tool-call 的 assistant 记录（tool/result 靠 callId 反查工具名）。 */
function toolCalls(calls) {
	return {
		type: 'assistant/message',
		data: {
			message: {
				content: calls.map(([id, name]) => ({ type: 'tool-call', id, name })),
			},
		},
	};
}

/** 一条 Computer Use 截图的嵌套 PTC dispatch 记录。 */
function cuaDispatch(hash, method = 'screenshot') {
	return {
		type: 'tool/ptc-dispatch',
		data: {
			name: 'cua',
			arguments: { method },
			content: [
				{ type: 'image', attachment: { attachmentId: `sha256:${hash}`, mediaType: 'image/webp' } },
			],
		},
	};
}

/** 一条带图片附件的 tool/result 记录。 */
function imageResult(callId, hashes) {
	return {
		type: 'tool/result',
		data: {
			message: {
				toolCallId: callId,
				content: hashes.map((hash) => ({
					type: 'image',
					attachment: { attachmentId: `sha256:${hash}`, mediaType: 'image/webp' },
				})),
			},
		},
	};
}

// ── 规则表 ─────────────────────────────────────────────────────────────────

test('文件类别判定只覆盖白名单，普通文件一律不命中', () => {
	assert.equal(classifyFileName('a.tmp'), 'temp');
	assert.equal(classifyFileName('a.TEMP'), 'temp');
	assert.equal(classifyFileName('report.docx~'), 'temp');
	assert.equal(classifyFileName('~$report.docx'), 'temp');
	assert.equal(classifyFileName('setup.crdownload'), 'temp');
	assert.equal(classifyFileName('hs_err_pid1234.log'), 'temp');
	assert.equal(classifyFileName('weird.$$$'), 'temp');

	assert.equal(classifyFileName('Thumbs.db'), 'noise');
	assert.equal(classifyFileName('.DS_Store'), 'noise');
	assert.equal(classifyFileName('desktop.ini'), 'noise');
	assert.equal(classifyFileName('npm-debug.log'), 'noise');
	assert.equal(classifyFileName('patch.orig'), 'noise');
	assert.equal(classifyFileName('.eslintcache'), 'noise');

	assert.equal(classifyFileName('main.rs'), null);
	assert.equal(classifyFileName('README.md'), null);
	assert.equal(classifyFileName('cordis.patch.yml'), null);
	assert.equal(classifyFileName('data.json'), null);
	assert.equal(classifyFileName('.credentials.yaml'), null);
	assert.equal(classifyFileName('core.js'), null);

	assert.equal(isCacheDirName('__pycache__'), true);
	assert.equal(isCacheDirName('.pytest_cache'), true);
	assert.equal(isCacheDirName('.cache'), true);
	assert.equal(isCacheDirName('cache'), false);
	assert.equal(isCacheDirName('src'), false);

	assert.equal(isSkippedDirName('node_modules'), true);
	assert.equal(isSkippedDirName('.git'), true);
	assert.equal(isSkippedDirName('src'), false);
});

test('isWithin 只认严格子路径', () => {
	assert.equal(isWithin('D:\\a\\b\\c', 'D:\\a\\b'), true);
	assert.equal(isWithin('D:\\a\\b', 'D:\\a\\b'), false);
	assert.equal(isWithin('D:\\a', 'D:\\a\\b'), false);
	assert.equal(isWithin('D:\\other\\c', 'D:\\a\\b'), false);
});

test('validateRoot 拒绝卷根与不存在的路径', () => {
	assert.equal(validateRoot('D:\\'), null);
	assert.equal(validateRoot('/'), null);
	assert.equal(validateRoot(''), null);
	assert.equal(validateRoot(undefined), null);
	const parent = makeParent();
	mkdir(join(parent, 'ws'));
	assert.equal(validateRoot(join(parent, 'ws')), join(parent, 'ws'));
	assert.equal(validateRoot(join(parent, 'missing')), null);
	// 只要 allowMissing 就可以接受不存在的路径（用于定位 DSH_HOME）
	assert.equal(validateRoot(join(parent, 'missing'), { allowMissing: true }), join(parent, 'missing'));
});

// ── 工作区范围 ─────────────────────────────────────────────────────────────

test('resolvePlan：没有可用工作区时报错，非法工作区只记警告', () => {
	assert.throws(
		() => resolvePlan({ scope: SCOPES.WORKSPACES, dshHome: 'D:\\DSH_HOME', workspaces: [] }),
		(error) => error instanceof CleanupError && error.code === 'no-workspace',
	);
	const parent = makeParent();
	mkdir(join(parent, 'ws'));
	const plan = resolvePlan({
		scope: SCOPES.WORKSPACES,
		dshHome: join(parent, 'home'),
		workspaces: [
			{ path: join(parent, 'ws'), title: 'ws' },
			{ path: join(parent, 'nope'), title: 'nope' },
			{ path: 'D:\\', title: 'drive' },
		],
	});
	assert.deepEqual(plan.roots, [join(parent, 'ws')]);
	assert.equal(plan.warnings.length, 2);
});

test('工作区扫描：删掉垃圾，其它文件逐字节不变，范围外的兄弟目录不受影响', async () => {
	const parent = makeParent();
	const ws = join(parent, 'ws');
	const outside = join(parent, 'outside');

	write(join(ws, 'src', 'main.js'), 'console.log(1)\n');
	write(join(ws, 'README.md'), '# hi\n');
	write(join(ws, 'tmp', 'build.tmp'), 'junk');
	write(join(ws, 'tmp', 'keep.txt'), 'keep');
	write(join(ws, 'Thumbs.db'), 'junk');
	write(join(ws, 'src', 'scratch.txt~'), 'junk');
	write(join(ws, 'py', '__pycache__', 'mod.cpython-311.pyc'), 'junk');
	write(join(ws, 'py', 'mod.py'), 'print(1)\n');
	write(join(ws, '.git', 'objects', 'a.tmp'), 'must stay');
	write(join(ws, 'node_modules', 'pkg', 'index.tmp'), 'must stay');
	write(join(outside, 'other.tmp'), 'must stay');

	const plan = resolvePlan({ scope: SCOPES.WORKSPACES, dshHome: join(parent, 'home'), workspaces: [{ path: ws, title: 'ws' }] });
	const preview = await scan(plan);
	assert.equal(preview.totals.files, 3, JSON.stringify(preview.items));
	assert.equal(preview.totals.dirs, 1);
	const junk = preview.items.map((item) => item.path.replace(ws, '').replaceAll('\\', '/'));
	assert.ok(junk.includes('/tmp/build.tmp'));
	assert.ok(junk.includes('/Thumbs.db'));
	assert.ok(junk.includes('/src/scratch.txt~'));
	assert.ok(junk.includes('/py/__pycache__'));

	const result = await clean(plan);
	assert.equal(result.removedFileCount, 3);
	assert.equal(result.removedDirCount, 1);
	assert.equal(result.failureCount, 0);

	assert.equal(existsSync(join(ws, 'tmp', 'build.tmp')), false);
	assert.equal(existsSync(join(ws, 'Thumbs.db')), false);
	assert.equal(existsSync(join(ws, 'src', 'scratch.txt~')), false);
	assert.equal(existsSync(join(ws, 'py', '__pycache__')), false);

	// 没被判定成垃圾的东西必须原样还在。
	assert.equal(readFileSync(join(ws, 'src', 'main.js'), 'utf8'), 'console.log(1)\n');
	assert.equal(readFileSync(join(ws, 'README.md'), 'utf8'), '# hi\n');
	assert.equal(readFileSync(join(ws, 'tmp', 'keep.txt'), 'utf8'), 'keep');
	assert.equal(readFileSync(join(ws, 'py', 'mod.py'), 'utf8'), 'print(1)\n');
	assert.equal(readFileSync(join(ws, '.git', 'objects', 'a.tmp'), 'utf8'), 'must stay');
	assert.equal(readFileSync(join(ws, 'node_modules', 'pkg', 'index.tmp'), 'utf8'), 'must stay');
	assert.equal(readFileSync(join(outside, 'other.tmp'), 'utf8'), 'must stay');
});

test('只回收「本次删除后变空」的目录，原本就存在的空目录不动', async () => {
	const parent = makeParent();
	const ws = join(parent, 'ws');
	mkdir(join(ws, 'logs', 'nested'));
	write(join(ws, 'logs', 'nested', 'run.tmp'), 'junk');
	mkdir(join(ws, 'placeholder')); // 本来就空的目录

	const plan = resolvePlan({ scope: SCOPES.WORKSPACES, dshHome: join(parent, 'home'), workspaces: [{ path: ws }] });
	const result = await clean(plan);
	assert.equal(result.removedFileCount, 1);
	assert.ok(result.removedEmptyDirCount >= 2, `应回收 logs/nested 与 logs，实际 ${result.removedEmptyDirCount}`);
	assert.equal(existsSync(join(ws, 'logs')), false);
	assert.equal(existsSync(join(ws, 'placeholder')), true);
	assert.equal(existsSync(ws), true, '工作区根目录本身绝不能被删');
});

test('符号链接 / 目录联接不跟随、不删除', async (t) => {
	const parent = makeParent();
	const ws = join(parent, 'ws');
	const outside = join(parent, 'outside');
	write(join(outside, 'secret.tmp'), 'must stay');
	mkdir(ws);
	try {
		symlinkSync(outside, join(ws, 'link'), 'junction');
	} catch {
		// 显式跳过：以前这里静默 return，测试照样打 ✔，等于骗自己覆盖过了。
		t.skip('本机建不了符号链接 / 目录联接，跳过这条');
		return;
	}

	const plan = resolvePlan({ scope: SCOPES.WORKSPACES, dshHome: join(parent, 'home'), workspaces: [{ path: ws }] });
	const preview = await scan(plan);
	assert.equal(preview.items.length, 0, '链接目标里的文件不该进候选');
	const result = await clean(plan, { items: preview.items });
	assert.equal(result.failureCount, 0);
	assert.equal(readFileSync(join(outside, 'secret.tmp'), 'utf8'), 'must stay');
	assert.equal(existsSync(join(ws, 'link')), true, '链接本身也不动');
});

test('扫描不会越出选中根目录', async () => {
	const parent = makeParent();
	const ws = join(parent, 'ws');
	write(join(ws, 'a.tmp'), 'junk');
	write(join(parent, 'sibling.tmp'), 'must stay');
	const plan = resolvePlan({ scope: SCOPES.WORKSPACES, dshHome: join(parent, 'home'), workspaces: [{ path: ws }] });
	const preview = await scan(plan);
	assert.equal(preview.totals.files, 1);
	assert.equal(preview.items[0].path, join(ws, 'a.tmp'));
	await clean(plan);
	assert.equal(readFileSync(join(parent, 'sibling.tmp'), 'utf8'), 'must stay');
});

// ── DSH_HOME 范围 ──────────────────────────────────────────────────────────

test('DSH_HOME：只回收 cache 与垃圾，会话 / 存储 / profile / 附件一动不碰', async () => {
	const parent = makeParent();
	const home = join(parent, 'home');
	write(join(home, '.credentials.yaml'), 'secret');
	write(join(home, 'AGENTS.md'), '# rules');
	write(join(home, 'sessions', 'p', 'session-1', 'session.jsonl'), 'log');
	write(join(home, 'sessions', 'p', 'session-1', 'session.jsonl.tmp'), 'log');
	write(join(home, 'storages', 'workspace.json'), '{}');
	write(join(home, 'profiles', 'desktop', 'package.json'), '{}');
	write(join(home, 'profiles', 'desktop', 'node_modules', 'x', 'y.tmp'), 'dep');
	write(join(home, 'attachments', 'blob', 'abc'), 'blob');
	write(join(home, 'dsh-runtimes', 'node', 'cache', 'a.tmp'), 'runtime');
	write(join(home, 'cache', 'attachments', 'request-images', 'aa', 'hash'), 'image');
	write(join(home, 'logs', 'debug.tmp'), 'junk');
	write(join(home, 'notes.txt~'), 'junk');

	const plan = resolvePlan({ scope: SCOPES.DSH_HOME, dshHome: home, workspaces: [] });
	const preview = await scan(plan);
	// cache/attachments（整个目录）+ logs/debug.tmp + notes.txt~
	assert.equal(preview.totals.files, 2);
	assert.equal(preview.totals.dirs, 1);

	const result = await clean(plan);
	assert.equal(result.removedFileCount, 2);
	assert.equal(result.removedDirCount, 1);

	assert.equal(existsSync(join(home, 'cache')), true, 'cache 目录本身保留');
	assert.equal(existsSync(join(home, 'cache', 'attachments')), false, 'cache 内容清空');
	assert.equal(existsSync(join(home, 'logs', 'debug.tmp')), false);
	assert.equal(existsSync(join(home, 'notes.txt~')), false);

	assert.equal(readFileSync(join(home, '.credentials.yaml'), 'utf8'), 'secret');
	assert.equal(readFileSync(join(home, 'AGENTS.md'), 'utf8'), '# rules');
	assert.equal(readFileSync(join(home, 'sessions', 'p', 'session-1', 'session.jsonl'), 'utf8'), 'log');
	assert.equal(readFileSync(join(home, 'sessions', 'p', 'session-1', 'session.jsonl.tmp'), 'utf8'), 'log', '会话目录整棵不动');
	assert.equal(existsSync(join(home, 'storages', 'workspace.json')), true);
	assert.equal(existsSync(join(home, 'profiles', 'desktop', 'package.json')), true);
	assert.equal(existsSync(join(home, 'profiles', 'desktop', 'node_modules', 'x', 'y.tmp')), true);
	assert.equal(existsSync(join(home, 'attachments', 'blob', 'abc')), true);
	assert.equal(existsSync(join(home, 'dsh-runtimes', 'node', 'cache', 'a.tmp')), true);
	assert.equal(existsSync(home), true);
});

test('Computer Use 截图：只删会话记录明确的 CUA 截图，其它附件与未引用对象不动', async () => {
	const parent = makeParent();
	const home = join(parent, 'home');
	const shot = 'a'.repeat(64);
	const userImage = 'b'.repeat(64);
	const orphan = 'c'.repeat(64);
	const shotFile = addAttachment(home, shot, 'shot');
	const userFile = addAttachment(home, userImage, 'user');
	const orphanFile = addAttachment(home, orphan, 'orphan');
	writeSessionLog(home, 's-cua', [
		toolCalls([
			['call-cua', 'cua_run_code'],
			['call-read', 'read_image'],
		]),
		cuaDispatch(shot),
		imageResult('call-cua', [shot]),
		imageResult('call-read', [userImage]),
	]);

	const plan = resolvePlan({ scope: SCOPES.DSH_HOME, dshHome: home });
	const preview = await scan(plan);
	const shots = preview.items.filter((item) => item.category === 'cuaScreenshot');
	assert.deepEqual(shots.map((item) => item.path), [shotFile]);
	assert.equal(preview.categories.cuaScreenshot.count, 1);
	assert.equal(preview.categories.cuaScreenshot.bytes, 4);
	assert.equal(preview.totals.files, 1);

	const result = await clean(plan, { items: preview.items });
	assert.equal(result.removedFileCount, 1);
	assert.equal(result.failureCount, 0);
	assert.equal(existsSync(shotFile), false, 'CUA 截图附件被删除');
	assert.equal(readFileSync(userFile, 'utf8'), 'user', 'read_image 使用的附件不动');
	assert.equal(readFileSync(orphanFile, 'utf8'), 'orphan', '会话记录没有指向的对象不能靠猜删除');
});

test('Computer Use 截图：旧式 cua 结果与 cua_run_code 结果都能识别，共享附件保留', async () => {
	const parent = makeParent();
	const home = join(parent, 'home');
	const direct = 'd'.repeat(64);
	const program = 'e'.repeat(64);
	const shared = 'f'.repeat(64);
	const directFile = addAttachment(home, direct, 'direct');
	const programFile = addAttachment(home, program, 'program');
	const sharedFile = addAttachment(home, shared, 'shared');
	writeSessionLog(home, 's-mixed', [
		toolCalls([
			['call-direct', 'cua'],
			['call-program', 'cua_run_code'],
			['call-read', 'read_image'],
		]),
		// 没有 tool/ptc-dispatch，模拟旧日志 / 直接调用：靠 tool/result 的工具名兜底。
		imageResult('call-direct', [direct, shared]),
		imageResult('call-program', [program, shared]),
		imageResult('call-read', [shared]),
	]);

	const plan = resolvePlan({ scope: SCOPES.DSH_HOME, dshHome: home });
	const preview = await scan(plan);
	const shotPaths = new Set(
		preview.items.filter((item) => item.category === 'cuaScreenshot').map((item) => item.path),
	);
	assert.deepEqual(shotPaths, new Set([directFile, programFile]));
	assert.equal(preview.categories.cuaScreenshot.count, 2, '同一个附件被多份日志引用只算一次');

	const result = await clean(plan, { items: preview.items });
	assert.equal(result.failureCount, 0);
	assert.equal(existsSync(directFile), false);
	assert.equal(existsSync(programFile), false);
	assert.equal(readFileSync(sharedFile, 'utf8'), 'shared', '同一附件还被非 CUA 记录引用时必须保留');
});

test('Computer Use 截图：通用 run_code 调 tools.cua 时靠嵌套记录认领，程序里的其它图片保留', async () => {
	const parent = makeParent();
	const home = join(parent, 'home');
	const shot = '6'.repeat(64);
	const otherImage = '7'.repeat(64);
	const shotFile = addAttachment(home, shot, 'shot');
	const otherFile = addAttachment(home, otherImage, 'other');
	writeSessionLog(home, 's-run-code', [
		toolCalls([['call-run', 'run_code']]),
		cuaDispatch(shot),
		// run_code 的顶层结果同时回显了 CUA 截图和程序里读到的另一张图。
		imageResult('call-run', [shot, otherImage]),
	]);

	const plan = resolvePlan({ scope: SCOPES.DSH_HOME, dshHome: home });
	const preview = await scan(plan);
	const shots = preview.items.filter((item) => item.category === 'cuaScreenshot');
	assert.deepEqual(shots.map((item) => item.path), [shotFile]);
	const result = await clean(plan, { items: preview.items });
	assert.equal(result.failureCount, 0);
	assert.equal(existsSync(shotFile), false);
	assert.equal(readFileSync(otherFile, 'utf8'), 'other', '没有 cua 截图 dispatch 证据的图片不动');
});

test('Computer Use 截图：回传清单不被信任，伪造的附件路径会被拒绝', async () => {
	const parent = makeParent();
	const home = join(parent, 'home');
	const shot = '1'.repeat(64);
	const userImage = '2'.repeat(64);
	const orphan = '3'.repeat(64);
	const shotFile = addAttachment(home, shot, 'shot');
	const userFile = addAttachment(home, userImage, 'user');
	const orphanFile = addAttachment(home, orphan, 'orphan');
	writeSessionLog(home, 's-forged', [
		toolCalls([
			['call-cua', 'cua_run_code'],
			['call-read', 'read_image'],
		]),
		cuaDispatch(shot),
		imageResult('call-cua', [shot]),
		imageResult('call-read', [userImage]),
	]);

	const plan = resolvePlan({ scope: SCOPES.DSH_HOME, dshHome: home });
	await scan(plan);
	const result = await clean(plan, {
		items: [{ path: shotFile }, { path: userFile }, { path: orphanFile }],
	});
	assert.equal(result.removedFileCount, 1);
	assert.equal(result.failureCount, 2);
	assert.equal(existsSync(shotFile), false);
	assert.equal(existsSync(userFile), true);
	assert.equal(existsSync(orphanFile), true);
	assert.ok(
		result.failures.every((failure) => failure.message.includes('不在白名单里')),
		JSON.stringify(result.failures),
	);
});

test('Computer Use 截图：损坏的会话日志只告警，其余日志照常识别（兜底 clean 也生效）', async () => {
	const parent = makeParent();
	const home = join(parent, 'home');
	const shot = '4'.repeat(64);
	const shotFile = addAttachment(home, shot, 'shot');
	writeSessionLog(home, 's-good', [toolCalls([['call-cua', 'cua_run_code']]), cuaDispatch(shot)]);
	const broken = join(home, 'sessions', 'project', 's-bad', 'session.v4.jsonl.zstd');
	write(broken, 'this is not zstd');

	const plan = resolvePlan({ scope: SCOPES.DSH_HOME, dshHome: home });
	const preview = await scan(plan);
	assert.equal(preview.categories.cuaScreenshot.count, 1);
	assert.ok(
		preview.warnings.some((warning) => warning.includes('会话日志无法读取')),
		JSON.stringify(preview.warnings),
	);

	const result = await clean(plan); // 不带 items 的命令行兜底路径
	assert.equal(result.removedFileCount, 1);
	assert.equal(result.failureCount, 0);
	assert.equal(existsSync(shotFile), false);
});

test('Computer Use 截图只属于 DSH_HOME 范围，工作区范围不会顺手越界清理', async () => {
	const parent = makeParent();
	const home = join(parent, 'home');
	const workspace = join(parent, 'ws');
	mkdir(workspace);
	const shot = '5'.repeat(64);
	const shotFile = addAttachment(home, shot, 'shot');
	writeSessionLog(home, 's-scope', [toolCalls([['call-cua', 'cua_run_code']]), cuaDispatch(shot)]);

	const plan = resolvePlan({
		scope: SCOPES.WORKSPACES,
		dshHome: home,
		workspaces: [{ path: workspace, title: 'ws' }],
	});
	const preview = await scan(plan);
	assert.equal(preview.items.some((item) => item.category === 'cuaScreenshot'), false);
	const result = await clean(plan, { items: preview.items });
	assert.equal(result.failureCount, 0);
	assert.equal(existsSync(shotFile), true, '选工作区时绝不能删 DSH_HOME 的附件');
});

test('并行扫描：宽目录树的结果完整、无重复，跳过与缓存规则不变', async () => {
	const parent = makeParent();
	const ws = join(parent, 'ws');
	const projectCount = 24;
	const expectedFiles = [];
	const expectedDirs = [];
	for (let index = 0; index < projectCount; index += 1) {
		const project = join(ws, `project-${index}`);
		write(join(project, `tmp-${index}.tmp`), 'junk');
		expectedFiles.push(join(project, `tmp-${index}.tmp`));
		write(join(project, 'deep', `deep-${index}.tmp`), 'junk');
		expectedFiles.push(join(project, 'deep', `deep-${index}.tmp`));
		write(join(project, `keep-${index}.txt`), 'keep');
		// 跳过目录里的 .tmp 不进入候选，也不能被误删。
		write(join(project, 'node_modules', `ignored-${index}.tmp`), 'dep');
		write(join(project, '.git', `ignored-${index}.tmp`), 'git');
		write(join(project, '__pycache__', `cache-${index}.pyc`), 'cache');
		expectedDirs.push(join(project, '__pycache__'));
	}

	const plan = resolvePlan({ scope: SCOPES.WORKSPACES, dshHome: join(parent, 'home'), workspaces: [{ path: ws, title: 'ws' }] });
	const preview = await scan(plan);
	const paths = preview.items.map((item) => item.path);
	assert.equal(new Set(paths).size, paths.length, '并行遍历不能把同一个路径列两次');
	assert.deepEqual(
		preview.items.filter((item) => item.kind === 'file').map((item) => item.path).sort(),
		expectedFiles.slice().sort(),
	);
	assert.deepEqual(
		preview.items.filter((item) => item.kind === 'dir').map((item) => item.path).sort(),
		expectedDirs.slice().sort(),
	);
	assert.equal(preview.totals.files, projectCount * 2);
	assert.equal(preview.totals.dirs, projectCount);

	const result = await clean(plan, { items: preview.items });
	assert.equal(result.failureCount, 0, JSON.stringify(result.failures));
	for (const file of expectedFiles) assert.equal(existsSync(file), false, file);
	for (const dir of expectedDirs) assert.equal(existsSync(dir), false, dir);
	for (let index = 0; index < projectCount; index += 1) {
		const project = join(ws, `project-${index}`);
		assert.equal(existsSync(join(project, `keep-${index}.txt`)), true);
		assert.equal(existsSync(join(project, 'node_modules', `ignored-${index}.tmp`)), true);
		assert.equal(existsSync(join(project, '.git', `ignored-${index}.tmp`)), true);
	}
});

test('并行读取会话日志：assistant 行仍参与工具名映射，共享附件继续保留', async () => {
	const parent = makeParent();
	const home = join(parent, 'home');
	const shots = [];
	for (let index = 1; index <= 10; index += 1) {
		const hash = index.toString(16).padStart(2, '0').repeat(32);
		const file = addAttachment(home, hash, `shot-${index}`);
		shots.push(file);
		const rows = [
			// 既不带 attachmentId 也不是 assistant/message，预筛会跳过；不应影响识别。
			{ type: 'user/message', data: { text: 'ordinary text' } },
			toolCalls([[`call-${index}`, 'cua_run_code']]),
		];
		// 第一份用嵌套 dispatch 记录，其余靠 tool/result 的工具名兜底，两种路径都覆盖。
		if (index === 1) rows.push(cuaDispatch(hash));
		else rows.push(imageResult(`call-${index}`, [hash]));
		writeSessionLog(home, `s-${index}`, rows);
	}
	const shared = 'ff'.repeat(32);
	const sharedFile = addAttachment(home, shared, 'shared');
	writeSessionLog(home, 's-shared', [
		toolCalls([
			['call-cua-shared', 'cua_run_code'],
			['call-read-shared', 'read_image'],
		]),
		imageResult('call-cua-shared', [shared]),
		imageResult('call-read-shared', [shared]),
	]);

	const plan = resolvePlan({ scope: SCOPES.DSH_HOME, dshHome: home });
	const preview = await scan(plan);
	const shotPaths = preview.items.filter((item) => item.category === 'cuaScreenshot').map((item) => item.path);
	assert.deepEqual(shotPaths.sort(), shots.slice().sort(), '并行读日志后 10 张 CUA 截图都应在清单里');
	assert.equal(preview.categories.cuaScreenshot.count, shots.length);

	const result = await clean(plan, { items: preview.items });
	assert.equal(result.failureCount, 0, JSON.stringify(result.failures));
	for (const file of shots) assert.equal(existsSync(file), false, file);
	assert.equal(readFileSync(sharedFile, 'utf8'), 'shared', '同时被非 CUA 记录引用的附件必须保留');
});

test('DSH_HOME 不存在时报错', () => {
	const parent = makeParent();
	assert.throws(
		() => resolvePlan({ scope: SCOPES.DSH_HOME, dshHome: join(parent, 'missing'), workspaces: [] }),
		(error) => error instanceof CleanupError && error.code === 'no-dsh-home',
	);
});

test('dshHomePath 优先读 DSH_HOME', () => {
	assert.equal(dshHomePath({ DSH_HOME: 'D:\\tmp\\home' }), 'D:\\tmp\\home');
	assert.equal(dshHomePath({ DSH_HOME: '   ' }).endsWith(join('.dsh')), true);
});

test('非法 scope 被拒', () => {
	assert.throws(
		() => resolvePlan({ scope: 'everything', dshHome: 'D:\\x' }),
		(error) => error instanceof CleanupError && error.code === 'invalid-scope',
	);
});

// ── HTTP 半边 ──────────────────────────────────────────────────────────────

/** 造一个假的 Node 请求 / 响应，跑一遍路由处理（真的走一遍校验链与请求体读取）。 */
async function invoke(
	{ method = 'POST', headers = {}, body = null, rawBody = null },
	ctx = { get: () => undefined, logger: { info() {}, warn() {}, debug() {} } },
) {
	const chunks = rawBody !== null
		? [Buffer.from(rawBody, 'utf8')]
		: body === null
			? []
			: [Buffer.from(JSON.stringify(body), 'utf8')];
	const listeners = new Map();
	const req = {
		method,
		// 真实 HTTP 请求一定带 Host；默认给回环地址，单个用例可以覆盖。
		headers: { host: '127.0.0.1:19387', ...headers },
		on(event, handler) {
			listeners.set(event, handler);
			return req;
		},
		resume() {},
		destroy() {},
	};
	const res = {
		status: 0,
		headers: null,
		payload: null,
		writeHead(status, head) {
			res.status = status;
			res.headers = head;
		},
		end(text) {
			res.payload = JSON.parse(text);
		},
	};
	// handleRequest 在第一个 await 之前就同步注册了 body 监听器，因此这里立刻喂数据。
	const promise = handleRequest(ctx, req, res, {}, { busy: false });
	const onData = listeners.get('data');
	const onEnd = listeners.get('end');
	if (onData !== undefined) for (const chunk of chunks) onData(chunk);
	if (onEnd !== undefined) onEnd();
	await promise;
	return res;
}

test('HTTP：方法 / 来源 / content-type / action / 确认标志的校验链', async () => {
	const getResponse = await invoke({ method: 'GET' });
	assert.equal(getResponse.status, 405);
	assert.equal(getResponse.payload.code, 'method-not-allowed');

	const crossOrigin = await invoke({ headers: { origin: 'https://evil.example', host: '127.0.0.1:1' } });
	assert.equal(crossOrigin.status, 403);

	// DNS rebinding：攻击者页面把自己的域名解析到 127.0.0.1，Origin 与 Host 会一起
	// 变成同一个非回环域名——只比“两者相等”是拦不住的。
	const rebinding = await invoke({ headers: { origin: 'http://evil.example:19387', host: 'evil.example:19387' } });
	assert.equal(rebinding.status, 403, '非回环 Host 一律拒');

	const crossSite = await invoke({ headers: { host: '127.0.0.1:19387', 'sec-fetch-site': 'cross-site' } });
	assert.equal(crossSite.status, 403, 'Sec-Fetch-Site: cross-site 一律拒');

	const sameOrigin = await invoke({
		headers: {
			host: '127.0.0.1:19387',
			origin: 'http://127.0.0.1:19387',
			'sec-fetch-site': 'same-origin',
			'content-type': 'application/json',
		},
		body: { action: 'describe' },
	});
	assert.equal(sameOrigin.status, 200, '回环同源照常放行');

	const overBody = await invoke({
		headers: { 'content-type': 'application/json' },
		rawBody: 'x'.repeat(1_048_577),
	});
	assert.equal(overBody.status, 413, '超过 1MB 报 413，而不是说不是 JSON');
	assert.equal(overBody.payload.code, 'payload-too-large');

	const wrongType = await invoke({ headers: { 'content-type': 'text/plain' } });
	assert.equal(wrongType.status, 415);

	const badAction = await invoke({ headers: { 'content-type': 'application/json' }, body: { action: 'nuke' } });
	assert.equal(badAction.status, 400);
	assert.equal(badAction.payload.code, 'unknown-action');

	const noConfirm = await invoke({
		headers: { 'content-type': 'application/json' },
		body: { action: 'clean', scope: SCOPES.DSH_HOME },
	});
	assert.equal(noConfirm.status, 428);
	assert.equal(noConfirm.payload.code, 'confirm-required');

	const badScope = await invoke({
		headers: { 'content-type': 'application/json' },
		body: { action: 'scan', scope: 'everything' },
	});
	assert.equal(badScope.status, 400);
	assert.equal(badScope.payload.code, 'invalid-scope');
});

test('HTTP：describe / scan / clean 全链路（临时 DSH_HOME）', async () => {
	const parent = makeParent();
	const home = join(parent, 'home');
	write(join(home, 'cache', 'attachments', 'x'), 'image');
	write(join(home, 'junk.tmp'), 'junk');

	const original = process.env.DSH_HOME;
	process.env.DSH_HOME = home;
	try {
		const described = await invoke({
			headers: { 'content-type': 'application/json' },
			body: { action: 'describe' },
		});
		assert.equal(described.status, 200);
		assert.equal(described.payload.result.dshHome, home);

		const scanned = await invoke({
			headers: { 'content-type': 'application/json' },
			body: { action: 'scan', scope: SCOPES.DSH_HOME },
		});
		assert.equal(scanned.status, 200);
		assert.equal(scanned.payload.result.totals.files, 1);
		assert.equal(scanned.payload.result.totals.dirs, 1);

		const cleaned = await invoke({
			headers: { 'content-type': 'application/json' },
			body: { action: 'clean', scope: SCOPES.DSH_HOME, confirm: true },
		});
		assert.equal(cleaned.status, 200);
		assert.equal(cleaned.payload.result.removedFileCount, 1);
		assert.equal(cleaned.payload.result.removedDirCount, 1);
		assert.equal(existsSync(join(home, 'junk.tmp')), false);
		assert.equal(existsSync(join(home, 'cache')), true);
	} finally {
		if (original === undefined) delete process.env.DSH_HOME;
		else process.env.DSH_HOME = original;
	}
});

test('listWorkspaces：新版 registry 从默认环境读取全部目录，旧版 path 与缺失环境不互相拖累', () => {
	const parent = makeParent();
	const main = join(parent, 'main');
	const extra = join(parent, 'extra');
	mkdir(main);
	mkdir(extra);
	const registry = {
		list: () => [
			{ id: 'w1', title: '新版项目', defaultEnvironmentId: 'env-1' },
			{ id: 'w2', title: '旧版项目', path: main },
			{ id: 'w3', title: '环境缺失', defaultEnvironmentId: 'env-missing' },
		],
		environments: {
			get(id) {
				if (id !== 'env-1') throw new Error('未知环境');
				return {
					resources: [
						{ kind: 'dir', path: main },
						{ kind: 'dir', path: extra },
						{ kind: 'other', path: join(parent, 'ignored') },
					],
				};
			},
			mainDirectory() {
				throw new Error('资源已读取时不应再单独查主目录');
			},
		},
	};
	const ctx = {
		get: (name) => (name === 'workspaceRegistry' ? registry : undefined),
		logger: { info() {}, warn() {}, debug() {} },
	};
	assert.deepEqual(listWorkspaces(ctx), [
		{ id: 'w1', title: '新版项目', path: main },
		{ id: 'w1', title: '新版项目', path: extra },
		{ id: 'w2', title: '旧版项目', path: main },
	]);
});

test('listWorkspaces：workspace.json 回退同时识别 v3 environments 与 v2 path', () => {
	const parent = makeParent();
	const home = join(parent, 'home');
	const main = join(parent, 'main');
	const extra = join(parent, 'extra');
	const legacy = join(parent, 'legacy');
	mkdir(home);
	const document = {
		unit: { name: 'workspace', version: 3 },
		global: { initialized: true, workspaceIds: ['w1', 'w2', 'w-missing'] },
		tables: {
			workspaces: {
				w2: { title: '旧版项目', path: legacy, sessionIds: [] },
				'w-missing': { title: '环境缺失', defaultEnvironmentId: 'env-missing', sessionIds: [] },
				w1: { title: '新版项目', defaultEnvironmentId: 'env-1', sessionIds: [] },
			},
			environments: {
				'env-1': {
					resources: [
						{ kind: 'dir', path: main },
						{ kind: 'dir', path: extra },
						{ kind: 'other', path: join(parent, 'ignored') },
					],
				},
			},
		},
	};
	write(join(home, 'storages', 'workspace.json'), JSON.stringify(document));

	const original = process.env.DSH_HOME;
	process.env.DSH_HOME = home;
	try {
		const ctx = { get: () => undefined, logger: { info() {}, warn() {}, debug() {} } };
		assert.deepEqual(listWorkspaces(ctx), [
			{ id: 'w1', title: '新版项目', path: main },
			{ id: 'w1', title: '新版项目', path: extra },
			{ id: 'w2', title: '旧版项目', path: legacy },
		]);
	} finally {
		if (original === undefined) delete process.env.DSH_HOME;
		else process.env.DSH_HOME = original;
	}
});

test('HTTP：新版工作区模型下能扫描并清理默认环境里的多个目录', async () => {
	const parent = makeParent();
	const first = join(parent, 'first');
	const second = join(parent, 'second');
	const outside = join(parent, 'outside.tmp');
	write(join(first, 'a.tmp'), 'junk');
	write(join(first, 'keep.txt'), 'keep');
	write(join(second, 'b.tmp'), 'junk');
	write(join(second, 'keep.txt'), 'keep');
	write(outside, 'must stay');
	const registry = {
		list: () => [{ id: 'w1', title: '多目录项目', defaultEnvironmentId: 'env-1' }],
		environments: {
			get: (id) =>
				id === 'env-1'
					? {
							resources: [
								{ kind: 'dir', path: first },
								{ kind: 'dir', path: second },
							],
						}
					: undefined,
		},
	};
	const ctx = {
		get: (name) => (name === 'workspaceRegistry' ? registry : undefined),
		logger: { info() {}, warn() {}, debug() {} },
	};
	const scanned = await invoke(
		{
			headers: { 'content-type': 'application/json' },
			body: { action: 'scan', scope: SCOPES.WORKSPACES },
		},
		ctx,
	);
	assert.equal(scanned.status, 200, JSON.stringify(scanned.payload));
	assert.equal(scanned.payload.result.totals.files, 2);
	assert.deepEqual(
		scanned.payload.result.items.map((item) => item.path).sort(),
		[join(first, 'a.tmp'), join(second, 'b.tmp')].sort(),
	);

	const cleaned = await invoke(
		{
			headers: { 'content-type': 'application/json' },
			body: { action: 'clean', scope: SCOPES.WORKSPACES, confirm: true },
		},
		ctx,
	);
	assert.equal(cleaned.status, 200, JSON.stringify(cleaned.payload));
	assert.equal(cleaned.payload.result.removedFileCount, 2);
	assert.equal(existsSync(join(first, 'a.tmp')), false);
	assert.equal(existsSync(join(second, 'b.tmp')), false);
	assert.equal(readFileSync(join(first, 'keep.txt'), 'utf8'), 'keep');
	assert.equal(readFileSync(join(second, 'keep.txt'), 'utf8'), 'keep');
	assert.equal(readFileSync(outside, 'utf8'), 'must stay');
});

test('扫描结果里的路径全部落在选中范围内', async () => {
	const parent = makeParent();
	const ws = join(parent, 'ws');
	write(join(ws, 'deep', 'deeper', 'a.tmp'), 'junk');
	write(join(ws, 'deep', 'deeper', 'b.txt'), 'keep');
	const plan = resolvePlan({ scope: SCOPES.WORKSPACES, dshHome: join(parent, 'home'), workspaces: [{ path: ws }] });
	const preview = await scan(plan);
	for (const sample of preview.items) assert.equal(isWithin(sample.path, ws), true, sample.path);
});

test('scan 回传的是本次全部候选（不是抽样），并按体积降序', async () => {
	const parent = makeParent();
	const ws = join(parent, 'ws');
	const total = 120;
	for (let index = 0; index < total; index += 1) {
		write(join(ws, 'deep', `junk-${String(index).padStart(3, '0')}.tmp`), 'x'.repeat(index + 1));
	}
	write(join(ws, 'keep.txt'), 'keep');

	const plan = resolvePlan({ scope: SCOPES.WORKSPACES, dshHome: join(parent, 'home'), workspaces: [{ path: ws }] });
	const preview = await scan(plan);

	assert.equal(preview.totals.files, total);
	assert.equal(preview.items.length, total, '旧版这里只有 80 条抽样，现在是全部候选');
	assert.equal(preview.itemsTruncated, false);
	assert.equal(preview.items[0].bytes, total, '最大的排在最前');
	assert.equal(
		preview.items.every((item, index, list) => index === 0 || list[index - 1].bytes >= item.bytes),
		true,
		'清单要按体积降序',
	);
	assert.equal(
		preview.items.reduce((sum, item) => sum + item.bytes, 0),
		preview.totals.bytes,
		'清单里的体积之和要等于 totals.bytes',
	);
	for (const item of preview.items) assert.equal(item.kind, 'file');
});

test('候选超过上限时截断，并用 itemsTruncated 标出来', async () => {
	const parent = makeParent();
	const ws = join(parent, 'ws');
	const total = 2001; // ITEM_LIMIT 是 2000
	for (let index = 0; index < total; index += 1) write(join(ws, `junk-${index}.tmp`), 'x');

	const plan = resolvePlan({ scope: SCOPES.WORKSPACES, dshHome: join(parent, 'home'), workspaces: [{ path: ws }] });
	const preview = await scan(plan);
	assert.equal(preview.totals.files, total);
	assert.equal(preview.items.length, 2000);
	assert.equal(preview.itemsTruncated, true);
});

// ── 浏览器半边 ─────────────────────────────────────────────────────────────

test('浏览器半边能加载、注册 shell.overlay 与词典', async () => {
	const loaded = [];
	globalThis.window = {
		__ModuleLoader__: {
			load(definition) {
				loaded.push(definition);
			},
		},
	};
	const requireStub = (id) => {
		if (id === 'react') return { useState() {}, useRef() {}, useEffect() {}, useMemo() {}, createElement() {} };
		if (id === 'react/jsx-runtime') return { jsx() {}, jsxs() {}, Fragment: Symbol('Fragment') };
		if (id === '@deepseek-ai/dsh-client-ui-primitives') {
			return new Proxy({}, { get: () => () => null });
		}
		throw new Error(`未知模块：${id}`);
	};
	await import(`../lib/client.js?smoke=${Date.now()}`);
	assert.equal(loaded.length, 1);
	assert.equal(loaded[0].id, 'file-cleanup');
	const mod = loaded[0].factory(requireStub);
	assert.equal(mod.name, 'file-cleanup');
	assert.deepEqual(Array.from(mod.inject), ['slots', 'locale']);

	const seen = [];
	const ctx = {
		effect(fn) {
			return fn();
		},
		locale: {
			register(namespace, dictionaries) {
				seen.push({ kind: 'locale', namespace, dictionaries });
				return () => {};
			},
		},
		slots: {
			inject(name, register) {
				register();
			},
			register(options, component) {
				seen.push({ kind: 'slot', options, component });
				return () => {};
			},
		},
	};
	mod.apply(ctx);

	const slot = seen.find((entry) => entry.kind === 'slot');
	assert.ok(slot, '注册了插槽');
	assert.equal(slot.options.name, 'shell.overlay');
	assert.equal(slot.options.id, 'file-cleanup.overlay');
	assert.equal(slot.options.locale, 'file-cleanup');
	assert.equal(typeof slot.component, 'function');

	const dictionary = seen.find((entry) => entry.kind === 'locale');
	assert.ok(dictionary, '注册了词典');
	assert.equal(dictionary.namespace, 'file-cleanup');
	for (const locale of ['zh', 'en']) {
		assert.equal(typeof dictionary.dictionaries[locale]['caption.label'], 'string');
		assert.equal(typeof dictionary.dictionaries[locale]['confirm.risk.2'], 'string');
		assert.equal(typeof dictionary.dictionaries[locale]['category.cuaScreenshot'], 'string');
	}
});

test('每个 Modal 都套上自己的宽度类（Modal 基础卡片 380px + overflow:hidden 会裁内容）', async () => {
	const { readFileSync: read } = await import('node:fs');
	const client = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8');
	const modals = (client.match(/primitives\.Modal/g) ?? []).length;
	const styled = (client.match(/className: "file-cleanup-dialog"/g) ?? []).length;
	assert.ok(modals >= 5, `应该有多套弹窗，实际 ${modals}`);
	assert.equal(styled, modals, '每个 Modal 都要带 className: "file-cleanup-dialog"');
	assert.match(client, /\.file-cleanup-dialog\.file-cleanup-dialog\{width:/, '宽度规则要双写类名，否则压不过基础规则');
	assert.doesNotMatch(client, /\.file-cleanup-body\{[^}]*min-width:\s*\d{3}/, 'body 不许写死大 min-width，那是这次裁切的原因');
});

test('确认框：清单全铺在可滑动的框里、空态绿色「完成」、黄色「风险提示」', async () => {
	const { readFileSync: read } = await import('node:fs');
	const client = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8');

	const start = client.indexOf('function ConfirmDialog(');
	assert.ok(start > 0, '找得到 ConfirmDialog');
	const next = client.indexOf('\n\t\tfunction ', start + 1);
	const dialog = client.slice(start, next > 0 ? next : undefined);

	// 清单：host 给的完整候选一次性全渲染，靠固定高度 + overflow:auto 滑动看。
	assert.match(dialog, /Array\.isArray\(preview\?\.items\)/);
	assert.match(dialog, /className: "file-cleanup-list"/);
	assert.match(dialog, /children: items\.map\(\(item\) =>/);
	assert.doesNotMatch(dialog, /items\.slice\(0,/, '不再只渲染一部分');
	assert.doesNotMatch(client, /file-cleanup-expand/, '展开 / 收起已经删掉');
	assert.doesNotMatch(client, /confirm\.(expand|collapse)/, '展开 / 收起的文案也删掉');
	assert.doesNotMatch(client, /confirm\.more/, '「仅列出体积最大的 N 项」那行也已经没了');
	// 清单框：固定高度 + 可滚动，可视区正好五行半——露半行就是在提示「下面还有」。
	const listRule = /\.file-cleanup-list\{([^}]*)\}/.exec(client)?.[1] ?? '';
	assert.match(listRule, /overflow:auto/, '清单框要能滚');
	const listHeight = Number(/max-height:(\d+)px/.exec(listRule)?.[1]);
	const listLine = Number(/line-height:(\d+)px/.exec(listRule)?.[1]);
	const listPad = Number(/padding:(\d+)px/.exec(listRule)?.[1]);
	const visibleRows = (listHeight - listPad * 2) / listLine;
	assert.equal(visibleRows, 5.5, `可视区应正好 5.5 行，实际 ${visibleRows}`);

	// 空态：不给「开始清理」，给绿色的「完成」。
	assert.match(dialog, /footer: empty\s*\?/);
	assert.match(dialog, /className: "file-cleanup-success"/);
	assert.match(dialog, /children: t\("confirm\.done"\)/);
	assert.match(client, /"confirm\.done": "完成"/);
	assert.match(client, /"confirm\.done": "Done"/);

	// 风险提示标题：黄色那套类名。
	assert.match(dialog, /className: "file-cleanup-risk-title", children: t\("confirm\.risk"\)/);

	// 颜色都落在主题里真实存在的 token 上（不是靠 fallback 兜着）。
	assert.match(client, /\.file-cleanup-risk-title\{[^}]*--dsw-alias-state-warn-primary/);
	assert.match(client, /\.file-cleanup-success:not\(:disabled\)\{[^}]*--dsw-alias-state-success-primary/);
});

test('浏览器半边引用的 ui-primitives 导出都真实存在（需要能读到 app.asar）', async (context) => {
	const asar = process.env.DSH_APP_ASAR ?? 'D:\\Deepseek\\resources\\app.asar';
	if (!existsSync(asar)) {
		context.skip(`读不到 ${asar}，跳过`);
		return;
	}
	const { readFileSync: read } = await import('node:fs');
	const source = read(asar, 'utf8');
	const exportNames = new Set();
	// ui-primitives 的打包形态随客户端换过几次，三种都要认，免得这条兼容性
	// 检查自己先失效：
	// - 0.3.0 起是独立的动态客户端包，bundle 尾部是一段连续的
	//   `exports.BrandWordmark=BrandWordmark;...`，到 `return module.exports` 为止；
	// - 更早的版本是一张冻结的导出表对象（`{__proto__:null, BrandWordmark:...`）；
	// - 最早还有 `export { BrandWordmark, ... }` 语句。
	const cjsMarker = source.indexOf('exports.BrandWordmark=');
	if (cjsMarker !== -1) {
		const cjsEnd = source.indexOf('return module.exports', cjsMarker);
		const block = source.slice(cjsMarker, cjsEnd === -1 ? source.length : cjsEnd);
		for (const match of block.matchAll(/exports\.([A-Za-z_$][A-Za-z0-9_$]*)=/g)) exportNames.add(match[1]);
	}
	const brandMarker = exportNames.size === 0 ? source.indexOf('BrandWordmark:') : -1;
	if (brandMarker !== -1) {
		const tableStart = source.lastIndexOf('{__proto__:null,', brandMarker);
		const tableEnd = source.indexOf('Symbol.toStringTag', brandMarker);
		if (tableStart !== -1 && tableEnd > tableStart) {
			const table = source.slice(tableStart, tableEnd);
			for (const match of table.matchAll(/(?:^|,)([A-Za-z_$][A-Za-z0-9_$]*):/g)) exportNames.add(match[1]);
		}
	}
	const esmMarker = source.indexOf('export { BrandWordmark');
	if (esmMarker !== -1 && exportNames.size === 0) {
		const lineStart = source.lastIndexOf('\n', esmMarker) + 1;
		const line = source.slice(lineStart, source.indexOf('\n', esmMarker));
		for (const name of line.match(/[A-Za-z_$][A-Za-z0-9_$]*/g) ?? []) exportNames.add(name);
	}
	assert.ok(exportNames.size > 20, `在 app.asar 里找到了 ui-primitives 的导出表（解析到 ${exportNames.size} 个导出）`);
	assert.ok(exportNames.has('MenuItemButton'), '导出表里应有 MenuItemButton');
	assert.ok(exportNames.has('Modal'), '导出表里应有 Modal');

	const client = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8');
	const used = new Set();
	for (const match of client.matchAll(/\bprimitives\.([A-Za-z_$][A-Za-z0-9_$]*)/g)) used.add(match[1]);
	assert.ok(used.size > 0, '客户端确实用了 primitives');
	for (const name of used) assert.ok(exportNames.has(name), `ui-primitives 没有导出 ${name}`);
});

// ── 围栏与确认清单（v1.3.0 修复） ───────────────────────────────────────────

test('工作区与 DSH_HOME 相等 / 互相包含时整条跳过，而不是连带清理 DSH_HOME', () => {
	const home = makeParent();
	mkdir(join(home, 'sessions', 'p', 's1'));
	write(join(home, 'sessions', 'p', 's1', 'session.jsonl.tmp'));

	// 相等：以前 isWithin 对相等返回 false，于是没被跳过，sessions 里的中间文件会被删。
	assert.throws(
		() => resolvePlan({ scope: SCOPES.WORKSPACES, dshHome: home, workspaces: [{ path: home, title: 'home' }] }),
		(error) => error instanceof CleanupError && error.code === 'no-workspace',
		'工作区恰好等于 DSH_HOME 时必须拒收',
	);

	// 工作区包含 DSH_HOME：遍历会走进 DSH_HOME。
	const outer = makeParent();
	const innerHome = join(outer, 'dsh');
	mkdir(innerHome);
	assert.throws(
		() => resolvePlan({ scope: SCOPES.WORKSPACES, dshHome: innerHome, workspaces: [{ path: outer, title: 'outer' }] }),
		(error) => error instanceof CleanupError && error.code === 'no-workspace',
		'工作区包住 DSH_HOME 时必须拒收',
	);

	// 工作区在 DSH_HOME 里面：原有行为，继续挡住。
	assert.throws(
		() => resolvePlan({ scope: SCOPES.WORKSPACES, dshHome: home, workspaces: [{ path: join(home, 'sessions'), title: 'S' }] }),
		(error) => error instanceof CleanupError && error.code === 'no-workspace',
	);

	assert.equal(existsSync(join(home, 'sessions', 'p', 's1', 'session.jsonl.tmp')), true);
});

test('选中根是目录联接时，围栏落在真实目标上（不再嘴上说链接、手里删目标）', async (t) => {
	const home = makeParent();
	const outside = makeParent();
	write(join(outside, 'victim.tmp'));
	const ws = makeParent();
	const link = join(ws, 'junc');
	try {
		symlinkSync(outside, link, 'junction');
	} catch {
		t.skip('本机建不了目录联接，跳过这条');
		return;
	}
	const plan = resolvePlan({ scope: SCOPES.WORKSPACES, dshHome: home, workspaces: [{ path: link, title: 'junc' }] });
	assert.equal(plan.roots[0], realpathSync.native(outside), '计划里的范围必须是真实目录');

	const preview = await scan(plan);
	assert.equal(preview.items.some((item) => item.path === join(outside, 'victim.tmp')), true);
	const result = await clean(plan, { items: preview.items });
	assert.equal(existsSync(join(outside, 'victim.tmp')), false);
	assert.equal(result.failureCount, 0);
});

test('清理只删确认过的那份清单：预览之后新冒出来的垃圾不会被带走', async () => {
	const home = makeParent();
	const root = makeParent();
	write(join(root, 'a.tmp'), 'aaaa');
	const plan = resolvePlan({ scope: SCOPES.WORKSPACES, dshHome: home, workspaces: [{ path: root, title: 'ws' }] });
	const preview = await scan(plan);
	assert.deepEqual(preview.items.map((item) => item.path), [join(root, 'a.tmp')]);

	// 用户看完预览、还没点确认的间隙里，另一个进程又落了一个垃圾文件。
	write(join(root, 'appeared-after-preview.tmp'), 'bbbb');
	const result = await clean(plan, { items: preview.items });
	assert.equal(existsSync(join(root, 'a.tmp')), false);
	assert.equal(existsSync(join(root, 'appeared-after-preview.tmp')), true, '没被确认过的文件不许删');
	assert.equal(result.removedFileCount, 1);
});

test('回传的清单不被信任：不在白名单、或不在范围内的路径都会被拒', async () => {
	const home = makeParent();
	const root = makeParent();
	const outside = makeParent();
	write(join(root, 'keep.txt'), 'keep');
	write(join(root, 'ok.tmp'), 'x');
	write(join(outside, 'victim.tmp'), 'x');
	const plan = resolvePlan({ scope: SCOPES.WORKSPACES, dshHome: home, workspaces: [{ path: root, title: 'ws' }] });
	const result = await clean(plan, {
		items: [{ path: join(root, 'keep.txt') }, { path: join(outside, 'victim.tmp') }, { path: join(root, 'ok.tmp') }],
	});
	assert.equal(existsSync(join(root, 'keep.txt')), true, '名字不在白名单里就不删');
	assert.equal(existsSync(join(outside, 'victim.tmp')), true, '范围之外不删');
	assert.equal(existsSync(join(root, 'ok.tmp')), false);
	assert.equal(result.removedFileCount, 1);
	assert.equal(result.failureCount, 2);
});

test('嵌套工作区只留最外层，同一条垃圾不重复列、也不重复计数', async () => {
	const home = makeParent();
	const root = makeParent();
	const sub = join(root, 'sub');
	mkdir(sub);
	write(join(sub, 'a.tmp'));
	const plan = resolvePlan({
		scope: SCOPES.WORKSPACES,
		dshHome: home,
		workspaces: [{ path: root, title: 'outer' }, { path: sub, title: 'inner' }],
	});
	assert.deepEqual(plan.roots, [root]);
	const preview = await scan(plan);
	assert.equal(preview.items.filter((item) => item.path === join(sub, 'a.tmp')).length, 1);
	assert.equal(preview.totals.files, 1);
});

test('名字以 .. 开头的目录是合法的一段：扫描认它，删除也认它', async () => {
	const home = makeParent();
	const root = makeParent();
	const weird = join(root, '..weird');
	mkdir(weird);
	write(join(weird, 'a.tmp'));
	const plan = resolvePlan({ scope: SCOPES.WORKSPACES, dshHome: home, workspaces: [{ path: root, title: 'ws' }] });
	const preview = await scan(plan);
	assert.equal(preview.items.some((item) => item.path === join(weird, 'a.tmp')), true);
	const result = await clean(plan, { items: preview.items });
	assert.equal(existsSync(join(weird, 'a.tmp')), false);
	assert.equal(result.failureCount, 0, '不该再报“范围之外的路径”');
});

test('DSH_HOME 区域下 cache 子树只算一次，不存在互相包含的两条', async () => {
	const home = makeParent();
	mkdir(join(home, 'cache', 'x', '__pycache__'));
	write(join(home, 'cache', 'x', '__pycache__', 'a.pyc'), 'y'.repeat(100));
	const plan = resolvePlan({ scope: SCOPES.DSH_HOME, dshHome: home });
	const preview = await scan(plan);
	assert.equal(preview.items.filter((item) => item.path === join(home, 'cache', 'x')).length, 1);
	assert.equal(preview.items.filter((item) => item.path.includes('__pycache__')).length, 0);
	const result = await clean(plan, { items: preview.items });
	assert.equal(result.removedDirCount, 1);
	assert.equal(existsSync(join(home, 'cache', 'x')), false);
	assert.equal(existsSync(join(home, 'cache')), true, '缓存根本身保留');
});

test('DSH_HOME 退化成卷根时直接拒绝，而不是悄悄返回空计划', () => {
	const volumeRoot = process.cwd().slice(0, 3);
	assert.throws(
		() => resolvePlan({ scope: SCOPES.DSH_HOME, dshHome: volumeRoot }),
		(error) => error instanceof CleanupError && error.code === 'no-dsh-home',
	);
});

test('$DSH_HOME 里的 ~ 会展开成 home，与 dsh-home-paths 的解读一致', () => {
	assert.equal(dshHomePath({ DSH_HOME: '~/dshdata' }), join(homedir(), 'dshdata'));
	assert.equal(dshHomePath({ DSH_HOME: '' }), join(homedir(), '.dsh'));
});

test('apply() 只挂一条固定路由，插件配置改不动它', () => {
	const routes = [];
	const ctx = {
		webServer: { register: (route) => (routes.push(route), () => {}) },
		effect: (callback) => callback(),
		logger: { info() {}, warn() {}, debug() {} },
	};
	apply(ctx, { route: '/my-cleanup' });
	assert.deepEqual(routes.map((item) => item.path), ['/file-cleanup']);
	assert.equal(routes[0].kind, 'exact');
});

test('嵌套工作区先返回子目录也只会留最外层', () => {
	const home = makeParent();
	const root = makeParent();
	const sub = join(root, 'sub');
	mkdir(sub);
	const plan = resolvePlan({
		scope: SCOPES.WORKSPACES,
		dshHome: home,
		workspaces: [{ path: sub, title: 'inner' }, { path: root, title: 'outer' }],
	});
	assert.deepEqual(plan.roots, [root]);
	assert.equal(
		plan.warnings.some((warning) => warning.includes('已被另一个根覆盖')),
		true,
		JSON.stringify(plan.warnings),
	);
});

test('DSH_HOME 是目录联接时按真实路径参与重叠检查', (t) => {
	const homeParent = makeParent();
	const realHome = join(homeParent, 'real-home');
	mkdir(join(realHome, 'sessions', 'p'));
	const link = join(makeParent(), 'home-link');
	try {
		symlinkSync(realHome, link, 'junction');
	} catch {
		t.skip('本机建不了目录联接，跳过这条');
		return;
	}

	// 工作区 = DSH_HOME 的真实路径：前缀不同也必须认成重叠，整条拒收。
	assert.throws(
		() => resolvePlan({ scope: SCOPES.WORKSPACES, dshHome: link, workspaces: [{ path: realHome, title: 'home' }] }),
		(error) => error instanceof CleanupError && error.code === 'no-workspace',
	);

	const plan = resolvePlan({ scope: SCOPES.DSH_HOME, dshHome: link });
	const real = realpathSync.native(realHome);
	assert.equal(plan.dshHome, real, '计划里的 DSH_HOME 必须是真实路径');
	assert.deepEqual(plan.roots, [real]);
});

test('POSIX：目录里的只读子项也能删掉（chmod 重试要走目录分支）', async (t) => {
	if (process.platform === 'win32') {
		t.skip('Windows 的 chmod 语义不同，跳过这条');
		return;
	}
	const home = makeParent();
	const root = makeParent();
	const cache = join(root, '__pycache__');
	const nested = join(cache, 'nested');
	write(join(nested, 'a.pyc'), 'junk');
	chmodSync(nested, 0o500); // 不可写的目录：rm -r 无法 unlink 子项
	chmodSync(join(nested, 'a.pyc'), 0o400);

	const plan = resolvePlan({ scope: SCOPES.WORKSPACES, dshHome: home, workspaces: [{ path: root, title: 'ws' }] });
	const preview = await scan(plan);
	assert.equal(preview.totals.dirs, 1);
	const result = await clean(plan, { items: preview.items });
	assert.equal(result.failureCount, 0, JSON.stringify(result.failures));
	assert.equal(result.removedDirCount, 1);
	assert.equal(existsSync(cache), false);
});

test('scan 收到已取消的 AbortSignal 时提前返回', async () => {
	const parent = makeParent();
	const ws = join(parent, 'ws');
	write(join(ws, 'a.tmp'), 'junk');
	write(join(ws, 'deep', 'b.tmp'), 'junk');
	const plan = resolvePlan({ scope: SCOPES.WORKSPACES, dshHome: join(parent, 'home'), workspaces: [{ path: ws, title: 'ws' }] });
	const controller = new AbortController();
	controller.abort();
	const preview = await scan(plan, { signal: controller.signal });
	assert.equal(preview.aborted, true);
	assert.equal(preview.visited, 0);
	assert.equal(preview.items.length, 0);
	assert.equal(existsSync(join(ws, 'a.tmp')), true, '取消扫描不碰任何文件');
});

test('回传清单有条目上限，目录测量共用一份预算', async () => {
	const parent = makeParent();
	const ws = join(parent, 'ws');
	const cacheDir = join(ws, '__pycache__');
	for (let index = 0; index < 20; index += 1) write(join(cacheDir, `f-${index}.pyc`), 'x');
	const plan = resolvePlan({ scope: SCOPES.WORKSPACES, dshHome: join(parent, 'home'), workspaces: [{ path: ws, title: 'ws' }] });

	const limited = await revalidateClaims(
		plan,
		Array.from({ length: 6000 }, (_, index) => ({ path: join(ws, `missing-${index}.tmp`) })),
	);
	assert.equal(limited.capped, true);
	assert.ok(limited.warnings.some((warning) => warning.includes('5000')), JSON.stringify(limited.warnings));

	const budgeted = await revalidateClaims(plan, [{ path: cacheDir }], { maxEntries: 5 });
	assert.equal(budgeted.capped, true, '预算只有 5 条，20 个文件必然触发 capped');
	assert.equal(budgeted.dirs.length, 1);
	assert.ok(budgeted.visited <= 5, `visited 不应超过预算，实际 ${budgeted.visited}`);
});

test('浏览器半边：确认后回传清单、清理途中不自散、兜底不留观察器', () => {
	const client = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8');

	// 只在确认框里出现过的那份清单能回传，Host 才不必自己重扫一遍。
	assert.match(client, /action: "clean", scope: preview\?\.scope, confirm: true, items/);
	assert.match(client, /\.map\(\(item\) => \(\{ path: item\.path \}\)\)/, '清单只传路径');

	// 清理途中点标题栏按钮或弹窗的 ×，都不能把这一轮的结果丢掉。
	assert.match(client, /const busy = stage === "cleaning"/);
	assert.match(client, /const close = \(\) => \{\s*if \(busy\) return;/);
	assert.match(client, /const open = \(\) => \{[\s\S]*?if \(busy \|\| stage !== "closed"\) return;/, '扫描 / 确认阶段不能被标题栏按钮重置');

	// 退到兜底按钮时把观察器收掉，否则每次 DOM 变动都要白跑一遍 querySelector。
	assert.match(client, /waitObserver\?\.disconnect\(\);\s*waitObserver = void 0;/);

	// 扫描请求可取消：fetch 接 signal，invalidate 时 abort。
	assert.match(client, /async function callEndpoint\(payload, signal\)/);
	assert.match(client, /signal,\s*\}\);/, 'fetch 要把 signal 传下去');
	assert.match(client, /new AbortController\(\)/);
	assert.match(client, /abortRef\.current\?\.abort\(\)/);

	// 2000 条截断要说明「只删清单里的」，而不是「只列出最大的」。
	assert.match(client, /"confirm\.truncated": "[^"]*本次只会删除清单中的 \{count\} 项/);
	assert.match(client, /"confirm\.truncated": "[^"]*only the \{count\} entries listed here will be deleted/);
	assert.doesNotMatch(client, /confirm\.more/);

	// 空 id、以及同一工作区展开出的多个目录，都不会产生重复 key；菜单条按钮键盘可达。
	assert.match(client, /workspace\.path \|\| ""\}:\$\{index\}/);
	assert.doesNotMatch(client, /workspace\.id \|\| index/);
	assert.match(client, /button\.tabIndex = 0/);
	assert.match(client, /ArrowLeft.*ArrowRight|ArrowRight.*ArrowLeft/s);
});
