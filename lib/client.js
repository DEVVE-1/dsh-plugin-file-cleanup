window.__ModuleLoader__.load({
	id: "file-cleanup",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

		const React = require("react");
		const { jsx, jsxs, Fragment } = require("react/jsx-runtime");
		const primitives = require("@deepseek-ai/dsh-client-ui-primitives");

		/** Host 半边注册的清理接口。 */
		const ENDPOINT = "/file-cleanup";
		/** 字典命名空间。 */
		const NS = "file-cleanup";
		/** Windows 桌面标题栏菜单条的 DOM 契约（Desktop preload 写入）。 */
		const MENUBAR_SELECTOR = "[data-windows-menu]";
		/** 找不到菜单条时的兜底落点（普通 Web 文档）。 */
		const FALLBACK_ANCHOR = { left: 48, top: 6, height: 28, desktop: false };

		const CSS = [
			// ── 标题栏按钮 ────────────────────────────────────────────────────
			".file-cleanup-caption{position:fixed;z-index:1200;display:flex;align-items:center;pointer-events:auto;-webkit-app-region:no-drag;font-family:inherit}",
			".file-cleanup-caption-button{height:28px;padding:0 10px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary,#cfd3d6);font:inherit;font-size:14px;line-height:22px;white-space:nowrap;cursor:default}",
			".file-cleanup-caption-button:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(255,255,255,.08));color:var(--dsw-alias-label-primary,#f9fafb)}",
			".file-cleanup-caption-button:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#679efe);outline-offset:-2px}",
			// ── 对话框 ────────────────────────────────────────────────────────
			// Modal 自带的卡片是 width:min(380px,100%) + overflow:hidden，内容一宽就被裁。
			// 双写类名是为了压过基础规则（同权重但更晚），把卡片撑到合适宽度。
			".file-cleanup-dialog.file-cleanup-dialog{width:min(560px,100%);max-height:min(100%,calc(100dvh - 48px))}",
			".file-cleanup-content{flex:1 1 auto;min-height:0;overflow-y:auto}",
			".file-cleanup-dialog.file-cleanup-dialog>div:last-child{flex:none}",
			".file-cleanup-body{display:flex;flex-direction:column;gap:12px;width:100%;min-width:0;box-sizing:border-box}",
			".file-cleanup-option{display:flex;flex-direction:column;gap:4px;width:100%;min-width:0;box-sizing:border-box;padding:10px 12px;border:.5px solid var(--dsw-alias-border-l3,rgba(255,255,255,.14));border-radius:10px;background:transparent;color:var(--dsw-alias-label-primary,#f9fafb);font:inherit;text-align:left;cursor:pointer}",
			".file-cleanup-option:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(255,255,255,.08))}",
			".file-cleanup-option:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#679efe);outline-offset:-2px}",
			".file-cleanup-option[aria-disabled=true]{opacity:.5;cursor:default;pointer-events:none}",
			".file-cleanup-option-title{display:flex;align-items:center;gap:8px;min-width:0;font-size:14px;font-weight:500;line-height:22px}",
			".file-cleanup-option-desc{min-width:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary,#adb2b8);overflow-wrap:anywhere}",
			".file-cleanup-paths{margin:0;padding:6px 8px;list-style:none;width:100%;min-width:0;box-sizing:border-box;max-height:96px;overflow:auto;border-radius:8px;background:var(--dsw-alias-fill-tsp-secondary,rgba(255,255,255,.04));font-family:var(--ds-font-family-code,monospace);font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary,#adb2b8)}",
			".file-cleanup-paths li{white-space:nowrap;text-overflow:ellipsis;overflow:hidden}",
			".file-cleanup-risks{margin:0;padding-left:18px;font-size:12px;line-height:19px;color:var(--dsw-alias-label-secondary,#cfd3d6);overflow-wrap:anywhere}",
			".file-cleanup-stat{font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary,#f9fafb)}",
			// 清单框：每行 18px，可视区正好 5.5 行（5 * 18 + 9 = 99px 内容 + 上下 8px 内边距 = 115px），
			// 露出的那半行就是「下面还有、可以滑」的提示。
			".file-cleanup-list{margin:0;padding:8px 10px;list-style:none;width:100%;min-width:0;box-sizing:border-box;max-height:115px;overflow:auto;border-radius:8px;background:var(--dsw-alias-fill-tsp-secondary,rgba(255,255,255,.04));font-family:var(--ds-font-family-code,monospace);font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,#cfd3d6)}",
			".file-cleanup-list li{white-space:nowrap;text-overflow:ellipsis;overflow:hidden}",
			".file-cleanup-note{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary,#adb2b8)}",
			// 风险提示的标题：黄色，跟下面的风险正文区分开。
			".file-cleanup-risk-title{font-size:13px;line-height:20px;color:var(--dsw-alias-state-warn-primary,#e2b93b)}",
			".file-cleanup-warn{font-size:12px;line-height:18px;color:var(--dsw-alias-state-warn-primary,#e2b93b)}",
			".file-cleanup-error{font-size:12px;line-height:18px;color:var(--dsw-alias-state-error-primary,#e5484d)}",
			".file-cleanup-status{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,#cfd3d6)}",
			".file-cleanup-danger:not(:disabled){color:var(--dsw-alias-state-error-primary,#e5484d)}",
			// 空扫描结果时的「完成」：绿色，跟「开始清理」区分开。
			".file-cleanup-success:not(:disabled){color:var(--dsw-alias-state-success-primary,#3fb950);border-color:var(--dsw-alias-state-success-primary,#3fb950)}",
		].join("");

		const zh = {
			"caption.label": "文件清理",
			"caption.title": "清理执行任务时留下的临时文件与垃圾",
			"scope.title": "文件清理 · 选择区域",
			"scope.desc": "先选清理哪里。选完会先扫一遍，再弹一次确认才会真正删除。",
			"scope.workspaces": "所有工作区",
			"scope.workspaces.desc": "递归清理所有已登记工作区里的临时文件、系统噪声文件与可再生缓存目录。",
			"scope.workspaces.empty": "当前没有已登记的工作区。",
			"scope.dshHome": "DSH_HOME",
			"scope.dshHome.desc": "清理 DSH_HOME 下的派生缓存（cache）、Computer Use 临时截图与白名单垃圾文件；会话、存储、profile、其它附件一律不碰。",
			"scope.cancel": "取消",
			"scanning.title": "正在扫描",
			"scanning.desc": "正在统计可清理的垃圾文件，不会删除任何东西。",
			"confirm.title": "确认清理",
			"confirm.area": "本次清理区域",
			"confirm.risk": "风险提示",
			"confirm.risk.1": "删除不可恢复，也不会进回收站。",
			"confirm.risk.2": "只删白名单内的内容：临时文件（*.tmp、*~、*.part、*.crdownload 等）、系统噪声（Thumbs.db、.DS_Store、desktop.ini 等）、可再生缓存目录（__pycache__、.pytest_cache、.cache 等）、会话记录里能确认属于 Computer Use 截图的附件，以及本次删除后变空的目录。",
			"confirm.risk.3": "源码、文档、配置、构建产物、其它附件、会话日志、工作区记账都不在删除范围内。",
			"confirm.risk.4": "所有删除都严格限定在选中范围内；符号链接与目录联接一律跳过，不会顺着链接跑到范围外。",
			"confirm.summary": "将删除 {files} 个文件、{dirs} 个目录，预计释放约 {size}。",
			"confirm.empty": "扫描完成：没有发现需要清理的垃圾文件。",
			"confirm.truncated": "清单过长：本次只会删除清单中的 {count} 项，剩余项需要再清理一次。",
			"confirm.action": "开始清理",
			"confirm.done": "完成",
			"cleaning.title": "正在清理",
			"cleaning.desc": "正在删除白名单内的垃圾文件，请勿关闭页面。",
			"done.title": "清理完成",
			"done.summary": "删除 {files} 个文件、{dirs} 个目录，回收 {empty} 个空目录，释放约 {size}。",
			"done.failures": "{count} 项未能删除（可能是文件被占用）。",
			"done.scanFailures": "{count} 个目录未能读取，已跳过。",
			"done.copy": "复制清单",
			"done.copied": "已复制",
			"close": "关闭",
			"cancel": "取消",
			"error.title": "清理失败",
			"error.endpoint": "清理服务不可用（Host 半边未加载，或当前不是 Web 运行方式）。",
			"category.temp": "临时文件",
			"category.noise": "系统噪声",
			"category.cache": "可再生缓存",
			"category.cuaScreenshot": "Computer Use 临时截图",
		};

		const en = {
			"caption.label": "File cleanup",
			"caption.title": "Clean up the temporary files and junk left behind by tasks",
			"scope.title": "File cleanup · Choose an area",
			"scope.desc": "Pick where to clean. The host scans first and asks for one more confirmation before anything is deleted.",
			"scope.workspaces": "All workspaces",
			"scope.workspaces.desc": "Recursively clean temporary files, system noise and regenerable caches in every registered workspace.",
			"scope.workspaces.empty": "No workspace is registered yet.",
			"scope.dshHome": "DSH_HOME",
			"scope.dshHome.desc": "Clean the derived `cache`, temporary Computer Use screenshots and whitelisted junk under DSH_HOME; sessions, storages, profiles and other attachments are never touched.",
			"scope.cancel": "Cancel",
			"scanning.title": "Scanning",
			"scanning.desc": "Counting the junk that can be removed. Nothing is deleted yet.",
			"confirm.title": "Confirm cleanup",
			"confirm.area": "Area for this run",
			"confirm.risk": "Risks",
			"confirm.risk.1": "Deletion is permanent and does not go to the recycle bin.",
			"confirm.risk.2": "Only whitelisted content is removed: temporary files (*.tmp, *~, *.part, *.crdownload …), system noise (Thumbs.db, .DS_Store, desktop.ini …), regenerable cache directories (__pycache__, .pytest_cache, .cache …), attachments provably created by Computer Use screenshots, plus directories this run emptied.",
			"confirm.risk.3": "Source code, documents, configuration, build output, other attachments, session logs and workspace accounting are out of scope.",
			"confirm.risk.4": "Every deletion stays inside the selected roots; symbolic links and junctions are skipped, so nothing outside can be reached through a link.",
			"confirm.summary": "About to delete {files} files and {dirs} directories, freeing roughly {size}.",
			"confirm.empty": "Scan finished: no junk worth removing was found.",
			"confirm.truncated": "The list is long: only the {count} entries listed here will be deleted; run cleanup again for the rest.",
			"confirm.action": "Start cleanup",
			"confirm.done": "Done",
			"cleaning.title": "Cleaning",
			"cleaning.desc": "Deleting whitelisted junk. Do not close the page.",
			"done.title": "Cleanup finished",
			"done.summary": "Removed {files} files and {dirs} directories, reclaimed {empty} empty directories, freed about {size}.",
			"done.failures": "{count} entries could not be removed (possibly locked).",
			"done.scanFailures": "{count} directories could not be read and were skipped.",
			"done.copy": "Copy list",
			"done.copied": "Copied",
			"close": "Close",
			"cancel": "Cancel",
			"error.title": "Cleanup failed",
			"error.endpoint": "The cleanup service is unavailable (host half not loaded, or not running in Web mode).",
			"category.temp": "Temporary",
			"category.noise": "System noise",
			"category.cache": "Regenerable cache",
			"category.cuaScreenshot": "Temporary Computer Use screenshots",
		};

		/** 注入一次样式，返回移除函数。 */
		function installStyles() {
			const tagId = "file-cleanup/style.css";
			const selector = 'style[data-plugin-css="' + tagId + '"]';
			if (typeof document === "undefined" || document.querySelector(selector) !== null) return () => {};
			const tag = document.createElement("style");
			tag.dataset.plugin = "file-cleanup";
			tag.dataset.pluginCss = tagId;
			tag.textContent = CSS;
			document.head.appendChild(tag);
			return () => tag.remove();
		}

		/** 字节数的可读写法。 */
		function formatBytes(bytes) {
			const value = typeof bytes === "number" && Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
			if (value < 1024) return `${value} B`;
			const units = ["KB", "MB", "GB", "TB"];
			let size = value / 1024;
			let index = 0;
			while (size >= 1024 && index < units.length - 1) {
				size /= 1024;
				index += 1;
			}
			return `${size >= 100 ? Math.round(size) : size.toFixed(1)} ${units[index]}`;
		}

		/** 调用 Host 的清理接口。`signal` 用于取消扫描，接口本身不落任何状态。 */
		async function callEndpoint(payload, signal) {
			let response;
			try {
				response = await fetch(ENDPOINT, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify(payload),
					signal,
				});
			} catch (reason) {
				throw new Error("无法连接清理服务：" + (reason instanceof Error ? reason.message : String(reason)));
			}
			let body = null;
			try {
				body = await response.json();
			} catch {
				body = null;
			}
			if (body === null || typeof body !== "object") {
				if (response.status === 404 || response.status === 405) throw new Error("ENDPOINT_MISSING");
				throw new Error(`清理请求失败（HTTP ${response.status}）`);
			}
			if (body.ok !== true) {
				const error = new Error(String(body.message ?? `清理请求失败（HTTP ${response.status}）`));
				error.code = body.code;
				throw error;
			}
			return body.result;
		}

		/**
		 * 把「文件清理」按钮接到左上角菜单条里「编辑」的右边。
		 *
		 * Windows 桌面的顶栏菜单条是 Desktop preload 注入的 `div[data-windows-menu]`
		 * （shadow DOM，mode 为 open），里面是「应用 / 编辑」两个按钮。直接往它的
		 * `[role=menubar]` 里追加一个按钮，就能得到与「编辑」完全一致的排版、悬停
		 * 效果与 no-drag 命中区域，不必自己量像素。
		 *
		 * 找不到菜单条（普通 Web 文档，或上游改了结构）时退回到固定落点的按钮，
		 * 保证入口不会消失。
		 *
		 * @param options - `label` / `title`（随语言变化）、`onPress`。
		 * @returns `{ mode, anchor }`：`desktop` 表示按钮已经挂进菜单条。
		 */
		function useCaptionButton({ label, title, onPress }) {
			const [state, setState] = React.useState({ mode: "pending", anchor: null });
			const pressRef = React.useRef(onPress);
			const labelRef = React.useRef(label);
			const titleRef = React.useRef(title);
			const buttonRef = React.useRef(null);
			pressRef.current = onPress;
			labelRef.current = label;
			titleRef.current = title;

			React.useEffect(() => {
				let bar = null;
				let timer;
				let waitObserver;
				/**
				 * 菜单条本身没有接入左右键导航。这里只在焦点落在本按钮时补一段：
				 * 左右键在菜单条内循环移动焦点，Enter / Space 由原生 button 负责。
				 */
				const onKeyDown = (event) => {
					if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
					if (event.target !== buttonRef.current || bar === null) return;
					const items = Array.from(bar.querySelectorAll("button:not([disabled])"));
					if (items.length === 0) return;
					const index = items.indexOf(event.target);
					if (index === -1) return;
					const next =
						event.key === "ArrowRight"
							? (index + 1) % items.length
							: (index - 1 + items.length) % items.length;
					event.preventDefault();
					items[next].focus();
				};
				const attach = () => {
					const host = document.querySelector(MENUBAR_SELECTOR);
					const shadow = host === null || host === void 0 ? null : host.shadowRoot;
					if (shadow === null || shadow === void 0) return false;
					const nextBar = shadow.querySelector('[role="menubar"]');
					if (nextBar === null) return false;
					if (nextBar !== bar) {
						bar?.removeEventListener("keydown", onKeyDown);
						bar = nextBar;
						if (buttonRef.current === null) {
							const button = document.createElement("button");
							button.type = "button";
							button.setAttribute("role", "menuitem");
							// 菜单条里的按钮原先全是 tabIndex=-1，键盘完全够不到这个入口。
							// 给 0 让它进 Tab 序列；菜单条整体的 roving tabindex 由左右键补。
							button.tabIndex = 0;
							button.dataset.fileCleanup = "";
							button.addEventListener("click", () => pressRef.current());
							buttonRef.current = button;
						}
						bar.append(buttonRef.current);
						bar.addEventListener("keydown", onKeyDown);
					}
					const button = buttonRef.current;
					if (button !== null) {
						button.textContent = labelRef.current;
						button.title = titleRef.current;
					}
					setState((previous) => (previous.mode === "desktop" ? previous : { mode: "desktop", anchor: null }));
					return true;
				};
				if (!attach()) {
					waitObserver = new MutationObserver(() => {
						if (attach()) {
							waitObserver.disconnect();
							waitObserver = void 0;
						}
					});
					waitObserver.observe(document.body, { childList: true, subtree: true });
					timer = setTimeout(() => {
						if (!attach()) {
							// 兜底按钮已经能进功能，菜单条此时还没出现基本就是纯 Web 文档。
							// 观察器留着只会让每次 DOM 变动都白跑一遍 querySelector，
							// 所以这里连同定时器一起收掉。
							waitObserver?.disconnect();
							waitObserver = void 0;
							setState((previous) => (previous.mode === "fallback" ? previous : { mode: "fallback", anchor: FALLBACK_ANCHOR }));
						}
					}, 1200);
				}
				return () => {
					if (timer !== void 0) clearTimeout(timer);
					waitObserver?.disconnect();
					bar?.removeEventListener("keydown", onKeyDown);
					buttonRef.current?.remove();
					buttonRef.current = null;
					bar = null;
				};
			}, []);

			React.useEffect(() => {
				const button = buttonRef.current;
				if (button === null) return;
				button.textContent = label;
				button.title = title;
			}, [label, title, state.mode]);

			return state;
		}

		/**
		 * 一个可选的区域卡片。
		 *
		 * 用 `div[role=button]` 而不是 `<button>`：卡片里要放路径列表（`<ul>`），
		 * 而 `<button>` 的内容模型只允许短语内容，嵌套列表是非法 HTML，浏览器
		 * 的排版会变得不可预期。
		 */
		function OptionCard({ icon, title, description, disabled, onSelect, children }) {
			const activate = () => {
				if (disabled !== true) onSelect();
			};
			return jsxs("div", {
				className: "file-cleanup-option",
				role: "button",
				tabIndex: disabled === true ? -1 : 0,
				"aria-disabled": disabled === true ? "true" : undefined,
				onClick: activate,
				onKeyDown: (event) => {
					if (event.key !== "Enter" && event.key !== " ") return;
					event.preventDefault();
					activate();
				},
				children: [
					jsxs("span", {
						className: "file-cleanup-option-title",
						children: [icon, jsx("span", { children: title })],
					}),
					jsx("span", { className: "file-cleanup-option-desc", children: description }),
					children,
				],
			});
		}

		/** 区域选择框。 */
		function ScopeDialog({ info, onChoose, onClose, t }) {
			const workspaces = Array.isArray(info?.workspaces) ? info.workspaces : [];
			return jsx(primitives.Modal, {
				open: true,
				onClose,
				closeLabel: t("scope.cancel"),
				title: t("scope.title"),
				description: t("scope.desc"),
				className: "file-cleanup-dialog",
				contentClassName: "file-cleanup-content",
				footer: jsx(primitives.Button, { variant: "outline", onClick: onClose, children: t("scope.cancel") }),
				children: jsxs("div", {
					className: "file-cleanup-body",
					children: [
						jsxs(OptionCard, {
							icon: jsx(primitives.IconFolderOpenOutlineRegular, { size: 16 }),
							title: t("scope.workspaces"),
							description: t("scope.workspaces.desc"),
							onSelect: () => onChoose("workspaces"),
							children:
								workspaces.length === 0
									? jsx("span", { className: "file-cleanup-option-desc", children: t("scope.workspaces.empty") })
									: jsx("ul", {
											className: "file-cleanup-paths",
											children: workspaces.map((workspace, index) =>
												jsx(
													"li",
													{
														title: workspace.path,
														children:
															(workspace.title.length > 0 ? workspace.title + " — " : "") + workspace.path,
													},
													`${workspace.id || ""}:${workspace.path || ""}:${index}`,
												),
											),
										}),
						}),
						jsxs(OptionCard, {
							icon: jsx(primitives.IconDatabaseOutlineRegular, { size: 16 }),
							title: t("scope.dshHome"),
							description: t("scope.dshHome.desc"),
							onSelect: () => onChoose("dsh-home"),
							children:
								typeof info?.dshHome === "string" && info.dshHome.length > 0
									? jsx("ul", {
											className: "file-cleanup-paths",
											children: jsx("li", { title: info.dshHome, children: info.dshHome }),
										})
									: null,
						}),
					],
				}),
			});
		}

		/** 进度框（扫描 / 清理共用）。清理中的那一次不给「取消」，避免让人误以为删除会停下。 */
		function ProgressDialog({ title, description, status, cancellable = true, onClose, t }) {
			return jsxs(primitives.Modal, {
				open: true,
				onClose: cancellable ? onClose : () => {},
				closeLabel: t("cancel"),
				title,
				description,
				className: "file-cleanup-dialog",
				contentClassName: "file-cleanup-content",
				// 注意：当前客户端的 Modal 用 `footer !== undefined` 判断是否渲染页脚，
				// 传 null 会得到一个空的 footer 区块。不可取消时干脆不传这个字段。
				footer: cancellable
					? jsx(primitives.Button, { variant: "outline", onClick: onClose, children: t("cancel") })
					: undefined,
				children: jsx("div", {
					className: "file-cleanup-body",
					children: jsx("div", { className: "file-cleanup-status", role: "status", children: status }),
				}),
			});
		}

		/**
		 * 清理前的确认框：区域 + 风险 + 本次要删的清单。
		 *
		 * 清单一次性全铺进那个固定高度、可滚动的框里，不做展开 / 收起——多出来的条目
		 * 滑动就看得到。扫完发现没有垃圾时不再给「开始清理」，只留一个绿色的「完成」。
		 */
		function ConfirmDialog({ preview, onConfirm, onClose, t }) {
			const items = Array.isArray(preview?.items) ? preview.items : [];
			const categories = preview?.categories ?? {};
			const lines = ["temp", "noise", "cache", "cuaScreenshot"]
				.map((key) => ({ key, bucket: categories[key] }))
				.filter((entry) => (entry.bucket?.count ?? 0) > 0)
				.map((entry) => `${t(`category.${entry.key}`)} ${entry.bucket.count} 项 / ${formatBytes(entry.bucket.bytes)}`);
			const roots = Array.isArray(preview?.roots) ? preview.roots : [];
			const warnings = Array.isArray(preview?.warnings) ? preview.warnings : [];
			/** 扫描结果为空：没有东西可删。 */
			const empty = (preview?.totals?.files ?? 0) + (preview?.totals?.dirs ?? 0) === 0;
			return jsxs(primitives.Modal, {
				open: true,
				onClose,
				closeLabel: empty ? t("confirm.done") : t("cancel"),
				title: t("confirm.title"),
				className: "file-cleanup-dialog",
				contentClassName: "file-cleanup-content",
				description: empty
					? t("confirm.empty")
					: t("confirm.summary", {
							files: preview?.totals?.files ?? 0,
							dirs: preview?.totals?.dirs ?? 0,
							size: formatBytes(preview?.totals?.bytes ?? 0),
						}),
				// 没东西可删就不给「开始清理」，只留一个绿色的「完成」把界面关掉。
				footer: empty
					? jsx(primitives.Button, {
							variant: "outline",
							className: "file-cleanup-success",
							onClick: onClose,
							children: t("confirm.done"),
						})
					: jsxs(Fragment, {
							children: [
								jsx(primitives.Button, { variant: "outline", onClick: onClose, children: t("cancel") }),
								jsx(primitives.Button, {
									variant: "outline",
									className: "file-cleanup-danger",
									onClick: onConfirm,
									children: t("confirm.action"),
								}),
							],
						}),
				children: jsxs("div", {
					className: "file-cleanup-body",
					children: [
						jsxs("div", {
							children: [
								jsx("div", { className: "file-cleanup-stat", children: t("confirm.area") }),
								jsx("ul", {
									className: "file-cleanup-paths",
									children: roots.map((root) => jsx("li", { title: root, children: root }, root)),
								}),
							],
						}),
						empty
							? null
							: jsxs("div", {
									children: [
										jsx("div", { className: "file-cleanup-risk-title", children: t("confirm.risk") }),
										jsxs("ul", {
											className: "file-cleanup-risks",
											children: [
												jsx("li", { children: t("confirm.risk.1") }),
												jsx("li", { children: t("confirm.risk.2") }),
												jsx("li", { children: t("confirm.risk.3") }),
												jsx("li", { children: t("confirm.risk.4") }),
											],
										}),
									],
								}),
						empty || lines.length === 0
							? null
							: jsx("div", { className: "file-cleanup-note", children: lines.join(" · ") }),
						empty || items.length === 0
							? null
							: jsxs("div", {
									children: [
										jsx("ul", {
											className: "file-cleanup-list",
											children: items.map((item) =>
												jsx("li", {
													title: item.path,
													children: `${item.kind === "dir" ? "[目录] " : ""}${formatBytes(item.bytes)}  ${item.path}`,
												}, item.path),
											),
										}),
										preview?.itemsTruncated === true
											? jsx("div", {
													className: "file-cleanup-note",
													children: t("confirm.truncated", { count: items.length }),
												})
											: null,
									],
								}),
						warnings.length > 0
							? jsx("ul", {
									className: "file-cleanup-risks",
									children: warnings.slice(0, 6).map((warning, index) => jsx("li", { children: warning }, `${index}`)),
								})
							: null,
					],
				}),
			});
		}

		/** 结果框。 */
		function ResultDialog({ result, onClose, t }) {
			const [copied, setCopied] = React.useState(false);
			const failures = Array.isArray(result?.failures) ? result.failures : [];
			const copy = () => {
				const text = [
					"# file-cleanup 清理清单",
					`区域: ${(result?.roots ?? []).join(" | ")}`,
					`删除文件 (${result?.removedFileCount ?? 0}):`,
					...(result?.removedFiles ?? []),
					`删除目录 (${result?.removedDirCount ?? 0}):`,
					...(result?.removedDirs ?? []),
					`回收空目录 (${result?.removedEmptyDirCount ?? 0}):`,
					...(result?.removedEmptyDirs ?? []),
					`未删除 (${result?.failureCount ?? 0}):`,
					...failures.map((failure) => `${failure.path} — ${failure.message}`),
				].join("\n");
				try {
					navigator.clipboard?.writeText?.(text);
					setCopied(true);
					setTimeout(() => setCopied(false), 2000);
				} catch {
					/* 剪贴板不可用时静默 */
				}
			};
			return jsxs(primitives.Modal, {
				open: true,
				onClose,
				closeLabel: t("close"),
				title: t("done.title"),
				className: "file-cleanup-dialog",
				contentClassName: "file-cleanup-content",
				description: t("done.summary", {
					files: result?.removedFileCount ?? 0,
					dirs: result?.removedDirCount ?? 0,
					empty: result?.removedEmptyDirCount ?? 0,
					size: formatBytes(result?.freedBytes ?? 0),
				}),
				footer: jsxs(Fragment, {
					children: [
						jsx(primitives.Button, { variant: "outline", onClick: copy, children: copied ? t("done.copied") : t("done.copy") }),
						jsx(primitives.Button, { variant: "outline", onClick: onClose, children: t("close") }),
					],
				}),
				children: jsxs("div", {
					className: "file-cleanup-body",
					children: [
						(result?.failureCount ?? 0) > 0
							? jsx("div", { className: "file-cleanup-warn", children: t("done.failures", { count: result.failureCount }) })
							: null,
						(result?.scanFailureCount ?? 0) > 0
							? jsx("div", { className: "file-cleanup-warn", children: t("done.scanFailures", { count: result.scanFailureCount }) })
							: null,
						jsx("ul", {
							className: "file-cleanup-list",
							children: [
								...(result?.removedFiles ?? []).slice(0, 60),
								...(result?.removedDirs ?? []).map((path) => `[目录] ${path}`),
								...(result?.removedEmptyDirs ?? []).map((path) => `[空目录] ${path}`),
								...failures.slice(0, 20).map((failure) => `[失败] ${failure.path} — ${failure.message}`),
							].map((line, index) => jsx("li", { title: line, children: line }, `${index}`)),
						}),
					],
				}),
			});
		}

		/** 出错框。 */
		function ErrorDialog({ message, onClose, t }) {
			return jsx(primitives.Modal, {
				open: true,
				onClose,
				closeLabel: t("close"),
				title: t("error.title"),
				className: "file-cleanup-dialog",
				contentClassName: "file-cleanup-content",
				description: message,
				footer: jsx(primitives.Button, { variant: "outline", onClick: onClose, children: t("close") }),
				children: jsx("div", { className: "file-cleanup-body", children: jsx("div", { className: "file-cleanup-error", role: "alert", children: message }) }),
			});
		}

		/** `shell.overlay` 的唯一入口：标题栏按钮 + 整套对话框。 */
		function FileCleanupEntry({ t }) {
			const [stage, setStage] = React.useState("closed");
			const [info, setInfo] = React.useState(null);
			const [preview, setPreview] = React.useState(null);
			const [result, setResult] = React.useState(null);
			const [error, setError] = React.useState(null);
			const runRef = React.useRef(0);
			const abortRef = React.useRef(null);

			const invalidate = () => {
				runRef.current += 1;
				abortRef.current?.abort();
				abortRef.current = null;
				return runRef.current;
			};
			/** 发请求并挂上可取消的 controller；结束只清理自己那一个。 */
			const request = (payload) => {
				const controller = new AbortController();
				abortRef.current = controller;
				return callEndpoint(payload, controller.signal).finally(() => {
					if (abortRef.current === controller) abortRef.current = null;
				});
			};
			// 清理是 Host 上的不可逆动作，跑起来之后界面不能自己先散场：
			// 那样结果会被丢掉，用户既不知道删了什么，也看不到失败。
			const busy = stage === "cleaning";
			const close = () => {
				if (busy) return;
				invalidate();
				setStage("closed");
				setPreview(null);
				setResult(null);
				setError(null);
			};
			const fail = (reason) => {
				const message =
					reason instanceof Error && reason.message === "ENDPOINT_MISSING"
						? t("error.endpoint")
						: reason instanceof Error
							? reason.message
							: String(reason);
				setError(message);
				setStage("error");
			};

			const open = () => {
				// 扫描 / 确认 / 结果阶段再点标题栏按钮，不把当前流程重置回选区域。
				if (busy || stage !== "closed") return;
				invalidate();
				setPreview(null);
				setResult(null);
				setError(null);
				setStage("scope");
				callEndpoint({ action: "describe" })
					.then((described) => setInfo(described))
					.catch(() => setInfo(null));
			};

			const caption = useCaptionButton({ label: t("caption.label"), title: t("caption.title"), onPress: open });

			const choose = (scope) => {
				const token = invalidate();
				setStage("scanning");
				request({ action: "scan", scope })
					.then((scanned) => {
						if (runRef.current !== token) return;
						setPreview(scanned);
						setStage("confirm");
					})
					.catch((reason) => {
						if (runRef.current !== token) return;
						fail(reason);
					});
			};

			const confirm = () => {
				const token = invalidate();
				setStage("cleaning");
				// 把用户刚看到的那份清单原样回传：Host 只删这些，不会再自己重扫一遍。
				const items = (Array.isArray(preview?.items) ? preview.items : []).map((item) => ({ path: item.path }));
				request({ action: "clean", scope: preview?.scope, confirm: true, items })
					.then((cleaned) => {
						if (runRef.current !== token) return;
						setResult(cleaned);
						setStage("done");
					})
					.catch((reason) => {
						if (runRef.current !== token) return;
						fail(reason);
					});
			};

			const dialogs = [];
			if (stage === "scope") {
				dialogs.push(jsx(ScopeDialog, { info, onChoose: choose, onClose: close, t }, "scope"));
			} else if (stage === "scanning") {
				dialogs.push(
					jsx(
						ProgressDialog,
						{ title: t("scanning.title"), description: t("scanning.desc"), status: t("scanning.desc"), onClose: close, t },
						"scanning",
					),
				);
			} else if (stage === "confirm") {
				dialogs.push(jsx(ConfirmDialog, { preview, onConfirm: confirm, onClose: close, t }, "confirm"));
			} else if (stage === "cleaning") {
				dialogs.push(
					jsx(
						ProgressDialog,
						{
							title: t("cleaning.title"),
							description: t("cleaning.desc"),
							status: t("cleaning.desc"),
							cancellable: false,
							onClose: close,
							t,
						},
						"cleaning",
					),
				);
			} else if (stage === "done") {
				dialogs.push(jsx(ResultDialog, { result, onClose: close, t }, "done"));
			} else if (stage === "error") {
				dialogs.push(jsx(ErrorDialog, { message: error ?? "", onClose: close, t }, "error"));
			}

			return jsxs(Fragment, {
				children: [
					caption.mode !== "fallback" || caption.anchor === null
						? null
						: jsx("div", {
								className: "file-cleanup-caption",
								style: {
									left: `${caption.anchor.left}px`,
									top: `${caption.anchor.top}px`,
									height: `${caption.anchor.height}px`,
								},
								children: jsx("button", {
									type: "button",
									className: "file-cleanup-caption-button",
									title: t("caption.title"),
									onClick: open,
									children: t("caption.label"),
								}),
							}, "caption"),
					...dialogs,
				],
			});
		}

		const inject = ["slots", "locale"];

		function apply(ctx) {
			ctx.effect(() => installStyles(), "file-cleanup: styles");
			ctx.effect(() => ctx.locale.register(NS, { zh, en }), "file-cleanup: dictionaries");
			ctx.slots.inject("shell.overlay", () =>
				ctx.slots.register(
					{
						name: "shell.overlay",
						id: "file-cleanup.overlay",
						order: 420,
						locale: NS,
					},
					FileCleanupEntry,
				),
			);
		}

		exports.apply = apply;
		exports.inject = inject;
		exports.name = "file-cleanup";
		return module.exports;
	},
});
