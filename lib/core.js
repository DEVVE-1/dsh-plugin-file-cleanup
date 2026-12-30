/**
 * file-cleanup —— 纯逻辑半边。
 *
 * 只依赖 Node 内置模块，不碰 Cordis / Electron / 浏览器，方便单独跑测试。
 *
 * 三条硬规则：
 *
 * 1. **范围围栏**：每个待删路径在删除前都要断言「严格位于某个选中根目录之内」，
 *    并且不等于根目录本身。选中根目录之外的任何东西都不会被读改删。
 * 2. **白名单判定**：只有明确的临时文件、系统噪声文件、可再生缓存目录会被判定为
 *    垃圾。源码、文档、配置、会话日志、附件一律不在判定里。
 * 3. **不跟随链接**：符号链接 / 目录联接一律跳过（既不进入也不删除），避免顺着
 *    链接跑到所选范围之外去。
 *
 * @module file-cleanup/core
 */

import { existsSync, realpathSync, statSync } from 'node:fs';
import { chmod, lstat, readdir, readFile, rm, rmdir } from 'node:fs/promises';
import { zstdDecompressSync } from 'node:zlib';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';

/** 清理区域。 */
export const SCOPES = Object.freeze({
	/** 所有已登记的工作区。 */
	WORKSPACES: 'workspaces',
	/** DSH_HOME（$DSH_HOME，缺省 ~/.dsh）。 */
	DSH_HOME: 'dsh-home',
});

/** 带稳定错误码的失败。 */
export class CleanupError extends Error {
	/**
	 * @param code - 稳定错误码。
	 * @param message - 面向用户的中文说明。
	 * @param options - `status`（HTTP 状态码）、`details`。
	 */
	constructor(code, message, options = {}) {
		super(message);
		this.name = 'CleanupError';
		this.code = code;
		this.status = options.status ?? 400;
		this.details = options.details;
	}
}

// ── 规则表 ─────────────────────────────────────────────────────────────────

/** 明确的临时 / 半成品文件。 */
const TEMP_FILE_PATTERNS = [
	/\.tmp$/i,
	/\.temp$/i,
	/\.part$/i,
	/\.partial$/i,
	/\.crdownload$/i,
	/\.download$/i,
	/\.swp$/i,
	/\.swo$/i,
	/\.swn$/i,
	/\.stackdump$/i,
	/\.\$\$\$$/,
	/~$/,
	/^~\$/,
	/^hs_err_pid\d+\.log$/i,
];

/** 系统与工具留下的噪声文件名。 */
const NOISE_FILE_NAMES = new Set([
	'thumbs.db',
	'ehthumbs.db',
	'desktop.ini',
	'.ds_store',
	'.eslintcache',
	'.stylelintcache',
]);

/** 系统与工具留下的噪声文件模式。 */
const NOISE_FILE_PATTERNS = [
	/^npm-debug\.log/i,
	/^yarn-error\.log/i,
	/^pnpm-debug\.log/i,
	/^\._/,
	/\.orig$/i,
	/\.rej$/i,
	/^core\.\d+$/i,
];

/** 可再生缓存目录（命中即整棵剪掉）。 */
const CACHE_DIR_NAMES = new Set([
	'__pycache__',
	'.pytest_cache',
	'.mypy_cache',
	'.ruff_cache',
	'.pytype',
	'.hypothesis',
	'.ipynb_checkpoints',
	'.cache',
	'.parcel-cache',
	'.turbo',
	'.sass-cache',
	'.nyc_output',
]);

/** 遍历时整棵跳过的目录（体积大 / 误删代价高）。 */
const SKIP_DIR_NAMES = new Set([
	'.git',
	'.hg',
	'.svn',
	'node_modules',
	'$recycle.bin',
	'system volume information',
]);

/** DSH_HOME 下永不清扫的目录（相对 DSH_HOME 的顶层名字）。 */
const DSH_HOME_PROTECTED = [
	'sessions',
	'storages',
	'profiles',
	'attachments',
	'dsh-runtimes',
	'llm-deepseek',
];

/** DSH_HOME 下允许整体回收的派生缓存目录（相对 DSH_HOME 的顶层名字）。 */
const DSH_HOME_CACHE_ROOTS = ['cache'];

/** Computer Use 工具名：原生工具与 PTC 程序入口都算。 */
const CUA_TOOL_NAMES = new Set(['cua', 'cua_run_code', 'computer_use', 'computeruse']);

/** 一次截图识别最多读取的会话日志数。 */
const MAX_SESSION_LOGS = 5_000;

/** 单次扫描最多访问的条目数，防呆。 */
const MAX_ENTRIES = 500_000;

/** 最大递归深度，防呆。 */
const MAX_DEPTH = 32;

/** 并发读 stat 的上限：文件大小统计是扫描的主要 I/O，串行在几万个文件上会很慢。 */
const STAT_CONCURRENCY = 16;

/** 并发读目录的上限：只把 readdir 排进队列，不改变任何跳过或匹配规则。 */
const WALK_CONCURRENCY = 8;

/** 单棵缓存树测量时的并发上限。 */
const CACHE_MEASURE_CONCURRENCY = 4;

/** 缓存树内部按层并发读目录的上限。 */
const TREE_MEASURE_CONCURRENCY = 4;

/** 并发读取会话日志的上限：解析仍是逐条进行，只是把读盘重叠起来。 */
const SESSION_LOG_CONCURRENCY = 8;

/** 并发删除的上限：Windows 上再高收益不大，还容易和杀软抢锁。 */
const REMOVE_CONCURRENCY = 8;

/** 预览时一次最多回传的清单条数（真正删除时不看这个上限）。 */
const ITEM_LIMIT = 2_000;
/** 清理请求回传的清单条数上限：界面最多回传 2000 条，这里防的是绕过界面的本机调用。 */
const MAX_CLAIMS = 5_000;
const RESULT_PATH_LIMIT = 400;
const FAILURE_LIMIT = 100;

/**
 * 路径比较键：Windows 上大小写不敏感。
 * @param value - 绝对路径。
 * @returns 比较键。
 */
function pathKey(value) {
	return process.platform === 'win32' ? value.toLowerCase() : value;
}

/**
 * 取出错误消息。
 * @param reason - 任意抛出物。
 * @returns 字符串。
 */
function messageOf(reason) {
	return reason instanceof Error ? reason.message : String(reason);
}

