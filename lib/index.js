/**
 * file-cleanup —— Host 半边。
 *
 * 提供一条同源、仅本机可用的接口：浏览器半边点「文件清理」→ 选区域 → 这里先
 * 扫一遍给出预览 → 用户确认后按白名单删除所选范围内的垃圾文件。
 *
 * 只依赖 Node 内置模块，不引入任何 @deepseek-ai/* 运行时依赖，方便单独测试。
 *
 * 安全边界：
 * - 每个待删路径在删除前都断言「严格位于某个选中根目录之内」，且不是根目录本身；
 * - 扫描时整棵跳过符号链接、`.git`、`node_modules`；
 * - DSH_HOME 区域只回收 `cache`（派生缓存）与白名单垃圾，`sessions` / `storages` /
 *   `profiles` / `attachments` / `dsh-runtimes` 一律不碰；
 * - 清理动作要求请求体显式带 `confirm: true`，防止误触发。
 *
 * @module file-cleanup
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { CleanupError, SCOPES, clean, dshHomePath, resolvePlan, scan } from './core.js';

/** 插件名（Loader 内的模块级名字）。 */
export const name = 'file-cleanup';

/** webServer 就绪后才应用。 */
export const inject = ['webServer'];

/**
 * 接口路径。
 *
 * 不做成插件配置：浏览器半边拿不到 Host 的 `config`，一旦允许改路由，两边就
 * 会各自记住不同的路径，改完只剩一个 404。
 */
const ROUTE = '/file-cleanup';

/**
 * 请求体上限，防呆。
 *
 * 确认框里那份清单（最多 2000 条）要回传给 Host，16KB 装不下，所以放到 1MB；
 * 超过就报 413，不会静默截断。
 */
const MAX_BODY_BYTES = 1_048_576;

/**
 * 回环地址判定：`localhost` / `127.0.0.0/8` / `::1`。
 *
 * 「只允许同源」在 DNS rebinding 面前不够：攻击者的页面把域名指向 127.0.0.1，
 * 它的 `Origin` 与 `Host` 会一起变成同一个攻击者域名，比对照样相等。所以这条
 * 接口只认回环 Host——这也和「只在 127.0.0.1 的 webServer 上」的声明对齐。
 *
 * @param host - `Host` 头（可能带端口）。
 * @returns 是回环时为 true。
 */
