# 个性化外观 · personal-appearance

> **免责声明**：本项目**仅供娱乐**，是个人兴趣做的界面皮肤实验，**非官方产品**，与 DeepSeek、OpenAI、Anthropic 均无任何隶属、合作或背书关系。插件里出现的 Codex / Claude Code 图形、字标、配色与文案，版权归各自所有者，此处仅作致敬与学习之用，**不用于任何商业用途**。若权利人认为使用不妥，提个 issue，我会立即调整或移除相关素材。

给 DSH 客户端换层皮。左上角标题栏点一下，整套界面跟着变，不用重启。

现在有三套主题：**默认**（原样）、**Codex**、**Claude Code**。换的不只是颜色 —— 配色、字体、圆角、投影、滚动条、左上角的 logo、新会话首页那句话，一起换。另外还单独给了「圆角风格」、可调的「毛玻璃」和 iOS 手感的开关动效。

纯前端实现，Host 半边是个空壳，没有接口、不写文件、不联网。

## 能换成什么样

| | 默认 | Codex | Claude Code |
| --- | --- | --- | --- |
| 底色 | ui-theme 原样 | `#ffffff` / 深色 `#181818` | `#faf9f5` / 深色 `#141413` |
| 面板 | | `#ffffff` / `#2d2d2b` | `#fffefb` / `#262624` |
| 正文 | | `#1a1c1f` / `#ffffff` | `#141413` / `#faf9f5` |
| 强调 | | 浅色 `#339cff` / 深色 `#0169cc` | `#d97757`（主按钮浅色 `#c4553d`） |
| 圆角 | `4/8/12/16/20/28` | `3/5/7/8/10/12` | `6/8/12/16/20/20` |
| 投影 | 系统默认 | 全部取消，只留 0.5px 描边 | 暖色低透明度柔光 + 描边 |
| 字体 | 系统栈 | SF Pro 系 / SF Mono 系 | Styrene·Söhne 系（退到 Calibri/Candara）/ JetBrains Mono 系 |
| 字距 | 0 | `-0.006em` | `+0.004em` |
| 菜单 | 半透明 + 模糊 | 不透明、无模糊 | 奶油半透明 + 更强模糊 |
| 思考图标 | DeepSeek 鲸尾 | OpenAI 结形标 | Claude Code 像素标 |
| 左上角 | DeepSeek 鱼标 + 字标 | 彩色渐变云状 `>_` 标 + `Codex` | 官方星芒 + 官方 `Claude Code` 字标 |

- **Codex**：扁平、高对比、几乎无色相。取消所有 box-shadow（`--dsw-elevation-*` 只保留描边层），菜单做成不透明面板，滚动条中性灰。
- **Claude Code**：暖色温、编辑气质。中性色阶整体调暖（越深越偏褐），投影带暖色，Markdown 的 `h1/h2/h3` 走 Georgia 衬线（Tiempos 的替身）。

## 安装

插件包已经是可直接加载的 bundle（`package.json` 里有 `dsh.bundle.patch` + `dsh.client`），`lib/` 下就是最终产物，没有构建步骤。

`engines.dsh` 声明支持 `^0.4.0-rc.1`，使用新版 `conversation.hero.headline` 插槽。

```powershell
cd $env:DSH_HOME\profiles\desktop
pnpm add file:<本目录的绝对路径>
```

然后把 `personal-appearance` 加进这个 profile 的 `package.json` 里 `dsh.profile.bundles` 数组，刷新页面。浏览器半边才会进模块表。

装的位置不对、或者没加进 `dsh.profile.bundles`，表现都是「标题栏没多出按钮」——先查这两处。

## 当前功能

### 主题

三档，切换即时生效。不只是换颜色——**配色、字体、圆角、投影、滚动条一起换**。

选择保存在 `localStorage`（`personal-appearance:theme`，值 `default` / `codex` / `claude`）。

### 左上角品牌

选 `Codex` / `claude` 时，侧边栏左上角的 logo 和名字一起换掉；选回 `默认` 恢复 DeepSeek 鱼标和原来的字标。