/**
 * 限定并发地跑一组任务，结果按输入顺序返回。
 *
 * 扫描与删除都是 I/O 密集的，串行 await 会把一次清理拖到几分钟；但无上限的
 * `Promise.all` 在几万个文件上又会同时打开太多句柄，反而更慢甚至报 EMFILE。
 * 这里固定几个 worker 轮流从队头取任务，是两边都稳的折中。
 *
 * @param items - 输入数组。
 * @param limit - 并发上限（至少 1）。
 * @param run - 每个元素的异步任务。
 * @returns 与输入等长的结果数组。
 */
async function mapLimit(items, limit, run) {
	const results = new Array(items.length);
	let cursor = 0;
	const workerCount = Math.max(1, Math.min(Math.floor(limit) || 1, items.length));
	const workers = Array.from({ length: workerCount }, async () => {
		for (;;) {
			const index = cursor++;
			if (index >= items.length) return;
			results[index] = await run(items[index], index);
		}
	});
	await Promise.all(workers);
	return results;
}

/**
 * 全局条目预算：目录遍历与缓存树测量共用同一份额度。
 *
 * 并发后不能再各自拿「剩余额度」去算——那样多个任务会同时把同一份额度
 * 花掉，总访问量就超过上限了。这里只暴露同步的 `take()`，谁先取到算谁的。
 *
 * @param limit - 最多可访问的条目数。
 * @returns `{ take, remaining, used }`。
 */
function createBudget(limit) {
	const cap = Math.max(0, Math.floor(limit) || 0);
	let used = 0;
	return {
		take() {
			if (used >= cap) return false;
			used += 1;
			return true;
		},
		remaining() {
			return Math.max(0, cap - used);
		},
		get used() {
			return used;
		},
	};
}

/**
 * 解析 DSH home，优先级与 `@deepseek-ai/dsh-home-paths` 一致：
 * 非空 `$DSH_HOME` → `~/.dsh`。
 * @param env - 环境变量对象（默认 `process.env`）。
 * @returns 绝对路径。
 */
export function dshHomePath(env = process.env) {
	const raw = env?.DSH_HOME;
	if (typeof raw !== 'string' || raw.trim().length === 0) return join(homedir(), '.dsh');
	return resolve(expandHome(raw.trim()));
}

/**
 * 展开开头的 `~`。
 *
 * `@deepseek-ai/dsh-home-paths` 会先把配置值做 `~` 展开再 resolve；这里拿不到
 * 配置值，但至少要和它对 `$DSH_HOME=~/xxx` 的解读保持一致，否则判断“某个工作区
 * 是否包含 DSH_HOME”时用的是另一条路径。
 *
 * @param value - 原始路径。
 * @returns 展开后的路径。
 */
export function expandHome(value) {
	if (value === '~') return homedir();
	if (value.startsWith('~/') || value.startsWith('~\\')) return join(homedir(), value.slice(2));
	return value;
}

/**
 * `child` 是否**严格位于** `root` 之内（不含 root 自身）。
 * @param child - 待判定路径。
 * @param root - 根目录。
 * @returns 严格位于之内时为 true。
 */
export function isWithin(child, root) {
	const inner = resolve(child);
	const outer = resolve(root);
	if (pathKey(inner) === pathKey(outer)) return false;
	const rel = relative(outer, inner);
	if (rel.length === 0 || isAbsolute(rel)) return false;
	// 只排除真正的上级跳转：`..` 与 `..\x`。目录名本身以 `..` 开头（`..weird`）
	// 是合法的一段，不能一起判掉，否则扫描认它是候选、删除又拒绝它。
	if (rel === '..' || rel.startsWith(`..${sep}`)) return false;
	return true;
}

/**
 * 校验一个候选根目录：必须是绝对路径、必须存在、必须是目录、且不能是卷根。
 * @param candidate - 候选路径。
 * @param options - `allowMissing` 为 true 时不要求存在。
 * @returns 规范化后的绝对路径；不合法时为 null。
 */
export function validateRoot(candidate, options = {}) {
	if (typeof candidate !== 'string' || candidate.trim().length === 0) return null;
	const abs = resolve(candidate.trim());
	if (!isAbsolute(abs)) return null;
	const parsed = parse(abs);
	if (pathKey(parsed.root) === pathKey(abs)) return null; // 卷根（C:\ / D:\ / /）
	const rest = abs.slice(parsed.root.length).replace(/[\\/]+$/, '');
	if (rest.length === 0) return null;
	if (options.allowMissing !== true) {
		try {
			if (!statSync(abs).isDirectory()) return null;
		} catch {
			return null;
		}
	}
	return abs;
}

/**
 * 按文件名判定垃圾类别。
 * @param name - 文件 / 目录名。
 * @returns `'temp' | 'noise' | 'cache' | null`。
 */
export function classifyFileName(name) {
	if (typeof name !== 'string' || name.length === 0) return null;
	for (const pattern of TEMP_FILE_PATTERNS) if (pattern.test(name)) return 'temp';
	const lower = name.toLowerCase();
	if (NOISE_FILE_NAMES.has(lower)) return 'noise';
	for (const pattern of NOISE_FILE_PATTERNS) if (pattern.test(name)) return 'noise';
	return null;
}

/**
 * 是否是整棵可回收的缓存目录名。
 * @param name - 目录名。
 * @returns 命中时为 true。
 */
export function isCacheDirName(name) {
	return typeof name === 'string' && CACHE_DIR_NAMES.has(name.toLowerCase());
}

/**
 * 是否是遍历时整棵跳过的目录名。
 * @param name - 目录名。
 * @returns 命中时为 true。
 */
export function isSkippedDirName(name) {
	return typeof name === 'string' && SKIP_DIR_NAMES.has(name.toLowerCase());
}

/**
 * 收集任意 JSON 数据里的附件 ID。
 *
 * 只看 `attachmentId` 字段，而不是按图片扩展名猜：DSH 的附件对象是
 * content-addressed 文件，没有扩展名，也不能因为“看起来像截图”就删。
 *
 * @param value - 事件中的任意 JSON 值。
 * @param target - 收集用的 Set。
 */
function addAttachmentIds(value, target) {
	if (value === null || typeof value !== 'object') return;
	if (Array.isArray(value)) {
		for (const item of value) addAttachmentIds(item, target);
		return;
	}
	if (typeof value.attachmentId === 'string' && value.attachmentId.length > 0) target.add(value.attachmentId);
	for (const [key, child] of Object.entries(value)) {
		if (key !== 'attachmentId') addAttachmentIds(child, target);
	}
}