function isLoopbackHost(host) {
	if (typeof host !== 'string' || host.length === 0) return false;
	let name = host;
	if (name.startsWith('[')) {
		const end = name.indexOf(']');
		if (end === -1) return false;
		name = name.slice(1, end);
	} else {
		const colon = name.lastIndexOf(':');
		if (colon !== -1) name = name.slice(0, colon);
	}
	const lower = name.toLowerCase();
	if (lower === 'localhost' || lower === '::1' || lower === '0:0:0:0:0:0:0:1') return true;
	const parts = lower.split('.');
	if (parts.length !== 4) return false;
	if (parts[0] !== '127') return false;
	return parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

/**
 * 只允许本机同源请求。
 *
 * - `Host` 必须是回环地址（挡 DNS rebinding）；
 * - `Sec-Fetch-Site`（浏览器一定会带）标着 `cross-site` 一律拒；
 * - 带 `Origin` 时必须与 `Host` 同源；没有 `Origin` 的本地进程调用放行。
 *
 * @param req - Node 请求对象。
 * @returns 允许时为 true。
 */
function sameOrigin(req) {
	const host = req.headers.host;
	if (!isLoopbackHost(host)) return false;
	const site = req.headers['sec-fetch-site'];
	if (typeof site === 'string' && site.length > 0) {
		const normalized = site.toLowerCase();
		if (normalized !== 'same-origin' && normalized !== 'none') return false;
	}
	const origin = req.headers.origin;
	if (typeof origin !== 'string' || origin.length === 0) return true;
	if (origin === 'null') return false;
	let originHost;
	try {
		originHost = new URL(origin).host;
	} catch {
		return false;
	}
	return originHost.toLowerCase() === host.toLowerCase();
}

/**
 * 读取并解析 JSON 请求体。
 *
 * 超长与非法 JSON 分开报：前者 413，后者才 400。超长时不立刻 `destroy`——
 * 那会让响应在刷出去之前就断线，客户端只看到 socket 错误而不是 413。这里改成
 * 停止收字节、把剩下的排干；只有明显恶意的大流量（超过上限 8 倍）才切断。
 *
 * @param req - Node 请求对象。
 * @returns `{ ok: true, body }` 或 `{ ok: false, code }`。
 */
function readJsonBody(req) {
	return new Promise((done) => {
		// 客户端提前断开时 Node 只会发 close（不带 end），Promise 不落地就会把这次
		// 请求挂住、日志里也看不出原因。用 settled 保证只结算一次。
		let settled = false;
		const settle = (value) => {
			if (settled) return;
			settled = true;
			done(value);
		};
		let size = 0;
		let oversize = false;
		const chunks = [];
		req.on('data', (chunk) => {
			if (oversize) return;
			size += chunk.length;
			if (size > MAX_BODY_BYTES) {
				oversize = true;
				settle({ ok: false, code: 'payload-too-large' });
				if (size > MAX_BODY_BYTES * 8) req.destroy();
				else req.resume?.();
				return;
			}
			chunks.push(chunk);
		});
		req.on('end', () => {
			if (oversize) return;
			try {
				settle({ ok: true, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
			} catch {
				settle({ ok: false, code: 'bad-request' });
			}
		});
		req.on('error', () => {
			settle({ ok: false, code: 'aborted' });
		});
		req.on('close', () => {
			// 正常请求也会走 close；此时 end 已经结算过，settle 会直接忽略。
			if (!settled) settle({ ok: false, code: 'aborted' });
		});
	});
}

/**
 * 规范化一个工作区条目，返回 `[{ id, title, path }]` 中的一项。
 * @param push - 收集函数。
 * @param id - 工作区 id。
 * @param title - 工作区标题。
 * @param path - 目录路径。
 */
function pushWorkspaceDirectory(push, id, title, path) {
	if (typeof path !== 'string' || path.length === 0) return;
	push({
		id: typeof id === 'string' ? id : '',
		title: typeof title === 'string' && title.length > 0 ? title : '',
		path,
	});
}

/**
 * 从一条工作区记录解析目录。
 *
 * 新版工作区记录不再带 `path`，而是用 `defaultEnvironmentId` 指向
 * `environments` 表中的一条记录；该记录的 `resources` 列出这个工作区的
 * 全部目录，第一个是主目录。旧版记录直接带 `path`，继续兼容。
 * 不在新版字段和旧版字段之间混用：有环境就取环境里的全部目录资源，
 * 只有没有环境的旧记录才读 `path`。
 *
 * @param registry - 运行时的 workspaceRegistry（可为 undefined）。
 * @param entry - 工作区记录。
 * @returns 目录路径数组。
 */
function workspacePathsFromRegistry(registry, entry) {
	const paths = [];
	const pushPath = (value) => {
		if (typeof value === 'string' && value.length > 0) paths.push(value);
	};

	// 旧版：记录本身带 path。
	if (typeof entry?.path === 'string' && entry.path.length > 0) {
		pushPath(entry.path);
		return paths;
	}

	const environmentId = entry?.defaultEnvironmentId;
	if (typeof environmentId !== 'string' || environmentId.length === 0) return paths;
	const environments = registry?.environments;
	if (environments === null || typeof environments !== 'object') return paths;

	try {
		const environment = environments.get?.(environmentId);
		if (Array.isArray(environment?.resources)) {
			for (const resource of environment.resources) {
				if (resource?.kind !== 'dir') continue;
				pushPath(resource.path);
			}
		}
	} catch {
		// 单个工作区的环境读失败不拖垮其余工作区，也不退回可能过期的文件。
	}
	if (paths.length > 0) return paths;

	try {
		pushPath(environments.mainDirectory?.(environmentId));
	} catch {
		// 环境记录确实不存在时保持为空，由调用方决定是否回退到存储文件。
	}
	return paths;
}

/**
 * 从 `workspace.json` 文档解析工作区目录，兼容 v3（环境）和 v2（path）。
 *
 * @param document - workspace.json 解析后的对象。
 * @returns `[{ id, title, path }]`。
 */
function workspacesFromDocument(document) {
	const result = [];
	const workspaces = document?.tables?.workspaces;
	if (workspaces === null || typeof workspaces !== 'object') return result;
	const environments = document?.tables?.environments;
	const orderedIds = Array.isArray(document?.global?.workspaceIds)
		? document.global.workspaceIds.filter((id) => typeof id === 'string' && Object.hasOwn(workspaces, id))
		: [];
	const seenIds = new Set(orderedIds);
	for (const id of Object.keys(workspaces)) {
		if (!seenIds.has(id)) {
			seenIds.add(id);
			orderedIds.push(id);
		}
	}

	for (const id of orderedIds) {
		const row = workspaces[id];
		if (row === null || typeof row !== 'object') continue;
		const title = typeof row.title === 'string' ? row.title : '';
		if (typeof row.path === 'string' && row.path.length > 0) {
			pushWorkspaceDirectory(result.push.bind(result), id, title, row.path);
			continue;
		}

		const environmentId = row.defaultEnvironmentId;
		if (typeof environmentId !== 'string' || environmentId.length === 0) continue;
		const environment = environments?.[environmentId];
		if (!Array.isArray(environment?.resources)) continue;
		for (const resource of environment.resources) {
			if (resource?.kind !== 'dir') continue;
			pushWorkspaceDirectory(result.push.bind(result), id, title, resource.path);
		}
	}
	return result;
}

/**
 * 列出已登记的工作区目录。
 *
 * 优先问运行时的 `workspaceRegistry`（通过默认环境的资源读取目录）；
 * 拿不到时退回读 `$DSH_HOME/storages/workspace.json`，兼容 v3 和旧格式。
 *
 * @param ctx - Cordis 上下文。
 * @returns `[{ id, title, path }]`；一个工作区有多个目录时会展开成多项。
 */
export function listWorkspaces(ctx) {
	const workspaces = [];
	const push = (entry) => {
		if (typeof entry?.path !== 'string' || entry.path.length === 0) return;
		workspaces.push({
			id: typeof entry.id === 'string' ? entry.id : '',
			title: typeof entry.title === 'string' && entry.title.length > 0 ? entry.title : '',
			path: entry.path,
		});
	};
	try {
		const registry = ctx.get?.('workspaceRegistry');
		const listed = registry?.list?.();
		if (Array.isArray(listed)) {
			for (const entry of listed) {
				if (entry === null || typeof entry !== 'object') continue;
				for (const path of workspacePathsFromRegistry(registry, entry)) {
					pushWorkspaceDirectory(push, entry.id, entry.title, path);
				}
			}
		}
	} catch (error) {
		ctx.logger?.debug?.(`file-cleanup: 读取工作区注册表失败: ${String(error)}`);
	}
	if (workspaces.length === 0) {
		try {
			const file = join(dshHomePath(), 'storages', 'workspace.json');
			const document = JSON.parse(readFileSync(file, 'utf8'));
			for (const entry of workspacesFromDocument(document)) push(entry);
		} catch (error) {
			ctx.logger?.debug?.(`file-cleanup: 读取 workspace.json 失败: ${String(error)}`);
		}
	}
	return workspaces;
}

/**
 * 发送 JSON 响应。
 * @param res - Node 响应对象。
 * @param status - HTTP 状态码。
 * @param payload - 响应体。
 */
function send(res, status, payload) {
	const body = JSON.stringify(payload);
	res.writeHead(status, {
		'content-type': 'application/json; charset=utf-8',
		'content-length': Buffer.byteLength(body),
		'cache-control': 'no-store',
	});
	res.end(body);
}

/**
 * 组装本次请求的清理计划。
 * @param ctx - Cordis 上下文。
 * @param body - 请求体。
 * @returns 计划对象。
 */
function planFor(ctx, body) {
	return resolvePlan({
		scope: body?.scope,
		dshHome: dshHomePath(),
		workspaces: listWorkspaces(ctx),
	});
}

/**
 * 处理一次接口调用。
 *
 * @param ctx - Cordis 上下文。
 * @param req - Node 请求对象。
 * @param res - Node 响应对象。
 * @param config - 插件配置（`route`）。
 * @param lock - 单次清理互斥锁。
 */
export async function handleRequest(ctx, req, res, config, lock) {
	try {
		if (req.method !== 'POST') {
			send(res, 405, { ok: false, code: 'method-not-allowed', message: '请使用 POST' });
			return;
		}
		if (!sameOrigin(req)) {
			send(res, 403, { ok: false, code: 'forbidden', message: '拒绝跨站请求' });
			return;
		}
		if (!String(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) {
			send(res, 415, { ok: false, code: 'unsupported-media-type', message: '请求体必须是 application/json' });
			return;
		}
		const parsed = await readJsonBody(req);
		if (!parsed.ok) {
			if (parsed.code === 'payload-too-large') {
				send(res, 413, { ok: false, code: 'payload-too-large', message: `请求体超过 ${MAX_BODY_BYTES} 字节` });
				return;
			}
			if (parsed.code === 'aborted') {
				send(res, 400, { ok: false, code: 'aborted', message: '请求在读完之前被中断' });
				return;
			}
			send(res, 400, { ok: false, code: 'bad-request', message: '请求体不是合法 JSON' });
			return;
		}
		const body = parsed.body;
		if (body === null || typeof body !== 'object') {
			send(res, 400, { ok: false, code: 'bad-request', message: '请求体必须是 JSON 对象' });
			return;
		}

		if (body.action === 'describe') {
			const home = dshHomePath();
			const workspaces = listWorkspaces(ctx);
			send(res, 200, {
				ok: true,
				result: {
					dshHome: home,
					workspaces,
					scopes: [SCOPES.WORKSPACES, SCOPES.DSH_HOME],
					busy: lock.busy,
				},
			});
			return;
		}

		if (body.action === 'scan') {
			const plan = planFor(ctx, body);
			// 浏览器关掉扫描框 / 重新选区域时连接会断。这里换成 AbortSignal 传给
			// 遍历：真正停下来，而不是让 Host 白跑完再丢弃结果。
			const controller = new AbortController();
			const onClose = () => {
				if (!res.writableEnded) controller.abort();
			};
			res.on?.('close', onClose);
			try {
				const result = await scan(plan, { signal: controller.signal });
				if (controller.signal.aborted) return;
				send(res, 200, { ok: true, result });
			} finally {
				res.off?.('close', onClose);
			}
			return;
		}

		if (body.action === 'clean') {
			// 删除是不可逆动作：要求请求体显式确认，而不是只靠前端的按钮。
			if (body.confirm !== true) {
				send(res, 428, { ok: false, code: 'confirm-required', message: '清理需要显式确认（confirm: true）' });
				return;
			}
			if (lock.busy) {
				send(res, 409, { ok: false, code: 'busy', message: '已有一个清理任务在进行中，请稍后重试。' });
				return;
			}
			lock.busy = true;
			try {
				const plan = planFor(ctx, body);
				// 只删用户在确认框里看到的那份清单；清单里每一条都会在 core 里重新过一遍白名单与围栏。
				const result = await clean(plan, { items: body.items });
				ctx.logger?.info?.(
					`file-cleanup: 区域=${result.scope} 根=${result.roots.join(' | ')} ` +
						`删除文件=${result.removedFileCount} 删除目录=${result.removedDirCount} ` +
						`回收空目录=${result.removedEmptyDirCount} 释放=${result.freedBytes}B 失败=${result.failureCount}`,
				);
				send(res, 200, { ok: true, result });
			} finally {
				lock.busy = false;
			}
			return;
		}

		send(res, 400, { ok: false, code: 'unknown-action', message: `未知的 action：${String(body.action)}` });
	} catch (error) {
		if (error instanceof CleanupError) {
			send(res, error.status, { ok: false, code: error.code, message: error.message, details: error.details });
			return;
		}
		ctx.logger?.warn?.(error);
		// 只给一句通用话术：把内部错误原样回给浏览器等于把 Host 的实现细节送出去。
		send(res, 500, { ok: false, code: 'internal', message: '清理失败：服务端内部错误，详情见 Host 日志' });
	}
}

/**
 * 注册清理路由。
 *
 * 路径固定，理由见 {@link ROUTE}。
 *
 * @param ctx - Cordis 上下文（已注入 webServer）。
 * @param config - 插件配置（当前只透传）。
 */
export function apply(ctx, config) {
	const lock = { busy: false };
	const handler = (req, res) => handleRequest(ctx, req, res, config, lock);
	const dispose = ctx.webServer.register({ kind: 'exact', path: ROUTE, handler });
	ctx.effect(() => dispose, 'file-cleanup: route');
	ctx.logger?.info?.(`file-cleanup: 清理接口已挂载 ${ROUTE}`);
}