- **图形**是矢量：**Codex** 的「云状外框 + 终端提示符 `>_`」来自 [Devicons](https://devicons.io/icons/codex/)（MIT），原图本身就是彩色的，左上角那个 logo 直接把同一份 path 和原图的 `<linearGradient>`（`#B1A7FF → #7A9DFF → #3941FF`，`userSpaceOnUse`、y `3 → 21`，24 格坐标系）内联进 `<svg>`——不是截图、不是 PNG，放多大都不糊。**Claude Code** 的星芒来自 [simple-icons](https://cdn.jsdelivr.net/npm/simple-icons@latest/icons/claude.svg)（MIT），仍是单色 `fill: currentColor`。
- **彩色只上了左上角那一个**：空会话主界面的大 logo 和「思考中」前面那个小图标还是同一份 path 的单色版本（`currentColor`，跟文字色走），侧栏是唯一传了 `gradient: true` 的槽。想给主界面的大 logo 也上色，给 `HeroMark` 加个 `gradient: true` 就行；「思考中」那个小图标是拿 path 当 CSS 遮罩画的单色，要上色得另配一套渐变背景。
- **字标不是排版出来的，而是官方矢量路径**：`Claude Code` 直接取官方文档站导航栏的 lockup（`mintcdn.com/claude-code/…/logo/light.svg`，原始 `viewBox 0 0 254 28`，内容是「星芒 + Claude Code Docs」）。左侧星芒单独进 mark 槽（留着会和 mark 重复），尾部 `Docs` 裁掉，只保留 `Claude Code` 十个字母的原始路径，`viewBox` 收到 `28.4 2.6 158.2 22`。官方文件里 `a` / `d` / `e` 带 `fill-rule="evenodd"`，**必须原样保留**，否则字腔会被填实——这一点和 Codex 那条路径正好相反。
- 字标高度取 21px（按默认那套 DeepSeek 字标量出来的字身高度），宽度按 `viewBox` 比例算，换字标不会被拉变形。
- **Codex 没有官方字标矢量**：`openai.com` 和 `chatgpt.com` 对本机一律 403，官方仓库 `openai/codex` 里只有 CLI 截图 PNG（用 jsDelivr 的文件树确认过，全仓没有 logo/字标 SVG）。所以 Codex 的名字仍是文字，只是把 600 字重 + `.04em` 字距换成 500 字重 + `-0.01em`——大字号下发糊的主因就是这两项。将来有官方字标文件，填进 `BRAND_SPEC.codex.wordmark` 即可，组件已经支持。

### 思考中的鲸尾

选 `Codex` / `claude` 时，会话里那行「深度求索中，用时 xx 秒」前面的鲸尾也换成对应主题的 logo（Codex 的 OpenAI 结形标、Claude Code 像素标），颜色跟着那行的深潜色走，不额外配一套色板。

- Codex 那边用的是 OpenAI 结形标（`openai-icon.svg` 的原矢量，`viewBox 0 0 600 600`，图形本身基本铺满画布），**只用在思考提示这一个小槽**——左上角品牌和空会话主界面仍然是 Codex 的云状 `>_` 图形。它配在 `BRAND_SPEC.codex.runningMark` 里，遮罩按 95% 给（约 13.3px），比方形默认的 88% 大一点、比原来云状图形醒目，但绕尾根摆 ±4° 时离 14px 容器边缘还剩约 0.25px，不会切角也不会压到旁边文字；`runningMark` 已是完整画布，所以不会套那段给云状图形准备的 1.32 放大（套上去会顶出画布被切）。
- Claude 那边用的是 Devicons 的 `claude-code` 图标（<https://devicons.io/icons/claude-code/>，MIT），不是左上角那个 Anthropic 星芒——星芒仍然用在品牌标和空会话主界面，只有思考提示这一个小槽换成了像素标。原图 `viewBox 0 0 600 600`、路径带 `fill-rule="evenodd"`（两个方洞是挖出来的，丢了会被填实），图形本身只占 y `125–500`，这里按字身裁成 `0 125 600 375` 再进图标槽。这张图是横的，方形图形按 88% 铺，它横向铺满整个 14px 槽（100%，成品 14×8.75px）——不然宽度只有别家八成，看着明显偏小；横向再大就会削掉左右那个尖角了。
- 原图标是 ui-chat 的 `RunningWhaleTail`：一张 28×28、60 帧 × 50ms 的 **APNG 遮罩**，尾巴摆动的动画烧在位图帧里，没有单独的 CSS 动画可以复用，所以「图形和动效只换图形」没法字面做到。
- 这里把原 APNG 的 60 帧逐帧和第一帧做「绕尾根旋转」的配准，量出鲸尾整体每帧的摆角；换 logo 时照同样的 **60 帧 / 3 秒 / 20fps** 出关键帧，并用 `step-end` 让每帧停满 50ms 再跳，和位图逐帧切换一致，不会多出原动画没有的平滑过渡。开头 8 帧、结尾 8 帧的静止也原样保留。鲸尾本身的弯曲是图形特有的形变，刚性的 logo 搬不过去，这是唯一无法一比一保留的部分。
- 接管条件和官方那段 CSS 完全一致：`@supports (mask-mode:alpha)` + `@media (prefers-reduced-motion:no-preference) and (forced-colors:none)`。三条里任一不满足（浏览器不支持 mask、系统开了「减少动态效果」、强制色模式），官方本来就退回静态鲸尾 SVG，这里也一并不接管，回退表现和默认主题一样，不会出现两套图标打架。
- 默认主题下这段 CSS 直接是空串，原鲸尾、原动效一个字节都不碰。
- 定位用 `[class*="runningWhale…"]` 属性匹配，不吃构建产物的哈希类名。

### 空会话主界面

新建会话时居中的大 logo、名字和那一句话一起换：

- **logo**：`conversation.hero.brand.mark` 是 `single` 槽（owner 传 `size: 34` 和保留几何的 `className`），注册自己的 `Mark` 组件就顶替了 DeepSeek 鱼标；悬停摆动动画因为复用了 owner 的 class，仍然保留。Claude Code 用品牌星芒；**Codex 用线稿版**（见下一条）。
- **Codex 的线稿 logo**：官方只发布了填充版云朵（彩色渐变 / 单色填充），新会话界面用的是同一轮廓的线稿版。这里把官方填充路径拆成两段重画：第一段云朵轮廓 `fill:none` 描边、补 `z` 闭合；`>_` 从填充图形里量出中心线（`_` 是 y=14.545 的横线，`>` 是 `7.909,9.545 → 9.2,12 → 7.909,14.545` 的折线），统一 1.7 线宽、圆头圆角。颜色跟 `currentColor`，深色下自动变白线。
- **名字**：有官方字标矢量的主题（Claude Code）把同一批 path 做成遮罩铺上去（`background-color: currentColor` + `mask-image`，浅色深色都自动跟）；**没有矢量字标的 Codex 在主界面不摆名字**，只留 logo 和欢迎语。
- **一句话**：Codex 照官方新会话界面用「Let’s build」；Claude Code 用官方 slogan（文档概述首句、产品页首屏三句之一）。**每次启动客户端随机取一条，之后固定不变**（点新会话、切主题再切回来都是同一条），下次启动才重新抽。
- **字号分两档**：Codex 的欢迎语跟 DSH 默认标题同一档，`26px / 500 / 主文字色`（由 `heroLineStyle` 单独配）；Claude 的 slogan 仍是 `15px / 400 / 次级色`；没配 `heroLineStyle` 的主题保持原来的 `26px / 600` 标题档。

### 新会话界面（Codex）

新会话那一屏整体按 **DSH 默认** 走：标题块在工作区行和输入卡上方，整组竖直居中；工作区行、输入卡、工具条（+ / 模型 / 推理等级 / 计划 / 发送）都在默认位置，卡片宽度和内边距也还是 DSH 自己那套。

只在这套默认布局上换三样东西：

- 居中的 logo 换成 Codex 线稿图形（`conversation.hero.brand.mark` 插槽，见上节）；
- 标题换成「Let’s build」，字号字重跟 DSH 默认标题一致（26px / 500）；
- 输入框里的占位文字换成官方那句灰色英文（见下节）。

早先复刻官方截图的竖向布局已经整段撤掉：标题固定在上半部、输入卡贴底、卡片下方再造一条工作区 / 权限 / 上下文底栏、智能体预设搬到标题正下方，这些连同 `syncHeroLayout()` 的测量逻辑一起删了。


新版 DSH（0.4.0-rc.1 起）提供了 `conversation.hero.headline` hoc 插槽，默认标题会作为 `children` 传进来。插件只在非默认主题注册自己的层（`order:-1`，位于账号问候层外侧），不渲染 `children`，直接渲染主题字标和文案；默认主题不注册这一层，保留 DSH 原生标题。这样不会再出现新旧两套 slogan 叠在一起。

- 名字字标在同一个层里用矢量遮罩渲染（`mask-image` + `currentColor`），高度取 `1.16em`，宽度按 `viewBox` 宽高比推。
- 非默认主题用一条样式隐藏「预览版」徽标；标题文案本身不再通过 `::before` / `::after` 注入。
- **文案什么时候抽**：插件加载（= 启动客户端）时按当前主题抽一条并固定，之后不做任何轮询或轮换。

候选文案（`BRAND_SPEC[theme].heroLines`）：

| 主题 | 文案 | 出处 |
| --- | --- | --- |
| Codex | `Let’s build` | 官方新会话界面 |
| Claude Code | `An agentic coding tool that reads your codebase` | 官方文档概述首句 |
| Claude Code | `Hand Claude a bug fix, test, or multi-day migration` | 官方产品页首屏 |
| Claude Code | `Steer and review from your terminal, IDE, Slack, or web` | 官方产品页首屏 |

### 输入对话框（Codex）

新会话的输入卡不再复刻官方截图：宽度、白底、描边、圆角、内边距和工具条顺序都回到 DSH 默认，只保留两处：

- **占位文字**：官方截图里那句 `Ask Codex Anything ...`，浅色 `#9a9a9a`、深色 `#8f8f8f`。只在新会话空状态生效；位置和字号跟着卡片默认值（`--dsh-content-font-size`，未设置时 14px），不另外挪位置。
- **发送键颜色**：纯黑圆钮，深色下反白，悬停只在黑 / 灰之间变深变浅、不走主题蓝。这条挂在 `THEME_CSS.codex` 上，**codex 主题下所有会话**都生效，尺寸和位置仍是 DSH 默认（34px、`translateY(-2px)`）。

其余全部恢复默认：「+」的圆形底、模型 / 推理等级 / 计划模式按钮、工作区与权限控件的位置、底栏，都不再有 codex 专用覆盖。

### 输入对话框（Claude Code）

只在 **Claude 主题** 下生效。其中卡片、占位文字、螃蟹只出现在新会话空状态；发送键是同一个输入卡组件在两种状态间复用，所以**所有会话**都换，其他主题完全不受影响。

参照 Claude Code 官方对话框的截图逐项量的（原图 942×127）：

| | 官方截图 | 插件里 |
| --- | --- | --- |
| 卡片 | 白底、1px `#e5e5e5` 描边、无投影 | 描边走 `--dsw-alias-border-l2`（暖灰，深浅色自动跟），投影去掉 |
| 圆角 | 在 869×60 的卡片上量到约 12px | `--dsw-radius-panel - 4px`（默认 16px，跟着「圆角风格」档位走） |
| 占位文字 | `Describe a task or ask a question`，`#9a9a9a`，无衬线 | 同一句英文，16px 无衬线，深色下换成 `#8f8b82` |
| 螃蟹 | 48×32（12×8 像素格、每格 4px），身体 `#CC7C5E`、眼睛 `#141413`，右缘距卡片右缘 12px，脚底压在描边上 | 同一组像素格转成矢量，按 DSH 卡片缩成每格 3px（36×24），`::before` 绝对定位在卡片上沿，点击穿透 |
| 发送键 | 卡片右侧一枚 16×14 的细灰 ↵，没有底色、没有外框 | 原按钮的填充底色和箭头图标藏掉，换成从截图抠的 ↵ 透明度遮罩，显示 14×12（截图那张卡更宽，按比例收了一点），用 `background-color` 上色：空输入 `#979795`，可发送时 `#141413` |

- **螃蟹不是手绘的**：把截图里那块精灵逐格读出 96 个像素（每格 4px），身体和眼睛各一段 `<path>`，按原色写死。放大缩小都是矢量方块，边缘不糊，也不会有位图缩放的灰边。
- **为什么不直接用 Devicons 的 claude-code 图标**：「深度求索中」那个槽用的是它，但那张是 8×5 的另一种螃蟹，和官方对话框里这只 12×8 的像素画不是同一张，形状对不上。这里按截图提取，和参考图逐像素一致。
- **占位文字怎么换**：`[data-composer-placeholder]` 是真实文本节点，没有插槽；把原文本 `font-size:0` 藏掉，再用 `::before` 写英文。这样切换主题、输入后清空、IME 组合都不会出问题，也不会动 locale 资源。
- **新会话卡片为什么更矮**：`.GRgSLq_hero .GRgSLq_input{min-height:52px}` 是给两行中文占位留的高度，换成单行英文后不需要；这里压回 34px，再把 `gap` 12→8、`padding-top` 8→6，整卡比默认矮二十来像素（约 114→92），卡片位置不变。
- **和 logo、标语拉开距离**：留白只加在「logo + 标语」这一块自己的下边（`[class*="headline"]{margin-bottom:72px}`），下面的工作区 / 模式选择、输入卡整堆一起往下走，它们之间的相对位置保持 DSH 默认，不让某个元素单独跑偏；只在新会话 `[data-phase="hero"]` 下生效，不影响已有对话。
- **螃蟹的位置**：卡片本身 `position:relative`，`bottom:calc(100% + 1px)` 让它站在 1px 描边的上边沿（`bottom:100%` 是相对 padding box，不补这 1px 会压到描边里）。
- **↵ 怎么来的**：截图里 x 874–889 / y 86–99 这 16×14 格，按灰度反算覆盖率（实心 `#979795`、白底）做出 alpha 遮罩，存成 PNG data URI。用遮罩而不是带色图片，颜色才能跟着「可发送 / 不可发送」切换；按钮保留原 `disabled`、`onClick` 和焦点行为，只是外观换掉。
- **悬停是淡灰圆底**：输入卡里那颗按钮原来自带 `.GRgSLq_primary:hover:not(:disabled){background:var(--dsw-alias-button-info-hover)}`，在 Claude 主题里就是一块陶土橙。这里改写成中性灰：浅色下 `rgba(20,20,19,.07)`、深色下 `rgba(250,249,245,.12)`，`:hover` 和 `:active` 都覆盖；底色还是那颗按钮自己的 34px 圆形，所以移上去是一圈很淡的灰底，既有反馈也不会和卡片底糊成一片。
- **怎么区分状态**：发送键和运行中的那个按钮都叫 `primary`，而且都包在 Tooltip 里，没有稳定的 class 或 data 属性；`aria-label` 又是本地化文案。这里按图标形状认状态——运行中主按钮的 svg 里是 `<rect>`，可发送时是 `<path>`。两个状态画同一枚 ↵，只有颜色不同：`<path>` 且没禁用（真能发出去）是深色 `#141413`，空输入和思考中都是灰的 `#979795`；深色主题下对应 `#faf9f5` / `#8f8b82`。
- **思考中的状态**：发完消息进入运行期，主按钮会自己从箭头切成方块，但外观仍是这枚 ↵，只是变灰——不会再出现原来的橙色圆底白方块。按钮的点击行为（运行中点击=停止）保持原样，只是图标和颜色换了。
- **发送键为什么不限 hero**：官方截图只是新会话那一张，但这枚 ↵ 是输入卡自己的发送动作，两种状态下都是同一个按钮，所以按 `[data-composer-card]` 定位、全会话生效，不做状态切换。
- **没动的部分**：模型选择、权限、计划、附件保持 ui-conversation 原样。发送键只换外观，位置仍在工具条右下（官方那张卡没有工具条，所以 ↵ 是卡片右侧居中）。官方的做法是整张卡只剩一个 ↵，那样模型切换、权限、发送都没了入口，这里没做。



### 圆角风格

三档，在主题之上再做一次覆盖。

- `默认`：跟随主题（不注入覆盖）。
- `小圆角`：整体收紧一档（`2/4/6/8/10/12px`），窗口内容区圆角 `8px`。
- `macOS`：桌面端比例（`4/6/10/12/14/14px`），窗口内容区圆角 `12px`。

选择保存在 `localStorage`（`personal-appearance:radius`，值 `default` / `small` / `macos`），旧键 `personal-appearance:small-radius` 会读取一次并迁移。

> 这里改的是**页面内部**的圆角（按钮、卡片、输入框、弹窗、菜单，以及侧边栏与主区交界处的窗口内容 R 角）。窗口自身的四个外角由系统窗口管理器绘制：Windows 11 会自动给约 8px 圆角，Windows 10 是直角，CSS 无法改变——要做到 macOS 那种整窗圆角，需要主进程把 `BrowserWindow` 设为透明窗口并由页面自绘边框，这超出客户端插件的能力范围。

### 毛玻璃

菜单里「毛玻璃」一行是总开关，下面两条滑块实时调参：**模糊** 0–40px、**不透明度** 20–90%，再下面一行是「光晕」——只有这两个字加一个小拨杆，没有说明文字。开着的时候面板、侧栏、输入框、菜单这些表面变成半透明，后面透出自己铺的一层柔焦背景；菜单和浮层还会额外吃到 `backdrop-filter`，滚动内容从下面过的时候是真模糊，不是半透。光晕关掉就只剩纯色玻璃底。

设置保存在 `localStorage`（`personal-appearance:glass`，形如 `{"on":true,"blur":18,"opacity":55,"glow":true}`）。默认关着——装上插件不等于主动改界面；老版本存下来的设置里没有 `glow` 字段，按「开」处理，观感不变。

设置页（`[data-shortcut-modal='settings']`）和各类弹窗（删除会话确认、会话改名、插件确认等 `[role='dialog']` / `[role='alertdialog']`）是例外：面板保持不透明底色，两条滑块碰不到它们，只受开关控制；开着的时候只在弹窗外层容器上加固定参数的背景虚化（`blur(6px) saturate(115%)`），也就是四周一圈很轻的毛玻璃。对话气泡的颜色也不改——`--dsw-specific-bubble` 保持主题原色，否则气泡会被玻璃白底盖掉颜色。

输入框下方那排 tok/s、用量和上下文进度（`[data-composer-dock]`）也不跟玻璃走：玻璃开启时给它铺一块主题原本的页面底色（`--pa-solid-base`，按主题/深浅色取值），看起来就是毛玻璃关闭时的样子。

光晕（`#pa-glass-bg` 里的三个光斑）只在毛玻璃开启时存在：它是玻璃的背景层，关掉毛玻璃整层就摘掉，关掉「光晕」那一行的拨杆则只停画光斑、保留玻璃底色。为了让它在不透明度拉高时也看得见，玻璃模式下侧栏和主区自己的底色（`sidebarCol` / `centerCol` / 侧栏 root）都清掉，只留最外层 `frame` 那一层表面——这样整窗只有一层半透明底，光晕不会在侧栏和主区的交界处被叠死一截。不透明度上限也压在 90%。

玻璃下的**选中会话**不再用主题那枚实色灰（Codex 浅色 `#e9e9e9`、悬停 `#f0f0f0`）：选中行换成主题强调色的一层薄玻璃（浅色约 12%、深色约 20%），背后的光晕能透上来，和整块玻璃连成一片。**待选中（悬停）**的那一行则换成一层很淡的半透明白灰（浅色约 `32%`、深色约 `9%`），只把行轻轻提亮，不再压一条实色灰带；菜单打开时那一行也走同一套。会话搜索结果的两种状态跟会话行一致。

Windows 右上角的**最小化 / 最大化 / 关闭**不是页面按钮，而是 Electron 的原生 Window Controls Overlay。桌面 preload 会拿一个隐藏探针采样 `--dsw-specific-sidebar-fill`，把颜色经 IPC 交给主进程的 `titleBarOverlay`；原生层只吃实色，玻璃下就会在右上角留一截实心补丁。玻璃开启时插件只把那个探针改成全透明，三个按钮直接落在玻璃上，侧栏自己的 `sidebar-fill` 不动；同时在 `body` 上写一个无副作用的标记，催 preload 重新采样，开关毛玻璃时按钮底色即时跟着切。

> 玻璃的底色跟所选主题走（Codex 纯白/深灰，Claude 奶油/暖黑），换主题不会出现「冷白糊在暖底上」。实现上改的是 ui-theme 的**表面令牌**（`--dsw-alias-bg-base/layer-*`、`--dsw-specific-sidebar-fill` 等），不是按类名去覆盖某个组件，所以 DSH 升版重构建后不会整片失效。

### 动效

iOS 风格的弹簧手感，只动这几个地方：

- **打开次级菜单**：面板以入口按钮的中轴为 `transform-origin`（按按钮实际位置算），从 `scale(.94)` + 上移 5px 弹到原位，340ms 一条 `linear()` 弹簧曲线（约 3% 过冲）。旧版是 120ms、`translateY(-2px)` 的线性淡入。
- **关闭次级菜单**：朝同一个触发点收回（`scale(.96)` + 上移 4px、淡出），180ms `cubic-bezier(.4,0,1,1)` 的 ease-in——是被收走，不是再弹一下。`animationend` 之后摘节点，另有一条兜底定时器，动画被系统关掉也不会把节点留在 shadow root 里。
- **切换分段控件**：选中背景不再画在按钮自身上，而是独立的白色滑块 `.pa-seg-thumb`；点击时按选中项的 `offsetLeft / offsetWidth` 重新落位，`transform`/`width` 走 360ms 弹簧，文字颜色用 180ms 线性过渡淡变。
- 弹簧那两处都先声明 `cubic-bezier` 兜底、再声明 `linear()` 弹簧（不认 `linear()` 的浏览器会在解析阶段整条丢掉后一条，保留兜底），并带 `prefers-reduced-motion: reduce` 降级：系统开了「减少动态效果」就只保留即时切换、关闭时直接摘节点。
- 两种情况关菜单不播退场、直接摘：打开弹簧（340ms）还没跑完就关（`pa-out` 会从全不透明重新开始、闪一下），以及窗口缩放/失焦和插件卸载（位置已经失效，没必要再演一遍）。退场途中再点开入口，会把正在淡出的面板直接收掉、重新弹一个。
- 滑块位置用布局值 `offset*` 而不是 `getBoundingClientRect()`：菜单打开时面板正带着 `scale()` 动画，后者量到的是缩放后的尺寸，滑块会落偏。

### 加号菜单尺寸

对话框左下角加号弹出的指令菜单（ui-input-trigger 的 `MenuView`）。宽度、行高、字号都保持上游原样，只收高度、让列表内部滚动：

- 高度封顶 `360px`（同时不超过 `60vh`），比上游的 400px 矮一截；`MenuView` 给的内联 `max-height` 在空对话页没能把高度压下来，菜单会长到把上面顶出可见区，所以这里用 `!important` 直接收住；
- `.viewport` 本来就是 `overflow-y: auto`，封顶之后超出的命令行就在菜单里滚动，右下的渐隐提示照常生效；
- 悬停高亮不再触发 `MenuView` 的 `scrollIntoView`（否则指针停在只露半截的末项上会连滚几次、列表来回抽）：用一份鼠标/键盘时间戳只放行键盘移动那一次滚动；

用 `[data-trigger-menu]` 和 `role` 定位，不吃构建产物的哈希类名。

## 结构

| 文件 | 作用 |
| --- | --- |
| `cordis.patch.yml` | bundle 补丁：插入一行 Host 插件 |
| `lib/index.js` | Host 半边（空壳，外观全部在浏览器半边完成） |
| `lib/client.js` | 浏览器半边：标题栏入口、次级菜单、主题/圆角/毛玻璃样式 |
| `locale/*.json` | 插件列表里的标题与描述 |
| `icon.svg` | 插件图标 |

## 实现要点

- 标题栏菜单条是桌面 preload 用 `div[data-windows-menu]` + open shadow root 注入的。插件把按钮 append 进同一个 `[role=menubar]`，并用 `MutationObserver` 保证始终排在 `button[data-file-cleanup]` 右边。
- 次级菜单直接挂在同一个 shadow root 里（不经过 `shell.overlay`），位置由入口按钮的 `getBoundingClientRect()` 计算。这样菜单和按钮同层，点击不会被 overlay 的 pointer-events 规则吞掉；点空白、按 Esc、窗口失焦或缩放都会关闭。
- 主题和圆角合并成**一张** `style[data-plugin-css="personal-appearance/appearance.css"]`，主题在前、圆角覆盖在后拼接。这样「圆角风格」永远是最后一个声明，不依赖选择器优先级，也不必担心 `!important` 打架。
- 换肤靠改**色阶**而不是逐个覆盖别名：ui-theme 里上百个 `--dsw-alias-*` 全部引用 `--dsw-static-*`，改色阶就等于整体换肤。字体改 `--dsh-font-family-*-default`（用户自定义字体仍然排在前面），形状改 `--dsw-radius-*`。
- 两组特殊令牌要写到 `html:root body *`：`--dsw-elevation-*` 和 `--dsw-elevation-stroke` 在 ui-theme 里是逐元素声明的（`body, body *`），只覆盖 `body` 影响不到子元素。
- 投影用**全透明**（`0 0 0 0 transparent`）而不是 `none`：有些组件会把两层阴影拼进同一条 `box-shadow`，`none` 会让整条声明失效。
- 左上角品牌走**插槽注册**（不是 CSS 藏节点）：`sidebar.brand.mark` / `sidebar.brand.name` 都是 `single` 槽，注册自己的占位组件、并把 `priority` 设为负值（实测 single 槽**越小越优先**，官方那条是 0），官方组件就会被顶替成 `active:false`。早先用 `::after` + `display:none` 的写法藏不住文字节点，会渲染成「deepseek Claude」并排，已废弃。
- 空会话的「名字 + 一句话」走 **`conversation.hero.headline` hoc 插槽**：非默认主题注册一个不渲染 `children` 的层，直接铺主题字标（`mask-image` + `currentColor`）和文案；不再用伪元素追加，因此不会叠出默认 slogan。
- 毛玻璃直接照 Aqua 的 compat 做法：表面令牌（`--dsw-alias-bg-*`、`--dsw-specific-*`、`--dsw-alias-markdown-*` 这一整张清单）换成半透明。滑块语义与效果一比一：**不透明度**滑块的值就是表面 alpha（侧栏 fill 也用同一个 alpha），**模糊**滑块的值就是 `backdrop-filter` 和背景光斑的 blur 值，不再乘系数。`backdrop-filter` 只加在菜单/浮层/气泡/composer 和「展开状态」的右侧栏 pane 上（`[data-sidebar-right-open] [data-dockkit-pane]`）；页头不加，加了会在主栏左上形成一块虚化边界，看起来像阴影、把光晕截断。玻璃模式下还会清掉两列自己的底色和标题栏拖拽带的底色，让整窗只剩 `frame` 一层半透明，光晕才能连续。**故意不对 `[class*='panel']`/`[class*='card']` 全局加模糊**：右侧栏收起后容器还在 DOM 里，本身透明的元素一加 `backdrop-filter` 就会显示成一块虚化，看起来像侧栏没开却盖了层玻璃；也不碰 `[role='dialog']`，会把它的 fixed 定位搞乱。背景层是一条 `z-index:-1` 的固定层。开关只切 `html[data-pa-glass]` 属性，滑块只改两条自定义属性——都不重建样式表，换主题时才重新生成一次。
- 所有按钮、样式、监听器都通过 `ctx.effect` 注册并在插件卸载时清理。

## 已知边界

- 只改页面内部的样式和插槽，**不改变窗口几何**：窗口外圆角、标题栏高度由客户端/系统决定。Windows 标题栏按钮的底色是通过 preload 采样 `--dsw-specific-sidebar-fill` 间接跟随主题的，插件只改采样值，不直接操作原生窗口。
- 依赖 ui-theme 的令牌词表（`--dsw-static-*` / `--dsw-alias-*` / `--dsw-radius-*` / `--dsw-elevation-*`）。DSH 大版本若重命名这批令牌，配色会整片失效；结构定位用的是 `[class*="…"]`，类名哈希变了不影响。
- 左上角品牌依赖 `sidebar.brand.*` 插槽，空会话标题与字标依赖 `conversation.hero.headline` / `conversation.hero.brand.mark` 插槽。当前版本通过 `engines.dsh` 声明支持 `^0.4.0-rc.1`，更低版本不会再加载。
- 输入卡圆角在 codex 主题下统一成 `--dsw-radius-panel + 10px`，跟着「圆角风格」档位一起变；如果以后想让某个会话单独用别的圆角，需要在这条全局规则后面单独覆盖。
- 「思考中」图标依赖 ui-chat 里 `runningWhaleAnimated` / `runningWhaleStill` 这两个类名的结构（`[class*="…"]` 匹配），以及它用 APNG 遮罩画动画的实现方式。上游若改成别的图标或动画方案，这一处会静默退回原鲸尾。

## 参考素材

- Anthropic 品牌与排版：`#d97757` / `#faf9f5` / `#141413` / `#e8e6dc`，Styrene + Tiempos — [mundizzle/claude-theme](https://github.com/mundizzle/claude-theme)、[Anthropic 设计系统拆解](https://github.com/Khalidabdi1/design-ai/blob/main/design-md/anthropic/DESIGN.md)
- anthropic.com/claude 的 DOM 实测值：底色 `#faf9f5`、正文 `#141413`、棕色强调 `#cc785c`、圆角阶梯 `4/6/8/12/16/19px`、字体 `anthropicSans`（Söhne 系）+ Tiempos 衬线 — [ASI Design Gallery](https://asi.co.jp/gallery/sites/?slug=anthropic-claude)
- Codex 主题格式与内置深色主题实测值（`#181818` / `#2d2d2b` / `#ffffff` / `#339cff`，字体 SF Pro Text + SF Mono）— [Codex 主题机制](https://codex.danielvaughan.com/2026/03/30/codex-app-theming-customisation/)、[codex-themes](https://github.com/shaw-baobao/codex-themes)、[awesome-codex-themes](https://github.com/mcpso/awesome-codex-themes)
- DSH 自身的令牌词表与分层规则：`dsh-client-ui-theme` 的 `design-platform.css` / `gradient-shadow-text.css`（`--dsw-shadow-lv*`、`--dsw-elevation-*`、`--dsw-menu-backdrop-filter`）。
- Claude Code 的 slogan 原文：[Claude Code 文档概述](https://code.claude.com/docs/en/overview) 首句、[Claude Code 产品页](https://claude.com/product/claude-code) 首屏两句。
- 品牌图形与字标：Codex 的云状图形取自 [Devicons](https://devicons.io/icons/codex/)（MIT，云状外框 + `>_` 提示符，原图带 `#B1A7FF → #7A9DFF → #3941FF` 渐变，左上角按原样保留渐变，其余位置用单色）；「思考中」小图标用的是 OpenAI 结形标（`openai-icon.svg` 的原始 path，`viewBox 0 0 600 600`，品牌 mark 归 OpenAI 所有，此处仅作主题致敬）；Claude Code 星芒取自 [simple-icons](https://cdn.jsdelivr.net/npm/simple-icons@latest/icons/claude.svg)（MIT）；Claude Code 字标取自官方文档站导航栏的 lockup（https://mintcdn.com/claude-code/c5r9_6tjPMzFdDDT/logo/light.svg ，裁掉尾部 `Docs`）。图形都直接内联官方 path 数据，不再手绘。注意 OpenAI 结形标只出现在思考提示那一个小槽，不用于左上角品牌和空会话主界面——那两处是 Codex 自己的云状 `>_` 图形。

## 授权与声明

代码以 **MIT** 发布，随便用、随便改。

**声明**：本项目**仅供娱乐**，非官方、非商业，纯属个人兴趣。Codex / Claude Code 的名称、图形、字标、配色与文案，版权归 OpenAI、Anthropic 各自所有，此处仅作学习与主题致敬之用；本项目与上述两家公司**无任何隶属、合作或背书关系**，也不代表官方立场。插件只通过公开的 CSS 变量与 UI 插槽改样式，不修改、不反编译、不重分发任何官方二进制或源码。若权利人认为其中某处使用不妥，请提 issue（或邮件），我会在第一时间调整或移除。