/**
 * 是否是 Computer Use 的工具名。
 * @param name - 工具名。
 * @returns 命中时为 true。
 */
function isCuaToolName(name) {
	return typeof name === 'string' && CUA_TOOL_NAMES.has(name);
}

/**
 * 从会话日志里识别 Computer Use 真正产生的截图附件。
 *
 * 识别依据只有两类会话记录，不按图片格式、分辨率或创建时间猜：
 *
 * - `tool/ptc-dispatch` 里名为 `cua`、`arguments.method === "screenshot"` 的嵌套调用；
 * - `tool/result` 里工具名为 `cua` / `cua_run_code` 的结果图片。
 *
 * 同一个附件如果还被其他事件引用（例如用户上传、read_image、文档渲染），
 * 就视为共享附件并保留，避免把同一份去重内容从别处删掉。
 *
 * 找到的完整对象路径会写进 `plan.cuaAllowedKeys`，供 `assertDeletable()` 精确放行；
 * 其余 `attachments` 路径仍然受保护。
 *
 * @param plan - `resolvePlan()` 的结果。
 * @param options - `signal`：扫描取消信号。
 * @returns `{ files, warnings, capped, aborted }`。
 */
export async function discoverCuaScreenshots(plan, options = {}) {
	const signal = options?.signal;
	const result = { files: [], warnings: [], capped: false, aborted: false };
	if (plan.scope !== SCOPES.DSH_HOME || typeof plan.cuaScreenshotRoot !== 'string') return result;
	plan.cuaAllowedKeys = new Set();
	const root = plan.cuaScreenshotRoot;
	const sessionsRoot = plan.sessionsRoot;
	if (typeof sessionsRoot !== 'string' || !existsSync(root) || !existsSync(sessionsRoot)) return result;
	if (typeof zstdDecompressSync !== 'function') {
		result.warnings.push('当前 Node 运行时不支持 zstd，已跳过 Computer Use 截图识别。');
		return result;
	}

	const logs = [];
	// 目录发现按批并行：会话一多，逐层串行 readdir 本身就要花不少时间。
	// 规则不变：不跟链接、按文件名匹配、最多收集 MAX_SESSION_LOGS 个。
	let pendingSessionDirs = [sessionsRoot];
	while (pendingSessionDirs.length > 0) {
		if (signal?.aborted) {
			result.aborted = true;
			break;
		}
		if (logs.length >= MAX_SESSION_LOGS) {
			result.capped = true;
			break;
		}
		const batch = pendingSessionDirs;
		pendingSessionDirs = [];
		const children = [];
		await mapLimit(batch, WALK_CONCURRENCY, async (current) => {
			let list;
			try {
				list = await readdir(current, { withFileTypes: true });
			} catch {
				return;
			}
			for (const entry of list) {
				if (entry.isSymbolicLink()) continue;
				const full = join(current, entry.name);
				if (entry.isDirectory()) {
					children.push(full);
					continue;
				}
				if (!entry.isFile() || !/^session(?:\.[a-z0-9_-]+)*\.jsonl(?:\.zstd)?$/i.test(entry.name)) continue;
				if (logs.length >= MAX_SESSION_LOGS) {
					result.capped = true;
					continue;
				}
				logs.push(full);
			}
		});
		if (result.capped) break;
		pendingSessionDirs = children;
	}
	if (result.capped) {
		result.warnings.push(
			`会话日志超过 ${MAX_SESSION_LOGS} 个，只扫描了前 ${MAX_SESSION_LOGS} 个，Computer Use 截图清单可能不完整。`,
		);
	}

	const cuaIds = new Set();
	const screenshotDispatchIds = new Set();
	const protectedIds = new Set();
	const runCodeResultIds = new Set();
	// 读盘可以并行，但每个日志的解析仍在单线程里同步完成；解析完再把集合
	// 合并进来，结果与逐份串行读取完全一致。
	await mapLimit(logs, SESSION_LOG_CONCURRENCY, async (file) => {
		if (signal?.aborted) {
			result.aborted = true;
			return;
		}
		let text;
		try {
			const bytes = await readFile(file, signal === undefined ? undefined : { signal });
			text = file.toLowerCase().endsWith('.zstd')
				? zstdDecompressSync(bytes).toString('utf8')
				: bytes.toString('utf8');
		} catch (reason) {
			if (signal?.aborted) {
				result.aborted = true;
				return;
			}
			result.warnings.push(`会话日志无法读取，已跳过其中的 Computer Use 截图识别：${file}（${messageOf(reason)}）`);
			return;
		}
		if (signal?.aborted) {
			result.aborted = true;
			return;
		}
		// 整份日志都不含 attachmentId 时，任何记录都不可能贡献附件或引用附件，
		// 连拆行与 JSON.parse 都不必做。
		if (!text.includes('attachmentId')) return;
		const rows = [];
		for (const line of text.split(/\r?\n/)) {
			if (line.length === 0) continue;
			// 只有带 attachmentId 的行才可能贡献附件，只有 assistant/message 行
			// 才可能提供 toolCallId 到工具名的映射。先做纯字符串预筛，省掉其余
			// 行的 JSON.parse；不含这两段的半截记录自然也无需关心。
			if (!line.includes('attachmentId') && !line.includes('assistant/message')) continue;
			try {
				const row = JSON.parse(line);
				if (row !== null && typeof row === 'object') rows.push(row);
			} catch {
				// 落盘尾部可能是半条记录：跳过这一行，不拿它做删除依据。
			}
		}
		const localCuaIds = new Set();
		const localProtectedIds = new Set();
		const localRunCodeResultIds = new Set();
		const callNames = new Map();
		for (const row of rows) {
			if (row.type !== 'assistant/message') continue;
			const content = row.data?.message?.content;
			if (!Array.isArray(content)) continue;
			for (const part of content) {
				if (part?.type === 'tool-call' && typeof part.id === 'string' && typeof part.name === 'string') {
					callNames.set(part.id, part.name);
				}
			}
		}
		for (const row of rows) {
			const ids = new Set();
			addAttachmentIds(row.data, ids);
			if (ids.size === 0) continue;
			if (row.type === 'tool/ptc-dispatch') {
				const screenshot =
					isCuaToolName(row.data?.name) && row.data?.arguments?.method === 'screenshot';
				for (const id of ids) {
					if (!screenshot) {
						localProtectedIds.add(id);
						continue;
					}
					screenshotDispatchIds.add(id);
					localCuaIds.add(id);
				}
			} else if (row.type === 'tool/result') {
				// cua_run_code 里 inspect 的图片只会是 CUA 结果；直接调用 cua 工具的截图同理。
				const callName = callNames.get(row.data?.message?.toolCallId);
				if (isCuaToolName(callName)) {
					for (const id of ids) localCuaIds.add(id);
				} else if (callName === 'run_code') {
					// 通用 PTC 程序也可能用 tools.cua 截图并 inspect。它自己的顶层结果
					// 是截图回显还是别的图片，要等同一次程序里的 ptc-dispatch 证明。
					for (const id of ids) localRunCodeResultIds.add(id);
				} else {
					for (const id of ids) localProtectedIds.add(id);
				}
			} else {
				for (const id of ids) localProtectedIds.add(id);
			}
		}
		for (const id of localCuaIds) cuaIds.add(id);
		for (const id of localProtectedIds) protectedIds.add(id);
		for (const id of localRunCodeResultIds) runCodeResultIds.add(id);
	});
	if (result.aborted) return result;
	for (const id of runCodeResultIds) {
		if (!screenshotDispatchIds.has(id)) protectedIds.add(id);
	}

	const screenshotCandidates = [];
	for (const id of cuaIds) {
		if (protectedIds.has(id)) continue;
		const match = /^sha256:([a-f0-9]{64})$/.exec(id);
		if (match === null) continue;
		const hash = match[1];
		screenshotCandidates.push(join(root, hash.slice(0, 2), hash));
	}
	const screenshotInfos = await mapLimit(screenshotCandidates, STAT_CONCURRENCY, async (file) => {
		try {
			const info = await lstat(file);
			if (info.isSymbolicLink() || !info.isFile()) return null;
			return { file, bytes: info.size };
		} catch {
			return null; // 旧日志引用、文件已经被清过了
		}
	});
	for (const info of screenshotInfos) {
		if (info === null) continue;
		plan.cuaAllowedKeys.add(pathKey(info.file));
		result.files.push({ path: info.file, kind: 'file', category: 'cuaScreenshot', bytes: info.bytes });
	}
	return result;
}

// ── 计划 ───────────────────────────────────────────────────────────────────

/**
 * 组装一次清理计划：选中哪些根目录、哪些目录受保护、哪些缓存目录可整体回收。
 *
 * @param options - `scope`（`SCOPES`）、`dshHome`、`workspaces`（`[{ path, title }]`）。
 * @returns 计划对象。
 */
export function resolvePlan(options) {
	const scope = options?.scope;
	if (scope !== SCOPES.WORKSPACES && scope !== SCOPES.DSH_HOME) {
		throw new CleanupError('invalid-scope', `不支持的清理区域：${String(scope)}`);
	}
	/**
	 * 选中根一律先过 `realpath`。
	 *
	 * 目录联接 / 符号链接当根时，`stat` 看到的是目标目录，扫描与删除实际动的
	 * 也是目标里的东西；不归一化，围栏就会拿“链接本身”的路径去比对，一边
	 * 认为“都在范围内”，一边删的是别处的文件。归一化之后界面上写的范围就是
	 * 真正的范围，DSH 自己注册工作区也是这么做的。
	 */
	const canonical = (value) => {
		try {
			// 必须用 native：Windows 上 JS 版的 realpath 不会解析目录联接，
			// 只有系统调用会。
			return realpathSync.native(value);
		} catch {
			try {
				return realpathSync(value);
			} catch {
				return value;
			}
		}
	};

	// DSH_HOME 也必须落成真实路径：它是目录联接时，`isWithin(real, home)` 会
	// 因为前缀不同而返回 false，工作区与 DSH_HOME 的重叠检查就失效了。
	const home = canonical(validateRoot(options.dshHome ?? dshHomePath(), { allowMissing: true }) ?? resolve(options.dshHome ?? dshHomePath()));
	const warnings = [];
	const roots = [];
	const seen = new Set();

	const push = (candidate, label) => {
		const abs = validateRoot(candidate);
		if (abs === null) {
			if (typeof candidate === 'string' && candidate.trim().length > 0) {
				warnings.push(`${label}不可用，已跳过：${candidate}`);
			}
			return;
		}
		const real = canonical(abs);
		const key = pathKey(real);
		if (seen.has(key)) return;
		// canonical 之后可能变成卷根（候选本身是指向卷根的目录联接）。候选的
		// validateRoot 看的是链接路径，拦不住这种情况，所以要按真实路径再拦一次。
		if (validateRoot(real) === null) {
			warnings.push(`${label}不是可清理的目录，已跳过：${real}`);
			return;
		}
		// 绝不把 DSH_HOME 装进工作区范围的根里（否则等于连带清理 DSH_HOME）。
		// 相等、被包含、以及“包含 DSH_HOME”三种关系都要挡住：最后一种会顺着
		// 遍历走进 DSH_HOME，一样会删到它的原子写中间文件。
		if (scope === SCOPES.WORKSPACES && (pathKey(home) === pathKey(real) || isWithin(real, home) || isWithin(home, real))) {
			warnings.push(`工作区与 DSH_HOME 重叠，出于安全已跳过：${real}`);
			return;
		}
		// 已经被别的根整个包住的候选不用再来一遍，否则同一条垃圾会被列两次。
		if (roots.some((root) => isWithin(real, root))) {
			warnings.push(`工作区已被另一个根覆盖，已跳过：${real}`);
			return;
		}
		// 反向包含：registry 先返回子目录、后返回父目录时，新根会把已有根整个
		// 包住。这时要移除已有根、只留最外层；否则子树会被遍历两遍，统计翻倍、
		// 清单里出现重复路径。
		for (let index = roots.length - 1; index >= 0; index -= 1) {
			if (isWithin(roots[index], real)) {
				warnings.push(`工作区已被另一个根覆盖，已跳过：${roots[index]}`);
				roots.splice(index, 1);
			}
		}
		seen.add(key);
		roots.push(real);
	};

	if (scope === SCOPES.WORKSPACES) {
		for (const workspace of Array.isArray(options.workspaces) ? options.workspaces : []) {
			const title = typeof workspace?.title === 'string' && workspace.title.length > 0 ? workspace.title : '工作区';
			push(workspace?.path, `${title}（${String(workspace?.path)}）`);
		}
		if (roots.length === 0) {
			throw new CleanupError('no-workspace', '没有可清理的工作区：没有登记过工作区，或登记的路径都不可用。', { status: 409 });
		}
	} else {
		if (!existsSync(home)) {
			throw new CleanupError('no-dsh-home', `找不到 DSH_HOME：${home}`, { status: 409 });
		}
		push(home, 'DSH_HOME');
		// 卷根之类的候选会被 validateRoot 拒掉；此时不能拿着一个空 roots 继续，
		// 否则后面 cacheRoots 仍可能生效，等于绕过“拒收卷根”的围栏。
		if (roots.length === 0) {
			throw new CleanupError('no-dsh-home', `DSH_HOME 不是可清理的目录：${home}`, { status: 409 });
		}
	}

	const protectedPaths = new Set();
	const cacheRoots = [];
	// 基础跳过表只有 SKIP_DIR_NAMES 一份（遍历时用 isSkippedDirName 判定），
	// 这里只装「本次范围额外要跳的」，避免同一张表在计划与遍历里各存一份。
	const extraSkipDirNames = new Set();

	let cuaScreenshotRoot = null;
	let sessionsRoot = null;
	if (scope === SCOPES.DSH_HOME) {
		const homeRoot = roots[0];
		cuaScreenshotRoot = join(homeRoot, 'attachments', 'v1', 'objects');
		sessionsRoot = join(homeRoot, 'sessions');
		for (const name of DSH_HOME_PROTECTED) {
			extraSkipDirNames.add(name.toLowerCase());
			const abs = join(homeRoot, name);
			if (existsSync(abs)) protectedPaths.add(pathKey(abs));
		}
		for (const name of DSH_HOME_CACHE_ROOTS) {
			const abs = join(homeRoot, name);
			if (existsSync(abs)) cacheRoots.push(abs);
		}
	}

	return {
		scope,
		dshHome: home,
		roots,
		warnings,
		extraSkipDirNames,
		cacheRoots,
		protectedPaths,
		cuaScreenshotRoot,
		sessionsRoot,
		cuaAllowedKeys: new Set(),
		rootKeys: new Set(roots.map(pathKey)),
		neverPruneKeys: new Set([...cacheRoots, ...protectedPaths].map(pathKey)),
	};
}

// ── 扫描 ───────────────────────────────────────────────────────────────────

/**
 * 递归测量一棵目录的大小与文件数（跳过符号链接）。
 *
 * 走的是和主遍历同一份额度：缓存树再大也不能把「最多访问 500000 个条目」这条
 * 上限吃掉，否则一个巨大的 `.cache` 就能让扫描变成无上限遍历。
 *
 * @param dir - 目录路径。
 * @param budget - 与主遍历共用的条目预算（`createBudget()` 的结果）。
 * @param signal - 可选的取消信号；已取消时尽快收手。
 * @returns `{ bytes, capped }`。
 */
async function measureTree(dir, budget, signal = undefined) {
	let bytes = 0;
	let capped = false;
	if (budget.remaining() <= 0) return { bytes: 0, capped: true };
	let pending = [dir];
	const files = [];
	while (pending.length > 0 && !capped) {
		if (signal?.aborted) {
			capped = true;
			break;
		}
		const batch = pending;
		pending = [];
		await mapLimit(batch, TREE_MEASURE_CONCURRENCY, async (current) => {
			if (capped || signal?.aborted) {
				capped = true;
				return;
			}
			let list;
			try {
				list = await readdir(current, { withFileTypes: true });
			} catch {
				return;
			}
			for (const entry of list) {
				if (signal?.aborted) {
					capped = true;
					return;
				}
				// 每个条目只占一格预算，且与主遍历共用同一份：谁先取到算谁的。
				if (!budget.take()) {
					capped = true;
					return;
				}
				if (entry.isSymbolicLink()) continue;
				const full = join(current, entry.name);
				if (entry.isDirectory()) {
					pending.push(full);
					continue;
				}
				if (entry.isFile()) files.push(full);
			}
		});
	}
	// 取消时不要再为已知候选逐条 lstat，尽早把控制权还给调用方。
	if (signal?.aborted) return { bytes: 0, capped: true };
	// 大小统计并发做，目录遍历本身仍是串行的（只读目录项，不 stat）。
	const sizes = await mapLimit(files, STAT_CONCURRENCY, async (file) => {
		try {
			return (await lstat(file)).size;
		} catch {
			return 0; // 读不到大小就当 0
		}
	});
	for (const size of sizes) bytes += size;
	return { bytes, capped };
}

/**
 * 收集一次扫描的全部候选。
 * @param plan - `resolvePlan()` 的结果。
 * @param options - `signal`：可选的 `AbortSignal`，取消时尽快返回部分结果。
 * @returns 候选与统计。
 */
export async function collectCandidates(plan, options = {}) {
	const signal = options?.signal;
	const files = [];
	const dirs = [];
	const warnings = [...plan.warnings];
	const failures = [];
	const categories = {
		temp: { count: 0, bytes: 0 },
		noise: { count: 0, bytes: 0 },
		cache: { count: 0, bytes: 0 },
		cuaScreenshot: { count: 0, bytes: 0 },
	};
	const budget = createBudget(MAX_ENTRIES);
	let capped = false;
	let aborted = false;
	const cancelled = () => signal?.aborted === true;
	// 命中的文件先记路径，遍历结束后统一并发取大小：逐个 await lstat 是原来最慢的一段。
	const pendingFiles = [];

	const addFile = (candidate) => {
		files.push(candidate);
		categories[candidate.category].count += 1;
		categories[candidate.category].bytes += candidate.bytes;
	};
	const addDir = (candidate) => {
		dirs.push(candidate);
		categories[candidate.category].count += 1;
		categories[candidate.category].bytes += candidate.bytes;
	};

	// DSH_HOME 的派生缓存根：内容整体回收，目录本身保留。
	for (const cacheRoot of plan.cacheRoots) {
		if (cancelled()) {
			aborted = true;
			break;
		}
		let list;
		try {
			list = await readdir(cacheRoot, { withFileTypes: true });
		} catch (reason) {
			failures.push({ path: cacheRoot, message: messageOf(reason) });
			continue;
		}
		const cacheDirs = [];
		for (const entry of list) {
			if (cancelled()) {
				aborted = true;
				break;
			}
			if (entry.isSymbolicLink()) continue;
			const full = join(cacheRoot, entry.name);
			if (entry.isDirectory()) {
				cacheDirs.push(full);
			} else if (entry.isFile()) {
				if (!budget.take()) capped = true;
				pendingFiles.push({ path: full, kind: 'file', category: 'cache' });
			}
		}
		if (aborted) break;
		const measuredDirs = await mapLimit(cacheDirs, CACHE_MEASURE_CONCURRENCY, async (full) => {
			if (cancelled()) return null;
			return { path: full, measured: await measureTree(full, budget, signal) };
		});
		for (const item of measuredDirs) {
			if (item === null) continue;
			if (item.measured.capped) capped = true;
			addDir({ path: item.path, kind: 'dir', category: 'cache', bytes: item.measured.bytes });
		}
		if (cancelled()) {
			aborted = true;
			break;
		}
	}

	// 缓存根的子树在下面那轮会被再走一遍，同一批文件就会既算进 cacheRoots、
	// 又算进主遍历：预览里出现两条互相包含的路径，体积也翻倍。
	const cacheRootKeys = new Set(plan.cacheRoots.map(pathKey));
	// 按层分批并行 readdir：同一批最多 WALK_CONCURRENCY 个目录同时读。每个目录
	// 里的条目仍按原顺序逐条判定，分类规则、跳过表、预算限制都没有变，只是把
	// 原本一次只能等一个目录的串行等待重叠起来。
	let pendingDirs = plan.roots.map((root) => ({ dir: root, depth: 0 }));
	while (pendingDirs.length > 0) {
		if (cancelled()) {
			aborted = true;
			break;
		}
		if (budget.remaining() <= 0) {
			capped = true;
			break;
		}
		const batch = pendingDirs;
		pendingDirs = [];
		const results = await mapLimit(batch, WALK_CONCURRENCY, async ({ dir, depth }) => {
			if (cancelled()) return { aborted: true };
			if (depth > MAX_DEPTH) return { capped: true };
			let list;
			try {
				list = await readdir(dir, { withFileTypes: true });
			} catch (reason) {
				failures.push({ path: dir, message: messageOf(reason) });
				return {};
			}
			for (const entry of list) {
				if (cancelled()) return { aborted: true };
				if (!budget.take()) return { capped: true };
				const full = join(dir, entry.name);
				if (entry.isSymbolicLink()) continue; // 绝不跟随链接
				if (entry.isDirectory()) {
					const lower = entry.name.toLowerCase();
					if (isSkippedDirName(lower) || plan.extraSkipDirNames.has(lower)) continue;
					if (plan.protectedPaths.has(pathKey(full))) continue;
					if (cacheRootKeys.has(pathKey(full))) continue; // 上面那轮已经整体收走了
					if (CACHE_DIR_NAMES.has(lower)) {
						if (cancelled()) return { aborted: true };
						const measured = await measureTree(full, budget, signal);
						if (measured.capped) capped = true;
						addDir({ path: full, kind: 'dir', category: 'cache', bytes: measured.bytes });
						continue; // 整棵剪掉，不再深入
					}
					pendingDirs.push({ dir: full, depth: depth + 1 });
					continue;
				}
				if (!entry.isFile()) continue;
				const category = classifyFileName(entry.name);
				if (category === null) continue;
				pendingFiles.push({ path: full, kind: 'file', category });
			}
			return {};
		});
		for (const item of results) {
			if (item.aborted) aborted = true;
			if (item.capped) capped = true;
		}
	}

	// Computer Use 截图藏在受保护的 attachments 下，只能凭会话记录中的 CUA 截图
	// 调用 ID 精确认领；不能按图片格式或尺寸去猜。取消后不再继续识别。
	let screenshotFiles = [];
	if (!aborted) {
		const screenshots = await discoverCuaScreenshots(plan, { signal });
		warnings.push(...screenshots.warnings);
		if (screenshots.capped) capped = true;
		if (screenshots.aborted) aborted = true;
		else screenshotFiles = screenshots.files;
	}

	// 统一并发量大小：结果按收集顺序回填，统计口径不变。取消后不再为已收集的
	// 候选补 stat，直接返回部分结果（调用方也拿不到这份预览）。
	const sized = aborted
		? []
		: await mapLimit(pendingFiles, STAT_CONCURRENCY, async (item) => {
				let bytes = 0;
				try {
					bytes = (await lstat(item.path)).size;
				} catch {
					/* 读不到就当 0，交给删除阶段判失败 */
				}
				return { path: item.path, kind: 'file', category: item.category, bytes };
			});
	for (const item of sized) addFile(item);
	if (!aborted) for (const item of screenshotFiles) addFile(item);

	if (capped) warnings.push(`扫描达到上限（${MAX_ENTRIES} 个条目 / ${MAX_DEPTH} 层），结果可能不完整。`);

	const fileBytes = files.reduce((total, item) => total + item.bytes, 0);
	const dirBytes = dirs.reduce((total, item) => total + item.bytes, 0);

	return {
		files,
		dirs,
		categories,
		warnings,
		failures,
		visited: budget.used,
		capped,
		aborted,
		totals: { files: files.length, dirs: dirs.length, bytes: fileBytes + dirBytes },
	};
}

/**
 * 汇总成浏览器端可用的预览。
 *
 * `items` 是**本次全部候选**（按体积降序），不是抽样：浏览器端默认只渲染前若干条，
 * 点「展开」就把整份清单铺开。只有超过 `ITEM_LIMIT` 这种极端情况才会截断，并用
 * `itemsTruncated` 标出来，好让界面明确告诉用户「还有没列出来的」。
 *
 * @param plan - 计划。
 * @param options - `signal`：可选的 `AbortSignal`，浏览器取消请求时提前收手。
 * @returns 预览对象。
 */
export async function scan(plan, options = {}) {
	const collected = await collectCandidates(plan, options);
	const items = listItems([...collected.files, ...collected.dirs]);
	return {
		scope: plan.scope,
		roots: plan.roots,
		cacheRoots: plan.cacheRoots,
		rootsLabel: describeRoots(plan),
		totals: collected.totals,
		categories: collected.categories,
		items: items.slice(0, ITEM_LIMIT),
		itemsTruncated: items.length > ITEM_LIMIT,
		scanFailures: collected.failures.slice(0, FAILURE_LIMIT),
		scanFailureCount: collected.failures.length,
		warnings: collected.warnings,
		visited: collected.visited,
		capped: collected.capped,
		aborted: collected.aborted,
	};
}

/**
 * 候选清单：按体积从大到小排，只保留界面需要的字段。
 * @param candidates - 候选列表。
 * @returns 清单项数组。
 */
function listItems(candidates) {
	return [...candidates]
		.sort((left, right) => right.bytes - left.bytes)
		.map((item) => ({ path: item.path, kind: item.kind, category: item.category, bytes: item.bytes }));
}

/**
 * 选中范围的可读描述。
 * @param plan - 计划。
 * @returns 字符串数组。
 */
export function describeRoots(plan) {
	if (plan.scope === SCOPES.DSH_HOME) return [`DSH_HOME（${plan.dshHome}）`];
	return plan.roots.map((root) => `工作区 ${root}`);
}

/**
 * 断言待删路径确实落在范围内，且不是受保护对象。
 * @param target - 待删路径。
 * @param plan - 计划。
 * @returns 规范化路径。
 */
function assertDeletable(target, plan) {
	const abs = resolve(target);
	if (!plan.roots.some((root) => isWithin(abs, root))) {
		throw new CleanupError('boundary-violation', `拒绝删除选中范围之外的路径：${abs}`, { status: 500 });
	}
	for (const protectedPath of plan.protectedPaths) {
		if (pathKey(abs) === protectedPath || isWithin(abs, protectedPath)) {
			// attachments 整棵受保护；唯一例外是从会话记录里按 CUA 截图调用
			// 精确认领到的对象文件，路径本身也必须在白名单集合里。
			if (plan.cuaAllowedKeys?.has(pathKey(abs))) continue;
			throw new CleanupError('boundary-violation', `拒绝删除受保护的路径：${abs}`, { status: 500 });
		}
	}
	if (plan.neverPruneKeys.has(pathKey(abs))) {
		throw new CleanupError('boundary-violation', `拒绝删除范围根目录本身：${abs}`, { status: 500 });
	}
	return abs;
}

/**
 * 尽最大努力放宽一棵树的删除权限。
 *
 * 只 chmod 目标本身修不了「目录里的只读文件」：POSIX 下能不能 unlink 子项取决于
 * 父目录有没有写权限，而子文件自己的位也不该在失败时被忽略。所以目录场景要
 * 自底向上把子项和目录都放开：文件 `0o666`，目录 `0o700`（必须带 `x`，否则连
 * 进都进不去，`0o666` 那种写法对目录反而是帮倒忙）。
 *
 * 全程不跟随链接；chmod 失败只跳过该项，最后仍交给 `rm` 判成败。
 *
 * @param target - 绝对路径。
 */
async function relaxPermissions(target) {
	let info;
	try {
		info = await lstat(target);
	} catch {
		return;
	}
	if (info.isSymbolicLink()) return;
	if (!info.isDirectory()) {
		try {
			await chmod(target, 0o666);
		} catch {
			/* 权限不足就放弃，交给 rm 报原始错误 */
		}
		return;
	}
	const dirs = [];
	const stack = [target];
	while (stack.length > 0) {
		const current = stack.pop();
		dirs.push(current);
		let list;
		try {
			list = await readdir(current, { withFileTypes: true });
		} catch {
			continue;
		}
		for (const entry of list) {
			const full = join(current, entry.name);
			if (entry.isSymbolicLink()) continue;
			if (entry.isDirectory()) {
				stack.push(full);
				continue;
			}
			try {
				await chmod(full, 0o666);
			} catch {
				/* 例如文件已被删除 / 无权限，继续 */
			}
		}
	}
	// 子项都放开之后再放开目录；顺序反了会在只读子目录上卡住。
	for (const dir of dirs.reverse()) {
		try {
			await chmod(dir, 0o700);
		} catch {
			/* 同上 */
		}
	}
}

/**
 * 删除一个候选，遇到只读等可恢复错误时重试一次。
 * @param target - 绝对路径。
 * @param recursive - 是否递归删除目录。
 * @returns 成功时为 true。
 */
async function removeTarget(target, recursive) {
	try {
		await rm(target, { recursive, force: true, maxRetries: 2, retryDelay: 80 });
		return true;
	} catch (first) {
		try {
			await relaxPermissions(target);
			await rm(target, { recursive, force: true, maxRetries: 2, retryDelay: 80 });
			return true;
		} catch {
			throw first;
		}
	}
}

/**
 * 把「用户确认过的那份清单」变成待删候选。
 *
 * 预览与实际删除之间隔着一次用户点击，期间目录里可能出现新文件；如果清理时
 * 重新扫一遍，用户从没见过的文件也会被删掉。所以删除只认客户端回传的那份
 * 清单——但**清单本身不被信任**：每条都要重新过一遍围栏（在选中范围内）、
 * 白名单（名字仍属于临时/噪声/缓存目录）与 `lstat`（不再是链接），任何一条
 * 不过就记进 failures 并跳过。这样「只删白名单里的垃圾」这条性质仍然由 Host
 * 独立成立，而不是靠前端的自觉。
 *
 * @param plan - 计划。
 * @param claims - 清单项数组，`{ path }`。
 * @param options - `maxClaims` / `maxEntries`：可选的预算覆盖（默认即生产上限，测试用）。
 * @returns 与 `collectCandidates` 同形的候选集合。
 */
export async function revalidateClaims(plan, claims, options = {}) {
	const files = [];
	const dirs = [];
	const rejected = [];
	const warnings = [...plan.warnings];
	const cacheRootKeys = new Set(plan.cacheRoots.map(pathKey));
	const all = Array.isArray(claims) ? claims : [];
	// 界面最多回传 2000 条（ITEM_LIMIT），但 Host 不能假设请求来自界面：本机同源
	// 进程可以塞更多路径，每条目录 claim 都会触发一次 `measureTree`。没有上限的话
	// 「最多访问 500000 个条目」这条防呆会被拆成很多次、每次各用满一份预算。
	const maxClaims = Number.isSafeInteger(options.maxClaims) && options.maxClaims > 0 ? options.maxClaims : MAX_CLAIMS;
	const maxEntries = Number.isSafeInteger(options.maxEntries) && options.maxEntries > 0 ? options.maxEntries : MAX_ENTRIES;
	const entryBudget = createBudget(maxEntries);
	let capped = false;
	// 每次清理都用当前的会话记录重新认领 CUA 截图，不信任浏览器回传的任意
	// attachments 路径。预览时的集合只供展示，不能跨请求当授权。
	if (plan.cuaScreenshotRoot) {
		const screenshots = await discoverCuaScreenshots(plan);
		warnings.push(...screenshots.warnings);
		if (screenshots.capped) capped = true;
	}
	if (all.length > maxClaims) {
		capped = true;
		warnings.push(`回传清单 ${all.length} 条，超过 ${maxClaims} 条上限，只处理前 ${maxClaims} 条。`);
	}
	for (const claim of all.slice(0, maxClaims)) {
		const raw = typeof claim?.path === 'string' ? claim.path.trim() : '';
		if (raw.length === 0) continue;
		const abs = resolve(raw);
		if (!plan.roots.some((root) => isWithin(abs, root))) {
			rejected.push({ path: abs, message: '不在选中范围内，已跳过' });
			continue;
		}
		let info;
		try {
			info = await lstat(abs);
		} catch {
			continue; // 已经不在了，没什么可删
		}
		if (info.isSymbolicLink()) {
			rejected.push({ path: abs, message: '是符号链接 / 目录联接，已跳过' });
			continue;
		}
		if (plan.cuaAllowedKeys?.has(pathKey(abs)) === true) {
			if (!info.isFile()) {
				rejected.push({ path: abs, message: '不是截图文件，已跳过' });
				continue;
			}
			files.push({ path: abs, kind: 'file', category: 'cuaScreenshot', bytes: info.size });
			continue;
		}
		const name = basename(abs);
		const parent = dirname(abs);
		const inCacheRoot = cacheRootKeys.has(pathKey(parent));
		if (info.isDirectory()) {
			if (!inCacheRoot && !isCacheDirName(name)) {
				rejected.push({ path: abs, message: '不在白名单里，已跳过' });
				continue;
			}
			// 预算用完就不再量体积：删除本身不依赖这个数字，但量一棵大目录是纯 IO。
			const measured = await measureTree(abs, entryBudget);
			if (measured.capped) capped = true;
			dirs.push({ path: abs, kind: 'dir', category: 'cache', bytes: measured.bytes });
			continue;
		}
		if (!info.isFile()) continue;
		const category = inCacheRoot ? 'cache' : classifyFileName(name);
		if (category === null) {
			rejected.push({ path: abs, message: '不在白名单里，已跳过' });
			continue;
		}
		files.push({ path: abs, kind: 'file', category, bytes: info.size });
	}
	return {
		files,
		dirs,
		warnings,
		failures: [],
		rejected,
		visited: entryBudget.used,
		capped,
	};
}

/**
 * 执行清理：逐个断言围栏 → 删除 → 回收因此变空的目录。
 *
 * 传了 `options.items`（用户在确认框里看到的那份清单）就只删这些；没传才
 * 重新扫一遍，那是给命令行调用留的兜底路径。
 *
 * @param plan - 计划。
 * @param options - `items`（确认过的清单）。
 * @returns 清理结果。
 */
export async function clean(plan, options = {}) {
	const claims = Array.isArray(options.items) ? options.items : null;
	const collected = claims === null ? await collectCandidates(plan) : await revalidateClaims(plan, claims);
	const removedFiles = [];
	const removedDirs = [];
	const removedEmptyDirs = [];
	// 被拒的“清单项”算删除失败：用户在确认框里点过它，就得知道它没删成。
	const failures = [...(collected.rejected ?? [])];
	let freedBytes = 0;
	let removedFileCount = 0;
	let removedDirCount = 0;
	let removedEmptyDirCount = 0;

	// 回收「因为本次删除才变空」的目录：从被删项的父目录一路往上收，
	// 碰到选中根 / 受保护目录 / 缓存根就停。原本就存在的空目录不动。
	const touched = new Set();
	const rememberAncestors = (target) => {
		let current = dirname(target);
		for (;;) {
			if (current === undefined || current.length === 0 || pathKey(current) === pathKey(dirname(current))) break;
			const key = pathKey(current);
			if (plan.rootKeys.has(key) || plan.neverPruneKeys.has(key)) break;
			touched.add(current);
			current = dirname(current);
		}
	};

	const remove = async (candidate, recursive) => {
		let abs;
		try {
			abs = assertDeletable(candidate.path, plan);
		} catch (reason) {
			failures.push({ path: candidate.path, message: messageOf(reason) });
			return false;
		}
		try {
			const info = await lstat(abs);
			if (info.isSymbolicLink()) {
				failures.push({ path: abs, message: '是符号链接 / 目录联接，已跳过' });
				return false;
			}
		} catch {
			return false; // 已经不在了
		}
		try {
			if (!(await removeTarget(abs, recursive))) return false;
		} catch (reason) {
			failures.push({ path: abs, message: messageOf(reason) });
			return false;
		}
		freedBytes += candidate.bytes;
		if (recursive) {
			removedDirCount += 1;
			if (removedDirs.length < RESULT_PATH_LIMIT) removedDirs.push(abs);
		} else {
			removedFileCount += 1;
			if (removedFiles.length < RESULT_PATH_LIMIT) removedFiles.push(abs);
		}
		rememberAncestors(abs);
		return true;
	};

	// 文件之间互不依赖，限定并发删除；目录在文件之后单独删，避免边删子项边删父项。
	await mapLimit(collected.files, REMOVE_CONCURRENCY, (file) => remove(file, false));
	await mapLimit(collected.dirs, REMOVE_CONCURRENCY, (dir) => remove(dir, true));

	const ordered = [...touched].sort((left, right) => right.split(/[\\/]/).length - left.split(/[\\/]/).length);
	for (const dir of ordered) {
		try {
			await rmdir(dir);
		} catch {
			continue; // 非空 / 不存在 / 无权限：本来就不该动它
		}
		removedEmptyDirCount += 1;
		if (removedEmptyDirs.length < RESULT_PATH_LIMIT) removedEmptyDirs.push(dir);
	}

	return {
		scope: plan.scope,
		roots: plan.roots,
		cacheRoots: plan.cacheRoots,
		rootsLabel: describeRoots(plan),
		removedFiles,
		removedFileCount,
		removedDirs,
		removedDirCount,
		removedEmptyDirs,
		removedEmptyDirCount,
		freedBytes,
		failures: failures.slice(0, FAILURE_LIMIT),
		failureCount: failures.length,
		scanFailures: collected.failures.slice(0, FAILURE_LIMIT),
		scanFailureCount: collected.failures.length,
		warnings: collected.warnings,
		visited: collected.visited,
		capped: collected.capped,
	};
}
