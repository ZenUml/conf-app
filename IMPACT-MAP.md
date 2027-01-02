# IMPACT MAP

产品能力 × 交互面的代码地图。用于产品设计、变更影响判断、实现定位和测试覆盖分析。每个格子是一对明确的 `(feature, interface)`。

本轮基线：`47e2c375`，审阅日期：2026-10-27。盘点第一方入口、组件、关键依赖、Forge 模块、变体生成路径、后端产品能力、外部 MCP 和运维页面；当前登记 **82 个 Feature、51 个 Interface**（编号到 F84，F29、F46 已退役，见 [F29](#f29)、[F46](#f46)）。F78 是 2026-12-07 在基线 `7c8b15f9d` 上补登的，审阅方式见其契约；F79 同日在基线 `d8ea199e7` 上登记；F80 于 2026-12-08 在基线 `6b1e0e0d1` 上登记；F81 于 2026-12-09 在基线 `7ee2ed0e2` 上登记。

这里的“接入”指该版本代码中存在可追踪的入口/调用链。它不证明某个生产租户已启用开关，也不替代实际 UI 或端到端验证。第三方 DrawIO/Studio 的内部菜单不逐项展开；记录其第一方宿主、模式、读写和边界。

## 与术语表的关系

`GLOSSARY.md` 定义共享概念及具体交互面的含义与区别，并引用其稳定 ID；本文维护 Feature/Interface ID 的登记、Interface 短码、矩阵关系、适用条件、源码证据和测试覆盖定位。术语表可以解释全部交互面，但不复制能力矩阵、短码或证据清单；本文不把候选源码基线的接线写成生产已启用或验证通过。

- **Macro（宏）**是跨类型操作的统称；**Diagram（图表）**只指图形内容。OpenAPI/AsyncAPI 是 API 规范，Markdown 是文本文档；宏实例、内容文档与引用关系分别描述。通用操作写“编辑宏”或“编辑宏内容”，具体操作再写“编辑图表源码”“编辑 API 规范”或“更换引用”。现有 ID、代码符号和产品 UI 名称中的 diagram 保留，不据此把所有宏归类为图表。
- **Feature（产品能力）**是行轴，**Interface（交互面）**是列轴；图种、产品变体、身份和状态是适用条件。
- **Interface 不限于 Web UI**：也可表示命令行、API／MCP 或其他人机、系统间交互边界。是否单列及拆到什么粒度，以能否帮助判断 E2E 覆盖和选择范围为依据，不机械地逐条枚举 endpoint。若独立入口在行为契约、身份／权限、失败方式或测试路径上需要区别验证，就单列；同一流程中的内部路由或实现细节先记为依赖，不自动增加列。产品能力图仍不限于测试用途，测试选择是其投影。新增非 UI 场景时必须明确对应测试通道，浏览器验证不能替代该入口的契约验证。
- **Impact scenario（影响场景）**是一对明确的 `(feature, interface)`；**Impact scope（影响范围）**是这些明确场景的集合。单对按 AND 匹配，多对按 OR 匹配；维度标签不能代替配对记录，也不生成笛卡尔积。
- **Surface** 是埋点与 UI 组织的分类，不是 Interface ID。两者不要求一一对应，不能按字符串替换或父子界面关系自动推导；具体事件按其分类契约记录。例如 `page-banner` 是 Interface ID，而 `page_banner` 是 Surface 值；它们名称接近不构成通用转换规则。
- `paywall` 指非阻断的用量提示与付费引导；`fullscreen-access-recovery` 是独立的访问恢复能力。准确的已登记示例为 `(editing, editor)` 与 `(paywall, page-banner)`，不从示例补出未登记关系。
- 两个轴各自保留命名空间；如 `feature:document-export` 与 `interface:document-export` 是不同身份。短码只帮助阅读，不代替稳定 ID。

## 阅读方式

- 同一张矩阵按界面家族分成六个视图。行始终是 Feature，列始终是 Interface；每个视图省略全空行。
- `●`：该交互面直接提供实现；`↗`：入口/交接，实际操作转到另一个交互面；`G`：有明确开关、身份、类型、状态或生成路径条件；`A`：该交互面的自动流程；`B`：独立构建/静态运维入口，产品导航或部署授权另述。
- `·`：本轮在该交互面未找到直接实现关系。它不等于产品承诺“永不支持”，也不表示“缺测试”。保留/关闭/未挂载的代码单列，不填成当前能力。
- 非空格子表示至少一个适用图种/变体的实现；具体支持范围、排除条件和证据见该行链接的 Feature 契约。
- UI 的物理位置和来源都重要：原生宏配置与独立全屏编辑器可能都铺满屏幕，但回写权限不同；源码面板、AI 侧栏和嵌套编辑器拥有各自接口 ID。
- `external-agent` 是机器交互面，`document-export` 是交付输出面；运维三列单独显示。产品变体、图种、用户身份和临时状态是适用条件，不增加矩阵轴。

### 查看器标题栏改动的 E2E 选择

查看器标题栏（`src/components/Viewer/GenericViewer.vue` 的 `.viewer-edge-top` 一行、`src/utils/viewerHeaderLayout.ts`、`OverflowMenu.vue`、`menuKeyboard.ts`、`useMenuPopover.ts`）是 `inline-viewer`、`embedded-viewer` 以及经 GenericViewer 外壳的 AsyncAPI 内联查看器共用的入口行。改动它的 PR 选择下列全部对；点击标题栏 Edit、Fullscreen 或 More 的 spec 都带其中对应的 `@scenario` 标签，因此会被选中：

| 标题栏控件 | 必选的对 | 带该标签的 spec（2026-12-11） |
|---|---|---|
| Edit | `editing × inline-viewer` | `fullscreen/{sequence,graph,openapi}-edit`、`fullscreen/draft-only-binding-fork`、`fullscreen/writeback-gate-non-submittable`、`fullscreen/csat-banner`、`insert/edit-graph`、`render/sequence`、`asyncapi/macro-create-edit` |
| Embed 的 Edit（转到选择器） | `embedding × embedded-viewer` | `render/embed-edit-document-list` |
| Fullscreen | `fullscreen-navigation × inline-viewer` | `fullscreen/viewer-actions`、`feedback/feedback-report`、`render/openapi` |
| More → Export PNG | `export-image × inline-viewer` | `fullscreen/viewer-actions` |
| More → Version history | `macro-version-history × inline-viewer`、`macro-version-history × fullscreen-viewer` | `fullscreen/viewer-actions` |
| More → Download debug info | `diagnostic-download × inline-viewer` | `viewer-preview-overflow-menu` |
| 标题栏缩放 | `viewport-controls × inline-viewer` | 见 F23 |

原因（#1600）：PR #1601 只选了 `inline-viewer` 上的 fullscreen-navigation、export-image、viewport-controls。经 Edit 进入编辑器或选择器的 spec 当时只带目的地的对（如 `diagram-discovery × embed-picker`），所以没有被选中；嵌入宏的 Edit 在合并后的 main 上才失败。新增点击标题栏控件的 spec 时，同样加上表中对应的对。

**More 弹层定位（#1614）**：内联与嵌入宏共用同一规则，弹层按 viewer frame 与 iframe 可视区的交集定位，不改变标题栏或 More 的控件归属。嵌入回归使用 `embedding × embedded-viewer`（包含 `render/embed-edit-document-list`）；内联及共用入口按上表选择。手测矩阵按图种分别检查嵌入和非嵌入的 99、112、197、316、686 px iframe，包括横向滚动后再打开 More 的 fit-content 嵌入。追加 146 px 高的 Mermaid 内联和嵌入：能放下原宽菜单时保持主分支布局；只有宽度不足才按单词换行，仍超高则在菜单内滚动。打开 More 时查看器的 Feedback 侧边标签暂时隐藏，关闭即恢复（F59）。

## Interface 目录

两个轴允许使用相同 slug：`document-export`、`diagram-locations`、`request-full`、`space-license-admin`。身份由 `feature:`／`interface:` 命名空间决定，不能丢弃前缀后混用；全局唯一要求适用于 Interface 短码。

短码只用于让矩阵可读；稳定标签使用下面的 `interface:<id>`。三词 Interface ID 优先取三段首字母；发生冲突时使用能区分的额外字母；所有短码全局唯一。嵌套界面保留显式关系，选择父界面不会自动扩大成所有子界面。

| 短码 | Interface ID | 交互面与边界 | 入口证据 |
| --- | --- | --- | --- |
| IV | `inline-viewer` — 页面内查看器 | Confluence 已发布页面中的宏；各格式有独立查看器。 | [src/forgeIndex.ts:1075](src/forgeIndex.ts#L1075) |
| PE | `page-editor` — Confluence 页面编辑器 | 宿主的宏插入、粘贴 autoConvert 与 Live Docs 编辑流程；与宏内预览分开。 | [manifest.yml:216](manifest.yml#L216) |
| PEP | `page-editor-preview` — 页面编辑态预览 | Confluence 页面正在编辑，但尚未打开宏配置；不等于 Workspace。 | [src/utils/stalenessHint/core.ts:15](src/utils/stalenessHint/core.ts#L15) |
| ED | `editor` — 原生宏编辑器 | Confluence insert/configuring 宏配置；可保存并回写宏配置。 | [src/model/globals/forgeGlobal.ts:227](src/model/globals/forgeGlobal.ts#L227) |
| FV | `fullscreen-viewer` — 全屏查看器 | macroMode=fullscreen；通用查看器与 AsyncAPI 的能力不同。 | [src/forgeIndex.ts:1630](src/forgeIndex.ts#L1630) |
| FE | `fullscreen-editor` — 独立全屏编辑器 | macroMode=editor；从查看器、byline 或列表进入；不拥有原生配置的全部回写能力。 | [src/forgeIndex.ts:1271](src/forgeIndex.ts#L1271) |
| GE | `graph-editor` — DrawIO 编辑器 | ED/FE 内的嵌套 iframe；Diagram/Board 是其工作模式。 | [src/components/DrawIoExtension/ForgeGraphEditor.vue:167](src/components/DrawIoExtension/ForgeGraphEditor.vue#L167) |
| OE | `openapi-editor` — OpenAPI / Swagger 编辑器 | 保留独立入口和 Swagger 编辑区，复用 Vue 工作区、工具栏和 AI 侧栏。 | [src/components/OpenApi/SwaggerForgeEditorShell.vue:2](src/components/OpenApi/SwaggerForgeEditorShell.vue#L2) |
| AE | `asyncapi-editor` — AsyncAPI Studio | 独立嵌套 Studio，宿主负责加载、保存和刷新缓冲。 | [src/components/Editor/AsyncApiEditor/AsyncApiStudioEditor.tsx:49](src/components/Editor/AsyncApiEditor/AsyncApiStudioEditor.tsx#L49) |
| ADV | `api-document-viewer` — API 文档查看模态框 | My API Documents 的 View，按 AsyncAPI/OpenAPI 分发；AsyncAPI 可 in-place Edit，OpenAPI 的 viewer 模式隐藏通用工具栏。 | [src/forge-asyncapi-viewer.ts:92](src/forge-asyncapi-viewer.ts#L92) |
| EV | `embedded-viewer` — 嵌入引用查看器 | 通用 Embed 引用源内容并选择其渲染器；AsyncAPI 有专用分支。 | [src/components/Viewer/ForgeEmbedViewer.vue:68](src/components/Viewer/ForgeEmbedViewer.vue#L68) |
| EP | `embed-picker` — 通用 Embed 选择器 | 原生 Embed 宏配置中的已有文档选择；通用 EV Edit modal 也路由到此选择器，提交／重绑定结果待 UI 验证。 | [src/components/DocumentList/DocumentList.vue:1](src/components/DocumentList/DocumentList.vue#L1) |
| AEP | `asyncapi-embed-picker` — AsyncAPI 引用选择器 | AsyncAPI 专用 embed 宏的文档选择；仅 AsyncAPI 变体。 | [src/forge-asyncapi-embed-editor.ts:21](src/forge-asyncapi-embed-editor.ts#L21) |
| TG | `template-gallery` — Starter templates | 文字编辑器内的模板选择覆盖层。 | [src/components/TemplateGallery/TemplateGallery.vue:18](src/components/TemplateGallery/TemplateGallery.vue#L18) |
| SP | `source-panel` — 只读源码面板 | 通用查看器的独立源码面板；与可编辑源代码区分开。 | [src/components/Viewer/ViewSourcePanel.vue:1](src/components/Viewer/ViewSourcePanel.vue#L1) |
| SEP | `syntax-error-panel` — 语法诊断面板 | 错误展示、修复入口与异种 DSL 提示所在区域。 | [src/components/SyntaxErrorBox.vue:29](src/components/SyntaxErrorBox.vue#L29) |
| ACP | `ai-chat-panel` — AI Chat 侧栏 | 文字图表和 OpenAPI 共用 Vue 侧栏；与 Diagramly Aide 分开。 | [src/components/AIChat/AIChatPanel.vue:243](src/components/AIChat/AIChatPanel.vue#L243) |
| ARD | `ai-repair-dialog` — AI Repair 审阅框 | 在修复预览与双栏源码差异之间切换，逐处定位并应用整份修复。 | [src/components/CodeDiff/CodeDiff.vue:7](src/components/CodeDiff/CodeDiff.vue#L7) |
| EX | `export-workspace` — PNG 导出工作区 | 预览、背景、标注、水印、下载与剪贴板。 | [src/components/ExportModal/ExportWorkspace.vue:2](src/components/ExportModal/ExportWorkspace.vue#L2) |
| CMD | `connect-mcp-dialog` — Connect MCP 设置框 | 复制 MCP 接入命令、URL 和带上下文的 prompt。 | [src/components/AgentLink/ConnectMcpDialog.vue:1](src/components/AgentLink/ConnectMcpDialog.vue#L1) |
| RC | `fullscreen-recovery` — Fullscreen 恢复申请界面 | 申请、开启临时访问、剩余期限与后续请求；嵌套于 FV 的 RecoveryHost 或 PU 的 fullscreen_request 视图，Lite 独立策略。 | [src/components/FullscreenRecovery/FullscreenRecoveryGate.vue:1](src/components/FullscreenRecovery/FullscreenRecoveryGate.vue#L1) |
| FD | `feedback-dialog` — 反馈报告框 | 文字、可选图片、上下文披露、提交结果与支持入口。 | [src/features/feedback/FeedbackDialog.vue:1](src/features/feedback/FeedbackDialog.vue#L1) |
| DCP | `diagram-comments-modal` — 图上评论 modal | 宏太小、放不下 360 × 240 的评论卡片时打开的 Forge large modal（`macroMode: 'diagram-comments'`）：左边是带钉的图片，右边是线程、新评论或评论列表。宏宽度不足 640px 时列表也在这里打开。 | [src/features/diagramComments/CommentsModal.vue:1](src/features/diagramComments/CommentsModal.vue#L1) |
| OS | `oauth-consent` — 外部授权页面 | Atlassian 登录、客户端同意、拒绝、账户切换。 | [functions/agent-link/oauth/consent.ts:43](functions/agent-link/oauth/consent.ts#L43) |
| MAV | `mcp-app-view` — MCP Apps 图表视图 | ChatGPT 等 MCP 宿主 iframe 内的工具结果图表。 | [src/mcp-app-view.ts:201](src/mcp-app-view.ts#L201) |
| ESP | `external-share-preview` — 分享链接预览页 | 签名票据的临时 PNG/HTML 预览和 Confluence 回链。 | [functions/d/[[path]].ts:23](functions/d/[[path]].ts#L23) |
| AM | `external-agent` — 外部 Agent / MCP | 用户授权的 MCP 客户端读写入口；它是机器交互面。 | [functions/agent-link/oauth/headlessTools.ts:128](functions/agent-link/oauth/headlessTools.ts#L128) |
| DE | `document-export` — Confluence PDF / Word 输出 | Forge adfExport 消费图像附件或 API 规范；它是输出面。 | [src/export.js:373](src/export.js#L373) |
| DB | `dashboard` — ZenUML Dashboard | Lite/Full 全局应用页（Apps 菜单）。默认挂载 GetStarted 教程；A/B 测试（2026-12-19 起）：Forge flag `app-page-workspace-enabled` 为该站点打开时，按 cloudId 哈希分到 new_page 的一半站点挂载 AppPage 工作台，另一半仍是 GetStarted（用量、我的／本站最近图表、创建说明、Use with AI）。不是文档库。 | [src/forgeIndex.ts:123](src/forgeIndex.ts#L123) |
| GS | `get-started` — Admin Get Started | Lite/Full 全局设置入口，与 Dashboard 共用教程组件。 | [src/forgeIndex.ts:113](src/forgeIndex.ts#L113) |
| AD | `api-dashboard` — My API Documents | AsyncAPI 变体的空间页，管理 AsyncAPI 与 OpenAPI 文档。 | [src/components/AsyncApiDashboard/AsyncApiDashboard.vue:35](src/components/AsyncApiDashboard/AsyncApiDashboard.vue#L35) |
| PU | `plan-usage` — Plan and usage | Lite 的全站及空间用量、升级与 Fullscreen 状态入口。 | [src/components/PlanUsage/PlanUsage.vue:7](src/components/PlanUsage/PlanUsage.vue#L7) |
| DL | `diagram-locations` — Diagram locations | Plan and usage 内的图表拥有页面清单。 | [src/components/PlanUsage/DiagramLocations.vue:13](src/components/PlanUsage/DiagramLocations.vue#L13) |
| RF | `request-full` — Request Full 引导页 | Plan and usage 内的理由复制和 Atlassian 请求引导。 | [src/components/PlanUsage/PlanUsage.vue:114](src/components/PlanUsage/PlanUsage.vue#L114) |
| HF | `home-feed` — Confluence Home 卡片 | 最近图表、类型示例、快速入门与 MCP 接入说明。 | [src/components/HomepageFeed/HomepageFeedCard.vue:73](src/components/HomepageFeed/HomepageFeedCard.vue#L73) |
| BD | `byline-diagrams` — Diagrams / API Docs 弹窗 | 页面 byline 打开的图表清单、创建与放置操作。 | [src/components/Byline/BylineDiagrams.vue:122](src/components/Byline/BylineDiagrams.vue#L122) |
| BA | `byline-activation` — View as diagram 弹窗 | 读取预制图表、接受、再编辑与分享。 | [src/components/Byline/BylineActivationDialog.vue:74](src/components/Byline/BylineActivationDialog.vue#L74) |
| AA | `aide` — Diagramly Aide | byline 的独立问答聊天窗口。 | [src/routes/aiAide.ts:8](src/routes/aiAide.ts#L8) |
| PB | `page-banner` — 共享 Page banner | Paywall、CSAT、未放置提醒、What’s new 与定向调查的优先级宿主。 | [src/routes/pageBanner.ts:61](src/routes/pageBanner.ts#L61) |
| WD | `welcome-dialog` — Lite 欢迎弹窗 | 页面宿主根据试点准入，只读示例手动切换。 | [host.ts](src/features/liteWelcome/host.ts) |
| DG | `diagram-gallery` — Lite 示例图库 | Confluence Apps 全局页，查看和放大只读英文示例。 | [manifest.yml](manifest.yml) |
| UB | `unplaced-banner` — 未放置图表 Banner | 独立的 Forge banner 模块，由页面属性触发。 | [manifest.yml:492](manifest.yml#L492) |
| DA | `admin-demo` — Diagramly Admin | 空间演示页 enrollment；CI 与本地 wizard 存在生成差异。 | [src/components/Admin/CreateDemoPage.vue:3](src/components/Admin/CreateDemoPage.vue#L3) |
| OA | `analytics-console` — 运维 Analytics 页面 | 构建出的 analytics.html；未找到 Forge 菜单接入，部署访问权限待另验。 | [src/components/Analytics/AnalyticsDashboard.vue:20](src/components/Analytics/AnalyticsDashboard.vue#L20) |
| SLA | `space-license-admin` — 运维 Space License Admin | 独立 /admin/ 页面，以运维凭证操作空间许可证。 | [public/admin/index.html:70](public/admin/index.html#L70) |
| OM | `metrics-inspector` — 运维 Metrics Inspector | 独立 /admin/metrics.html 的缓存和诊断查看。 | [public/admin/metrics.html:100](public/admin/metrics.html#L100) |
| OP | `oauth-protocol` — OAuth 协议入口 | OAuth discovery、注册、授权跳转、回调、code／refresh token 交换的协议边界；与用户看到的 consent 页面分开。公开 discovery 不要求令牌，后续各步骤按客户端、PKCE、redirect 和 grant 分别校验。 | [functions/agent-link/oauth/discovery.ts:1](functions/agent-link/oauth/discovery.ts#L1) |
| FRA | `forge-remote-api` — Forge Remote API | 由 Forge invokeRemote 调用的应用 API 家族。共同入口是 FIT 校验，具体能力可能还要求 user／system credential；逐 Feature 记录业务拒绝和响应体语义，不把 HTTP 200 一律当成功。 | [functions/_middleware.ts:131](functions/_middleware.ts#L131) |
| OAA | `operator-admin-api` — 运维管理 API | 运维服务调用边界，按具体能力使用各自 Bearer 凭证及授权策略；Space License admin secret 与 Fullscreen support operator tokens 不可互换，也不等于 Forge FIT。 | [functions/api/space-license.ts:202](functions/api/space-license.ts#L202) |
| OSC | `operator-support-cli` — 运维支持命令行 | 本仓库的 Fullscreen recovery 本地运维客户端。可读列表／个案／邮件预览／状态；写操作默认 dry-run，必须显式确认才发请求。不是客户分发 CLI，也不是 Forge／wrangler 开发命令。 | [scripts/fullscreen-recovery-support.mjs:1](scripts/fullscreen-recovery-support.mjs#L1) |
| PW | `provider-webhook` — 第三方回调接收 | 第三方服务主动调用的入站边界。Stripe 支付与邮件投递分别验签、解析；重放／重复保证需按 Feature 分别核实，具体身份和状态契约按 Feature 区分，不共享浏览器／Forge 登录身份。 | [functions/api/fullscreen-recovery-webhook.ts:12](functions/api/fullscreen-recovery-webhook.ts#L12) |

## 矩阵 A · 创作、配置与编辑子界面

| Feature | PE • page-editor | PEP • page-editor-preview | ED • editor | FE • fullscreen-editor | GE • graph-editor | OE • openapi-editor | AE • asyncapi-editor | EP • embed-picker | AEP • asyncapi-embed-picker | TG • template-gallery | SEP • syntax-error-panel | ACP • ai-chat-panel | ARD • ai-repair-dialog |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| [F01 创建宏内容](#f01) | ↗ | · | ● | ● | ● | ● | ● | · | · | · | · | · | · |
| [F02 编辑宏内容](#f02) | · | G | ● | ● | ● | ● | ● | · | · | · | · | · | · |
| [F03 保存与发布](#f03) | · | · | ● | ● | ● | ● | ● | ● | ● | · | · | · | · |
| [F04 复制后的独立性](#f04) | · | · | G | G | · | · | · | · | · | · | · | · | · |
| [F05 文字图表类型切换](#f05) | · | · | ● | ● | · | · | · | · | · | · | · | · | · |
| [F06 源码编辑体验](#f06) | · | · | ● | ● | · | · | · | · | · | · | · | · | · |
| [F07 编辑预览布局](#f07) | · | · | ● | ● | · | ● | · | · | · | · | · | · | · |
| [F08 Starter templates](#f08) | · | · | ↗ | ↗ | · | · | · | · | · | ● | · | · | · |
| [F09 标题与自动标题](#f09) | · | · | G | G | G | G | · | · | · | · | · | · | · |
| [F10 查看器内重命名](#f10) | · | G | · | · | · | · | · | · | · | · | · | · | · |
| [F11 未发布草稿保存](#f11) | · | · | A | A | A | A | · | A | · | · | · | · | · |
| [F12 恢复未发布草稿](#f12) | · | · | G | G | G | G | · | · | · | · | · | · | · |
| [F13 关闭保护与刷盘](#f13) | · | · | A | A | G | A | · | G | · | · | · | · | · |
| [F14 语法诊断](#f14) | · | · | ● | ● | · | ● | · | · | · | · | ● | · | · |
| [F15 异种 DSL 纠正](#f15) | · | · | G | G | · | · | · | · | · | · | G | · | · |
| [F16 AI 语法修复](#f16) | · | · | G | G | · | G | · | · | · | · | ↗ | · | ● |
| [F17 AI 修改宏内容](#f17) | · | · | G | G | · | G | · | · | · | · | · | ● | · |
| [F18 AI 变更审阅与撤销](#f18) | · | · | G | G | · | G | · | · | · | · | · | ● | · |
| [F19 API 规范编辑](#f19) | · | · | · | · | · | ● | ● | · | · | · | · | · | · |
| [F20 Graph / Board 工作模式](#f20) | · | · | · | · | ● | · | · | · | · | · | · | · | · |
| [F21 Graph 多页文档](#f21) | · | · | · | · | ● | · | · | · | · | · | · | · | · |
| [F22 宏内容渲染](#f22) | · | ● | ● | ● | ● | ● | ● | ● | ● | · | · | · | · |
| [F23 缩放、适配与平移](#f23) | · | G | G | G | ● | · | · | · | · | · | · | · | · |
| [F24 ZenUML 图上交互](#f24) | · | G | G | G | · | · | · | · | · | · | · | · | · |
| [F25 Markdown 文档](#f25) | · | G | ● | ● | · | · | · | · | · | · | · | · | · |
| [F26 Mermaid 关系高亮](#f26) | · | G | · | · | · | · | · | · | · | · | · | · | · |
| [F27 Mermaid Refined 布局](#f27) | · | G | · | · | · | · | · | · | · | · | · | · | · |
| [F28 查看与复制源码](#f28) | · | G | · | · | · | · | · | · | · | · | · | · | · |
| [F30 宏内容、页面与放置链接](#f30) | · | G | · | · | · | · | · | · | · | · | · | · | · |
| [F31 引用已有内容](#f31) | · | · | ↗ | · | · | · | · | ● | ● | · | · | · | · |
| [F32 粘贴创建与引用宏](#f32) | ● | · | · | · | · | · | · | · | · | · | · | · | · |
| [F34 PNG 导出](#f34) | · | G | · | · | · | · | · | · | · | · | · | · | · |
| [F39 Confluence PDF / Word 导出](#f39) | · | A | A | A | · | · | · | · | · | · | · | · | · |
| [F40 源文快照与附件后备](#f40) | · | A | A | A | · | · | · | · | · | · | · | · | · |
| [F41 加载与内容恢复](#f41) | · | G | G | G | · | · | · | · | · | · | · | · | · |
| [F42 加载失败与重试](#f42) | · | G | ● | ● | ● | ● | ● | · | · | · | · | · | · |
| [F43 页面编辑态过时提示](#f43) | · | G | · | · | · | · | · | · | · | · | · | · | · |
| [F44 作者与可选浏览信息](#f44) | · | G | · | · | · | · | · | · | · | · | · | · | · |
| [F47 宏内容清单、搜索与打开](#f47) | · | · | · | · | · | · | · | ● | ● | · | · | · | · |
| [F59 反馈报告](#f59) | · | ↗ | ↗ | ↗ | ↗ | ↗ | ↗ | · | · | · | · | · | · |
| [F64 外部 MCP 接入设置](#f64) | · | G | · | · | · | · | · | · | · | · | · | · | · |
| [F70 下载诊断信息](#f70) | · | G | · | · | · | · | · | · | · | · | · | · | · |
| [F71 宏内容独立查看与全屏导航](#f71) | · | G | · | · | · | · | · | · | · | · | · | · | · |
| [F78 Mermaid 图上编辑](#f78) | · | · | G | G | · | · | · | · | · | · | · | · | · |
| [F79 入口曝光上报](#f79) | A | · | · | · | · | · | · | · | · | · | · | · | · |
| [F80 Lite licence 失效提示](#f80) | · | G | · | · | · | · | · | · | · | · | · | · | · |

## 矩阵 B · 查看、引用与输出

| Feature | IV • inline-viewer | FV • fullscreen-viewer | ADV • api-document-viewer | EV • embedded-viewer | SP • source-panel | MAV • mcp-app-view | ESP • external-share-preview | DE • document-export |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| [F02 编辑宏内容](#f02) | ↗ | · | G | · | · | · | · | · |
| [F03 保存与发布](#f03) | A | A | · | · | · | · | · | · |
| [F04 复制后的独立性](#f04) | G | · | · | · | · | · | · | · |
| [F10 查看器内重命名](#f10) | G | · | · | · | · | · | · | · |
| [F19 API 规范编辑](#f19) | · | · | G | · | · | · | · | · |
| [F20 Graph / Board 工作模式](#f20) | G | G | · | G | · | · | · | · |
| [F21 Graph 多页文档](#f21) | G | G | · | G | · | · | · | · |
| [F22 宏内容渲染](#f22) | ● | ● | ● | ● | · | ● | · | · |
| [F23 缩放、适配与平移](#f23) | G | G | · | G | · | · | · | · |
| [F24 ZenUML 图上交互](#f24) | G | G | · | G | · | · | · | · |
| [F25 Markdown 文档](#f25) | ● | ● | · | ● | · | · | · | · |
| [F26 Mermaid 关系高亮](#f26) | G | G | · | G | · | · | · | · |
| [F27 Mermaid Refined 布局](#f27) | G | G | · | · | · | · | · | · |
| [F28 查看与复制源码](#f28) | ↗ | ↗ | · | G | ● | · | · | · |
| [F30 宏内容、页面与放置链接](#f30) | G | G | · | G | · | · | · | · |
| [F31 引用已有内容](#f31) | · | · | · | ● | · | · | · | · |
| [F32 粘贴创建与引用宏](#f32) | · | · | · | G | · | · | · | · |
| [F33 临时富分享预览](#f33) | · | · | · | · | · | · | ● | · |
| [F34 PNG 导出](#f34) | ↗ | ↗ | · | G | · | · | · | · |
| [F39 Confluence PDF / Word 导出](#f39) | A | · | · | A | · | · | · | ● |
| [F40 源文快照与附件后备](#f40) | A | A | · | · | · | · | · | · |
| [F41 加载与内容恢复](#f41) | G | · | · | G | · | · | · | · |
| [F42 加载失败与重试](#f42) | ● | ● | · | ● | · | · | · | · |
| [F44 作者与可选浏览信息](#f44) | G | G | · | G | · | · | · | · |
| [F54 用量提示与付费引导](#f54) | G | · | · | · | · | · | · | · |
| [F57 Fullscreen 访问恢复](#f57) | · | G | · | · | · | · | · | · |
| [F59 反馈报告](#f59) | ↗ | ↗ | G | ↗ | · | · | · | · |
| [F64 外部 MCP 接入设置](#f64) | G | G | · | G | · | · | · | · |
| [F68 MCP Apps 工具结果预览](#f68) | · | · | · | · | · | ● | · | · |
| [F70 下载诊断信息](#f70) | ● | ● | · | G | · | · | · | · |
| [F71 宏内容独立查看与全屏导航](#f71) | ↗ | ● | ● | G | · | · | · | · |
| [F76 渲染事件与阶段遥测](#f76) | A | · | · | · | · | · | · | · |
| [F77 渲染器资源空闲预取](#f77) | A | · | · | · | · | · | · | · |
| [F80 Lite licence 失效提示](#f80) | G | · | · | · | · | · | · | · |
| [F81 从链接定位到图](#f81) | G | · | · | · | · | · | · | · |
| [F83 宏版本历史](#f83) | ↗ | G | · | · | · | · | · | · |
| [F84 图上评论](#f84) | G | · | · | G | · | · | · | · |

## 矩阵 C · Dashboard、Get Started、页面与管理入口

| Feature | DB • dashboard | GS • get-started | AD • api-dashboard | PU • plan-usage | DL • diagram-locations | RF • request-full | HF • home-feed | BD • byline-diagrams | BA • byline-activation | AA • aide | PB • page-banner | UB • unplaced-banner | DA • admin-demo | WD • welcome-dialog | DG • diagram-gallery |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| [F01 创建宏内容](#f01) | · | · | ↗ | · | · | · | · | ↗ | ● | · | · | · | · | · | · |
| [F02 编辑宏内容](#f02) | · | · | ↗ | · | · | · | · | · | ↗ | · | · | · | · | · | · |
| [F19 API 规范编辑](#f19) | · | · | ↗ | · | · | · | · | · | · | · | · | · | · | · | · |
| [F22 宏内容渲染](#f22) | · | · | · | · | · | · | · | · | ● | · | · | · | · | · | · |
| [F28 查看与复制源码](#f28) | · | · | · | · | · | · | · | G | · | · | · | · | · | · | · |
| [F30 宏内容、页面与放置链接](#f30) | · | · | ↗ | · | ↗ | · | ↗ | ● | G | · | G | G | · | · | · |
| [F32 粘贴创建与引用宏](#f32) | · | · | · | · | · | · | · | ↗ | ↗ | · | ↗ | ↗ | · | · | · |
| [F33 临时富分享预览](#f33) | · | · | · | · | · | · | · | · | G | · | · | · | · | · | · |
| [F42 加载失败与重试](#f42) | · | · | ● | · | ● | · | · | ● | · | · | · | · | · | · | · |
| [F47 宏内容清单、搜索与打开](#f47) | G | · | ● | · | ● | · | ● | ● | · | · | · | · | · | · | · |
| [F48 归档 API 文档](#f48) | · | · | ● | · | · | · | · | · | · | · | · | · | · | · | · |
| [F49 已保存但未放置的宏内容](#f49) | · | · | · | · | · | · | · | G | · | · | G | G | · | · | · |
| [F50 接受预制图表](#f50) | · | · | · | · | · | · | · | · | ● | · | · | · | · | · | · |
| [F51 入门教程与资源](#f51) | ● | ● | · | · | · | · | ● | · | · | · | · | · | · | · | · |
| [F52 站点与空间用量](#f52) | G | · | · | ● | · | · | · | · | · | · | ↗ | · | · | · | · |
| [F53 宏内容所在页面盘点](#f53) | G | · | · | ↗ | ● | · | · | · | · | · | · | · | · | · | · |
| [F54 用量提示与付费引导](#f54) | · | · | · | ● | · | · | · | · | · | · | G | · | · | · | · |
| [F55 Full 升级入口](#f55) | G | · | · | ↗ | · | ↗ | · | · | · | · | ↗ | · | · | · | · |
| [F56 向管理员请求 Full](#f56) | G | · | · | ↗ | · | ● | · | · | · | · | · | · | · | · | · |
| [F57 Fullscreen 访问恢复](#f57) | · | · | · | G | · | G | · | · | · | · | · | · | · | · | · |
| [F58 空间 Bundle 购买](#f58) | G | · | · | · | · | · | · | · | · | · | G | · | · | · | · |
| [F59 反馈报告](#f59) | ↗ | ↗ | ↗ | ↗ | · | · | · | · | · | · | · | · | G | · | · |
| [F60 满意度调查](#f60) | · | · | · | · | · | · | · | · | · | · | G | · | · | · | · |
| [F61 定向调查](#f61) | · | · | · | · | · | · | · | · | · | · | G | · | · | · | · |
| [F62 产品更新发现](#f62) | · | · | · | · | · | · | · | · | · | · | G | · | · | · | · |
| [F63 Diagramly Aide 问答](#f63) | · | · | · | · | · | · | · | · | · | ● | · | · | · | · | · |
| [F64 外部 MCP 接入设置](#f64) | G | · | · | · | · | · | G | · | · | · | · | · | · | · | · |
| [F69 空间演示页 enrollment](#f69) | · | · | · | · | · | · | · | · | · | · | · | · | G | · | · |
| [F71 宏内容独立查看与全屏导航](#f71) | · | · | ↗ | · | · | · | · | ↗ | · | · | · | · | · | · | · |
| [F75 应用首次出现上报](#f75) | · | · | · | · | · | · | · | · | · | · | A | · | · | · | · |
| [F77 渲染器资源空闲预取](#f77) | · | · | · | · | · | · | · | · | · | · | G | · | · | · | · |
| [F79 入口曝光上报](#f79) | A | A | A | · | · | · | A | · | · | · | · | · | · | · | · |
| [F82 Lite 欢迎与示例图库](#f82) | · | · | · | · | · | · | · | · | · | · | G | · | · | G | ● |

## 矩阵 D · 专用工作区、反馈与 Agent

| Feature | EX • export-workspace | CMD • connect-mcp-dialog | RC • fullscreen-recovery | FD • feedback-dialog | OS • oauth-consent | AM • external-agent | DCP • diagram-comments-modal |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [F01 创建宏内容](#f01) | · | · | · | · | · | G | · |
| [F02 编辑宏内容](#f02) | · | · | · | · | · | G | · |
| [F03 保存与发布](#f03) | · | · | · | · | · | G | · |
| [F10 查看器内重命名](#f10) | · | · | · | · | · | G | · |
| [F14 语法诊断](#f14) | · | · | · | · | · | G | · |
| [F34 PNG 导出](#f34) | ● | · | · | · | · | · | · |
| [F35 导出标注](#f35) | ● | · | · | · | · | · | · |
| [F36 导出水印](#f36) | ● | · | · | · | · | · | · |
| [F37 导出背景与预览](#f37) | ● | · | · | · | · | · | · |
| [F38 复制 PNG 到剪贴板](#f38) | ● | · | · | · | · | · | · |
| [F57 Fullscreen 访问恢复](#f57) | · | · | ● | · | · | · | · |
| [F59 反馈报告](#f59) | ↗ | · | · | ● | · | · | · |
| [F64 外部 MCP 接入设置](#f64) | · | ● | · | · | · | · | · |
| [F65 Agent 用户授权](#f65) | · | · | · | · | ● | G | · |
| [F66 Agent 发现与读取](#f66) | · | · | · | · | · | G | · |
| [F67 Agent 创建、更新和页面写入](#f67) | · | · | · | · | · | G | · |
| [F68 MCP Apps 工具结果预览](#f68) | · | · | · | · | · | ↗ | · |
| [F84 图上评论](#f84) | · | · | · | G | · | · | ● |

## 矩阵 E · 运维入口

| Feature | OA • analytics-console | SLA • space-license-admin | OM • metrics-inspector |
| --- | --- | --- | --- |
| [F72 运维分析与报表](#f72) | B | · | · |
| [F73 运维空间许可证操作](#f73) | · | B | · |
| [F74 运维缓存诊断](#f74) | · | · | B |

## 矩阵 F · 协议、API、命令行与回调

| Feature | OP • oauth-protocol | FRA • forge-remote-api | OAA • operator-admin-api | OSC • operator-support-cli | PW • provider-webhook |
| --- | --- | --- | --- | --- | --- |
| [F27 Mermaid Refined 布局](#f27) | · | G | · | · | · |
| [F33 临时富分享预览](#f33) | · | G | · | · | · |
| [F39 Confluence PDF / Word 导出](#f39) | · | A | · | · | · |
| [F40 源文快照与附件后备](#f40) | · | A | · | · | · |
| [F57 Fullscreen 访问恢复](#f57) | · | G | G | G | A |
| [F58 空间 Bundle 购买](#f58) | · | · | · | · | A |
| [F59 反馈报告](#f59) | · | G | · | · | · |
| [F65 Agent 用户授权](#f65) | G | · | · | · | · |
| [F73 运维空间许可证操作](#f73) | · | · | G | · | · |

## Feature 契约与代码证据

每个 Feature ID 用于 `feature:<id>`，测试元数据使用相同 ID。以下是矩阵非空关系的能力定义、边界与源码入口；不会依据类名或测试名推断产品支持。

<a id="f01"></a>
### F01 · 创建宏内容 — `create-diagram`

**能力**：创建新 custom content，并区分编辑器保存与把宏放到页面。

**交互面**：`page-editor` ↗；`editor` ●；`fullscreen-editor` ●；`graph-editor` ●；`openapi-editor` ●；`asyncapi-editor` ●；`api-dashboard` ↗；`byline-diagrams` ↗；`byline-activation` ●；`external-agent` G。

**契约与边界**：原生插入/配置能够回写宏的 content ID；byline 和 Dashboard 先打开真实编辑器。byline 空面板先预览示例（点类型只换预览图，不开编辑器）；“Draw one like this” 带该示例打开编辑器，“Start from scratch” 打开空编辑器（文本类型正文为一个换行，不带起始模板，也不报语法错误）。**验证状态**：单元测试覆盖；PR 开发环境（Lite）实测 5 种类型的示例带入与从头开始，空白 Mermaid／OpenAPI 误报语法错误已修。Dashboard/Get Started 的教程卡片本身没有已绑定的创建动作；Aide 也不会直接创建宏内容。MCP 创建须解析安装变体与对应宏能力。宿主可以是页面或博客文章：宿主为博客文章（Forge 上下文 `content.type = blogpost`）时，新建请求以 `blogPostId` 指定父内容，页面仍用 `pageId`，草稿占位 id `0` 仍退回 `spaceId`；博客文章里的已有内容按 `blogPostId` 判断同一宿主，原地更新，不复制分叉。**验证状态**：单元测试覆盖请求体与同宿主判断；博客文章宿主的实际 UI 结果见本 PR 的回归矩阵，此前（2026-12-04 lite-stg）博客文章里新建一律 404 `container_not_found`。 **本地优先（ADR-0013）**：Dashboard 只在编辑器以“已保存”关闭时（`view.close({ action: 'saved', customContentId })`，或 `view.submit` 带回 content ID）显示 "Your document has been saved…"；取消、模态框 X、保存失败都不显示，列表照常刷新。byline 创建后重读页面失败时先静默重试两次（1.5 s、4 s），仍失败才显示安静状态 "The list hasn't refreshed yet" / "If you saved a diagram, it will show here when the list refreshes."，不再声称图表已在页面上。**验证状态（本 PR）**：单元测试覆盖；UI 未验证（Dashboard 只在 AsyncAPI 变体，PR CI 不部署该变体；byline 重读失败无法在 PR 环境触发。编辑器把 payload 传给 onClose 的桥接方式与 openCreateGuide.ts 相同）。

**代码证据**：[src/model/ApWrapper2.ts:350](src/model/ApWrapper2.ts#L350)；[src/utils/customContentContainer.ts:6](src/utils/customContentContainer.ts#L6)；[src/model/ContentProvider/Persistence.ts:42](src/model/ContentProvider/Persistence.ts#L42)；[src/components/AsyncApiDashboard/AsyncApiDashboard.vue:557](src/components/AsyncApiDashboard/AsyncApiDashboard.vue#L557)；[src/components/Byline/BylineDiagrams.vue:1062](src/components/Byline/BylineDiagrams.vue#L1062)；[src/components/Byline/BylineActivationDialog.vue:158](src/components/Byline/BylineActivationDialog.vue#L158)；[functions/agent-link/oauth/headlessTools.ts:900](functions/agent-link/oauth/headlessTools.ts#L900)；[src/components/AsyncApiDashboard/AsyncApiDashboard.vue:586](src/components/AsyncApiDashboard/AsyncApiDashboard.vue#L586)；[src/utils/editorClosePayload.ts:19](src/utils/editorClosePayload.ts#L19)；[src/forge-asyncapi-editor.ts:235](src/forge-asyncapi-editor.ts#L235)；[src/forge-swagger-editor.ts:281](src/forge-swagger-editor.ts#L281)；[src/components/Byline/BylineDiagrams.vue:1146](src/components/Byline/BylineDiagrams.vue#L1146)。

<a id="f02"></a>
### F02 · 编辑宏内容 — `editing`

**能力**：编辑已有宏的源内容，包含适用的图表、API 规范或其他文档；也包括从列表/查看器进入该编辑流程。

**交互面**：`inline-viewer` ↗；`editor` ●；`fullscreen-editor` ●；`graph-editor` ●；`openapi-editor` ●；`asyncapi-editor` ●；`api-document-viewer` G；`api-dashboard` ↗；`byline-activation` ↗；`external-agent` G；`page-editor-preview` G。

**契约与边界**：普通内联查看器 Edit 打开 macroMode=editor。通用全屏查看器没有普通 Edit 按钮；AsyncAPI Dashboard 的 View 模态框有自己的 in-place Edit，AsyncAPI fullscreen 则没有它。引用重定向属于 embedding；源内容编辑属于本功能。 page-editor-preview 的仅 isEditing 分支也可能保留内联 Edit 接线；这属于源码条件关系，宿主预览中的真实交互还需 UI 验证。通用 Embed 的 Edit 接到引用选择器，见 F31；不将这个入口登记为已实现的源正文编辑。 byline-activation 的 Edit diagram：保存失败时不进入完成页（此前显示 "Your diagram is ready" 而链接为空），见 F50。**验证状态（本 PR）**：单元测试覆盖；UI 未验证（需要预制图表加保存失败）。

**四种 DSL 的改动复核** 适用于共享 [Header](src/components/Header/Header.vue#L5) 的编辑器。Sequence、Mermaid、PlantUML 和 Markdown 分别与文档上次保存的同一字段比较。标题变化单独显示一行，Document Type 变化不计入差异。无净变化时显示 `No changes`。通过 [Review](src/features/diffViewer/DocumentChanges.vue) 打开居中弹窗，左右对照源码。单类型不显示标签，多类型初次打开时只显示有改动的图类型，标签沿用编辑器配色。需要纵向滚动的源码对照在右侧显示变更滚动条，每处变更标记可直接跳转到对应行，滑块带动左右两栏同步滚动。内容完整可见时隐藏滚动条。连续增删或替换共用一个 Revert 按钮，点击或拖选行后只撤销选中的改动行，跳过未变行。每次撤销后弹窗立即重新对齐行、重算剩余改动块和右侧标记。归零的标签保留并显示 0，不计入仍有改动的图数。可跨图连续撤销，无逐项重做。确认前编辑器和草稿保持原状，Discard changes… 暂时禁用。Confirm changes 一次写回，当前图归零则回到编辑器，否则继续复核。Esc 先清除选区，无选区时与 × 一样关闭并放弃未确认的撤销。Discard changes… 默认只取消正在查看的图，用户可改选所有图并确认。发布仍在编辑器中进行。Graph、AsyncAPI Studio、Embed 使用独立宿主。

**OpenAPI 单文档复核** 通过[共享工具栏](src/components/Header/Header.vue#L8)接入[变更复核](src/features/diffViewer/DocumentChanges.vue)。比较当前 YAML 或 JSON 与上次保存的原文。源码中的 `info.title` 同步到标题时只计一次。单文档无类型标签，支持同样的按块撤销、选行撤销、即时重算差异和计数、统一确认、右侧变更滚动条和独立的取消确认。关闭复核前未确认的撤销选择不会写入源码或草稿。Lite、Full、Diagramly 和 AsyncAPI 四个变体中的 OpenAPI 宏共用该逻辑。AsyncAPI Studio 不在此范围。

[Storybook](src/features/diffViewer/DocumentChanges.stories.ts) 提供复核示例。以下矩阵记录 Confluence 内的验收范围，桌面视口为 1440×900 和 1728×1117。NOT RUN 表示尚未完成现场验证。

| 交互面 | Lite | Full | Diagramly | AsyncAPI | DSL |
| --- | --- | --- | --- | --- | --- |
| editing × editor | NOT RUN | NOT RUN | NOT RUN | N/A | Sequence、Mermaid、PlantUML、Markdown |
| editing × fullscreen-editor | NOT RUN | NOT RUN | NOT RUN | N/A | Sequence、Mermaid、PlantUML、Markdown |
| editing × openapi-editor | NOT RUN | NOT RUN | NOT RUN | NOT RUN | OpenAPI 单文档 |

[sequence-edit:7](tests/e2e-tests/tests/fullscreen/sequence-edit.spec.ts) 声明 `editing × fullscreen-editor`，覆盖 Sequence 单类型对照、整块及单行与拖选撤销、取消范围、长文档标记跳转和双栏同步滚动，以及短文档隐藏变更滚动条。原生编辑器、文档属性、草稿重开和其余 DSL 仍需对应现场验证。

[openapi-edit:5](tests/e2e-tests/tests/fullscreen/openapi-edit.spec.ts) 覆盖单文档源码比较、整块及单行与拖选撤销、无类型标签、草稿保留、长文档标记跳转和双栏同步滚动。矩阵仅记录正式 Confluence 用例的执行情况。[OpenAPI Storybook](src/components/OpenApi/SwaggerEditor.stories.ts) 可独立复核 YAML、JSON 和新建状态。

**页面编辑权限（#1604）**：编辑已有宏内容只对能编辑宿主页面的人开放。概念只有一个：`src/features/titleDraft/canEdit.ts` 的页面编辑权限，三态 yes／no／unknown，问的是宿主页面（或博客文章）的 id，不是宏内容自己的 id。
- `inline-viewer`：每次页面加载问一次（有缓存的 yes 也问，同步间隔内也问）；同一页面的多个宏、后台同步和 Connect MCP 按钮测试共用这一次请求（Web Lock + 本次加载的答案，`zenuml.canEditPage:` 前缀）。Edit（行内与 More 里的）、内联改名和同步状态都跟随这一次的答案：上次加载缓存的 yes 先立即显示 Edit，再跟随新答案；新答案 no 时 Edit 与改名在同一视图里消失并替换缓存的 yes；无 accountId（匿名）时不显示；检查失败（unknown）照常显示。没有缓存时 Edit 最多等 1.5 秒；之后显示，但答案未返回时点击 Edit 或改名会等答案：yes 或检查失败打开，no 移除按钮并显示 "You don't have permission to edit this page…"，读者不会因答案未返回而打开编辑器。
- 写入：所有宏内容写入（新建、更新、后台同步、删除）都经过同一个闸门。`ApWrapper2.request` 在发出任何 custom-content 的 POST／PUT／DELETE 之前检查写入所在的页面；少数直接调用 Confluence 的写入（`AsyncApiDashboard.vue` 归档、`titleDraft/undo.ts` 删除）调用同一个 `assertCanEditPageForWrite`。后端 Agent Link 无界面工具（`functions/agent-link/oauth/headlessTools.ts` 的 `update_diagram`、`create_diagram`）用用户自己的令牌写入，写之前读 `GET /wiki/api/v2/pages/{id}/operations`（博客文章用 `blogposts`），没有 `update` 就拒绝且不写；读取失败照常写入。`magic-writeback.ts` 以 app 身份只写派生的渲染结果，不改图源，不在此范围。`tests/unit/customContentWriteGate.spec.ts` 列出前端与后端全部写入位置，新增写入不经过闸门会失败。写之前重新问一次（30 秒内的版本冲突重试复用这次答案）；no 或无 accountId 时抛 `NoPageEditPermissionError`，不发任何写请求，不回落到新建；unknown 照常写入。编辑器（`editor`／`fullscreen-editor`／`graph-editor`／`openapi-editor`）显示一行 toast "You don't have permission to edit this page, so this diagram can't be saved."，保持打开，不重试、不写本地副本、不进入 "Not synced" 状态；`asyncapi-editor` 与 `api-document-viewer` 的 in-place Edit 用 Studio 自己的错误行显示同一句话；byline 的保存失败页显示同一句话。
- 后台同步（`inline-viewer`）：本地副本写入被闸门拒绝时保留副本，状态变为 `no_edit_permission`，图标提示 "No edit permission — You no longer have permission to edit this page. Your unsynced change is kept in this browser. Click to copy its source."，点击复制源码；不再显示 "will retry"。同步等待本次页面加载的那一次权限请求（不另发）：no 时直接显示上面的无权限状态，不显示 "will retry"，也不发写请求；之前被拒的副本在本次答案为 yes 时立即同步，不等下一个同步间隔。真正写之前由闸门再问一次。
- **E2E 选择**：改动 Edit 的显示（`GenericViewer.vue` 的页面编辑权限部分、`canEdit.ts`）或共享写入层（`ApWrapper2.request`、`backgroundSync.ts`）时，PR 决策要选中所有点击 Edit 或保存的 spec 的全部 pair（在 Lite 上有 PR 覆盖的）：`copy-independence:inline-viewer`、`create-diagram:editor`、`create-diagram:graph-editor`、`create-diagram:openapi-editor`、`csat:page-banner`、`diagram-discovery:embed-picker`、`draft-recovery:editor`、`editing:editor`、`editing:fullscreen-editor`、`editing:graph-editor`、`editing:openapi-editor`、`export-image:inline-viewer`、`feedback-report:editor`、`feedback-report:export-workspace`、`feedback-report:fullscreen-viewer`、`feedback-report:inline-viewer`、`fullscreen-navigation:inline-viewer`、`graph-board-mode:graph-editor`、`mermaid-inline-edit:editor`、`paywall:page-banner`、`publishing:editor`、`publishing:fullscreen-editor`、`publishing:graph-editor`、`publishing:openapi-editor`、`rendering:inline-viewer`。AsyncAPI 的 `diagram-discovery:api-dashboard`、`api-spec-authoring:asyncapi-editor` 只在 AsyncAPI 变体上运行，PR 只构建 Lite，没有 PR 通道。`fullscreen/page-actions.spec.ts` 是审定的 host-contract 检查（`test-dispositions.mjs`），没有产品 pair。清单由点击 Edit 或 Publish 的 spec 推出，改了这些 spec 要重新推。
- **`external-agent` 测试通道**：`editing:external-agent`（`update_diagram`）与 `create-diagram:external-agent`（`create_diagram`）不是浏览器 E2E：OAuth 授权需要交互式同意，CI 只有一个预发身份（只能走允许路径）。契约由 `functions/agent-link/oauth/headlessWrite.spec.ts` 覆盖：工具函数层，以及经 MCP 端点 `handleHeadlessRpc` 的 `tools/call`（读者得到 `-32003 forbidden` 且不写，编辑者照常写）。实际后端由手动 MCP 客户端在 PR 后端槽验证（结果见 PR）。
- **验证状态（本 PR）**：单元测试覆盖三态、每次加载一次请求、查看器入口、等待中的点击、同步状态和保存拒绝；Storybook 与 PR 环境的结果见 PR。

**代码证据**：[src/forgeIndex.ts:1271](src/forgeIndex.ts#L1271)；[src/components/Viewer/GenericViewer.vue:339](src/components/Viewer/GenericViewer.vue#L339)；[src/forge-asyncapi-viewer.ts:117](src/forge-asyncapi-viewer.ts#L117)；[src/components/AsyncApiDashboard/AsyncApiDashboard.vue:621](src/components/AsyncApiDashboard/AsyncApiDashboard.vue#L621)；[functions/agent-link/oauth/headlessTools.ts:226](functions/agent-link/oauth/headlessTools.ts#L226)。

<a id="f03"></a>
### F03 · 保存与发布 — `publishing`

**能力**：将源内容写入 Confluence，再按入口完成宏配置/宿主关闭。

**交互面**：`editor` ●；`fullscreen-editor` ●；`graph-editor` ●；`openapi-editor` ●；`asyncapi-editor` ●；`embed-picker` ●；`asyncapi-embed-picker` ●；`inline-viewer` A；`fullscreen-viewer` A；`external-agent` G。


文字图表和 OpenAPI 在点击 Publish 时记录[标题和源码](src/components/Header/Header.vue#L249)，[保存期间锁定输入](src/components/Workspace.vue#L3)，失败时解除锁定。[图表保存与重试](src/forgeIndex.ts#L1606)和 [OpenAPI 保存](src/forge-swagger-editor.ts#L109)使用点击时的内容。随后到达的修改保留为草稿，见 F11、F12。

正文写入成功后，[源码快照、D1 镜像和 PNG 备份同时进行](src/model/ContentProvider/Persistence.ts#L290)，全部结束后才关闭编辑器；关闭前用 sendBeacon 发出 `macro_publish_completed`，最多等 300 毫秒，失败或超时照常关闭。三份互不依赖，只用已保存的内容 id 和版本；任何一份失败都不影响另外两份和已保存的正文。PNG 备份仍有 6 秒上限，只用于 Sequence、Mermaid、PlantUML、Markdown；Graph、OpenAPI、AsyncAPI 保存时没有 PNG 步骤。按草稿标识找回已写入正文的重试不经过这段，由 [forgeIndex](src/forgeIndex.ts#L1882) 单独写 PNG。

**契约与边界**：custom content 是持久化正文；原生宏配置可以绑定新 ID，从查看器进入的模态框通常只更新正文并关闭。成功写正文、成功回写配置、成功放置到页面是不同完成条件。AsyncAPI Publish 要刷新 Monaco 的待处理变更。

**New Customers 看板采集**：正文成功创建或更新，以及作者后台同步实际写入后，异步记录 D1 事件。Embed 选择已有文档时，以宏配置提交成功计一次保存。该记录使用独立的 Forge Remote 批次接口。保存流程和 Mixpanel 事件照常执行。现场验证见 PR。

本地优先（ADR-0013 发布 3，`editor`、`fullscreen-editor`、`graph-editor` 及其 `inline-viewer`/`fullscreen-viewer`；受 Forge 开关 `local-first-sync-enabled` 控制，关闭时等于发布 2；读取带标记宏和同步已存在副本的代码不受开关控制，决定见 ADR-0013 5.8）：
- 写正文的短暂失败（裸 `Not Found` + 宿主页不可达、429、5xx、网络失败、bridge 超时）静默重试 3 次（2/4/8 s，约 15 s），只显示 `Publishing…`；4xx 校验错误不重试。
- 仍失败时 Publish 照样生效：先同步写本地副本（`zenuml.sync.<cloudId>.dk:<draftKey>` 或 `cc:<contentId>`，记录作者 accountId 和基线版本）并读回，再提交宏（新建：`view.submit({draftKey})`，不写 id、不写 uuid；不可提交的界面：`view.close()`），提交之后不再做事。只有本地副本写不进去才不关闭并打断（P3，ADR-0013 5.9 P3a：编辑器顶部的持续提示 "Not saved anywhere yet"，Publish again / Copy code / Keep editing）。宏配置已指向内容（副本或旧 uuid 宏）时不会改写成带标记的宏（会让其他人看到的内容消失，P4），编辑器保持打开并显示中性一行。每次创建前都按 draftKey 查找；查找失败或找到不同内容时不盲目创建，而是提交宏、保留本地副本，由后台同步解决（Publish 从不被拒绝）。查找失败时查看器显示加载失败并重试，不当作“没找到”。冲突是独立状态（tooltip “Newer version on Confluence” / “Someone published this diagram after your change. Open it to keep yours or theirs.”），打开编辑器时左下角的冲突提示用 Use my changes / Keep published / Not now（ADR-0013 5.9 C1、C2），提供副本时不覆盖正在输入的草稿。后台写回前重新读副本，副本已更新就不动它（superseded）。未绑定宏的备份 PNG 以找到的内容 id 命名，导出在宿主页按 draftKey 查找。探测证明缺 "Add attachments" 权限（E1）时同样提交并关闭，状态 Failed。其他 4xx（400、403、413、422、容器不存在的 404）是拒绝（E2）：不提交，编辑器保持打开，显示 Refused 提示 "Confluence didn't accept this version"（Copy code / Send feedback / Keep editing；草稿写不进去时改为 P3a）；后台遇到这类回答时状态 Refused，tooltip "Confluence didn't accept this version. Open the diagram to copy your changes or send feedback."，不再重试（ADR-0013 5.9 R1、R2）。Graph 编辑器没有代码面板，提示里没有 Copy code。byline 编辑器没有宏可提交：保持打开，显示发布 2 的中性一行。
- 每次 create 把 draftKey 写进宏配置和正文。带 draftKey、没有 id 的宏只在宿主页 custom content 中按 draftKey 查找（两种内容类型、跟随分页，取最新）；找到则正常渲染和编辑，下一次从页面编辑器 Publish 时回写 id（Bound）；byline 和未放置横幅把这类宏算作已放置（`AtlasPage.referencedCustomContentIds` 的 `draftkey:` 标记）；找不到时只有持有本地副本的作者浏览器渲染，其他人什么也看不到（P4）。
- 作者浏览器打开页面时在后台同步本地副本（每图每浏览器最多 5 分钟一次，无放弃上限）：create 先按 draftKey 查找，同内容视为已同步，不同内容为冲突；edit 只在 Confluence 版本仍等于基线时 PUT 下一版本，否则为冲突，保留副本、不覆盖。查看器标题旁显示状态图标（同步中旋转、未同步 cloud-arrow-up、E1 Failed），同步成功后图标消失、副本清除。新建图表的未同步和 E1 tooltip 写明只有作者看得到（E1 还写明补权限后在同一浏览器打开页面），编辑已有图表的不写（ADR-0013 5.6）。每次状态变化发 `diagram_sync_*` / `diagram_draft_key_bound` / `local_copy_write_failed` 事件。
- 失败探针在页面不可达时另读一次所在空间（`space_probe_status`），并记录 `page_created_at`、`auto_retry_attempt`、`auto_retry_scheduled`、真实 HTTP 状态。验证状态：单元测试覆盖；实时站点验证见 PR 证据。

**代码证据**：[src/model/ContentProvider/Persistence.ts:42](src/model/ContentProvider/Persistence.ts#L42)；[src/model/saveFailureDiagnosis.ts:307](src/model/saveFailureDiagnosis.ts#L307)；[src/model/sync/publishCommit.ts:1](src/model/sync/publishCommit.ts#L1)；[src/model/sync/editorFailedPublish.ts:1](src/model/sync/editorFailedPublish.ts#L1)；[src/model/sync/localCopy.ts:1](src/model/sync/localCopy.ts#L1)；[src/model/sync/draftKeyLookup.ts:1](src/model/sync/draftKeyLookup.ts#L1)；[src/model/sync/backgroundSync.ts:1](src/model/sync/backgroundSync.ts#L1)；[src/model/sync/viewerSync.ts:1](src/model/sync/viewerSync.ts#L1)；[src/components/SyncStatus/SyncStatusIcon.vue:1](src/components/SyncStatus/SyncStatusIcon.vue#L1)；[src/forge-graph-editor.ts:97](src/forge-graph-editor.ts#L97)；[src/forge-graph-viewer.ts:1](src/forge-graph-viewer.ts#L1)；[src/utils/syncFailedLine.ts:14](src/utils/syncFailedLine.ts#L14)；[src/utils/saveFailureNotice.ts:1](src/utils/saveFailureNotice.ts#L1)；[src/model/ApWrapper2.ts:432](src/model/ApWrapper2.ts#L432)；[src/forgeIndex.ts:1475](src/forgeIndex.ts#L1475)；[src/components/Editor/AsyncApiEditor/AsyncApiStudioEditor.tsx:83](src/components/Editor/AsyncApiEditor/AsyncApiStudioEditor.tsx#L83)；[src/components/DocumentList/DocumentList.vue:264](src/components/DocumentList/DocumentList.vue#L264)；[src/forge-asyncapi-embed-editor.ts:36](src/forge-asyncapi-embed-editor.ts#L36)。

<a id="f04"></a>
### F04 · 复制后的独立性 — `copy-independence`

**能力**：区分真正的原文编辑与复制宏后需要 fork/rebind 的编辑。

**交互面**：`inline-viewer` G；`editor` G；`fullscreen-editor` G。

**契约与边界**：原生配置可创建独立内容并回写 ID；查看器 Edit 模态框不能持久化重绑，因此同页复制等危险状态会拒绝该路径。跨页副本、孤儿和快照恢复态另有只读限制。 编辑器被 publishBlock 拦住时（同页副本、跨页副本），打开编辑器即在工具栏下显示一行安静说明：拦截原因 + "Your changes are kept in this browser."；本地草稿照常写入（`edit:<id>`）。悬停 Publish 的提示保留。**验证状态（本 PR）**：单元测试覆盖；Storybook 通过（1440、1728）；实站未复现（未找到能在编辑器里触发 publishBlock 的普通路径）。

**代码证据**：[src/forgeIndex.ts:912](src/forgeIndex.ts#L912)；[src/forgeIndex.ts:1289](src/forgeIndex.ts#L1289)；[src/components/Viewer/GenericViewer.vue:979](src/components/Viewer/GenericViewer.vue#L979)；[src/components/Header/Header.vue:56](src/components/Header/Header.vue#L56)。

<a id="f05"></a>
### F05 · 文字图表类型切换 — `diagram-type-switching`

**能力**：ZenUML、Mermaid、PlantUML、Markdown 的标签和独立源缓冲。

**交互面**：`editor` ●；`fullscreen-editor` ●。

**契约与边界**：保留每种类型的源缓冲及类型偏好；显式请求类型优先。OpenAPI 共用工作区，但保留独立入口并隐藏类型标签和模板。Graph 和 AsyncAPI 使用各自的编辑器。

**代码证据**：[src/model/Diagram/DiagramTypeConfig.ts:115](src/model/Diagram/DiagramTypeConfig.ts#L115)；[src/components/Header/Header.vue:144](src/components/Header/Header.vue#L144)；[src/components/Header/Header.vue:349](src/components/Header/Header.vue#L349)。

<a id="f06"></a>
### F06 · 源码编辑体验 — `code-authoring`

**能力**：CodeMirror 的撤销、折叠、缩进、换行、补全和类型特定输入规则。

**交互面**：`editor` ●；`fullscreen-editor` ●。

**契约与边界**：ZenUML completion、Mermaid language/linter/comment shortcut、PlantUML scaffold/paste normalization 有不同代码入口。Swagger/DrawIO/Studio 的原生编辑行为由各自壳和依赖提供，不能从 CodeMirror 的能力继承。

**PlantUML 固定首尾行**：`@startuml` / `@enduml` 不可改。改动只作用于正文内实际碰到的部分；写在固定行上的内容落到正文首/末的新行；移动行、缩进这类命令碰到固定行时忽略；输入法（keyCode 229）开始前先把光标移到正文的新行。验证：`src/components/Editor/extensions.spec.ts`；真实浏览器 `tests/ui-details/editor-plantuml-pinned-lines.spec.ts`（需手动运行，CI 不跑）。

**代码区跟随光标**：文字图表的代码区由 CodeMirror 自己滚动，粘贴、方向键、Ctrl+End 等移动光标后光标保持可见。验证：`tests/ui-details/editor-scroll.spec.ts`（真实浏览器，需手动运行，CI 不跑）。

**新图里粘贴整张 Mermaid 图**（`code-authoring × editor`）：新图（`isNew` 且没有 ID）的 Mermaid 代码仍是示例（含旧版示例和 byline 示例）时，粘贴多行、带图类型首行的 Mermaid 会在同一个事务里替换整篇，一次撤销回到示例；提示 "Your diagram replaced the example." 带 Undo，代码再有改动就收起；点 Undo 后焦点回到代码区（不拦 Tab），直接再贴仍然替换示例。时序图里贴 Mermaid 移到 Mermaid 页的提示同样如此；跳页后光标在贴入内容末尾，焦点在代码区。示例自动生成、用户没改过的标题随示例一起清掉（还在生成的那次作废），之后按空白新图处理；撤销时标题跟着回来，用户自己写的标题不动。示例改过、只贴几行、只有首行、已有的图、其他图种照旧插入。时序图不做。上报 `diagram_example_replaced` / `diagram_example_restored`。

**新图里粘贴整张 PlantUML 图**（`code-authoring × editor`）：同样的规则，条件是新图的正文仍是示例（含 byline 示例）或是空的 `@startuml`/`@enduml`，粘贴内容带 `@startuml` 行（Markdown 围栏内也算）。结果只有贴入的图，标记由固定首尾行承担，光标在正文末尾；空正文只去标记，不出提示、不上报替换。`macro_type` 为 `plantuml`。正文内的这类粘贴不计入 `plantuml_paste_normalized`，与之前一致。两个过滤器的顺序由 [Editor.spec.ts](src/components/Editor/Editor.spec.ts) 固定。

**新图的初始焦点**：新图打开后，或关掉模板库后，焦点在没有其他元素占用时落到代码区，仅限正文为空或 Mermaid 示例（这两种情况下直接粘贴不会接坏代码）。程序放的焦点不拦 Tab，直到用户点击代码区或按下其他键。代码区带 `aria-label="Diagram code"`。**验证状态**：单元测试与 Storybook；Confluence 实页已在 Chromium 上验证（粘贴为页面内合成事件），Firefox、Safari 实页未验证。

**代码证据**：[src/components/Editor/extensions.ts:126](src/components/Editor/extensions.ts#L126)；[src/components/Editor/extensions.ts:190](src/components/Editor/extensions.ts#L190)；[src/components/Editor/extensions.ts:237](src/components/Editor/extensions.ts#L237)；[src/components/Editor/extensions.ts:334](src/components/Editor/extensions.ts#L334)。

<a id="f07"></a>
### F07 · 编辑预览布局 — `preview-layout`

**能力**：源码与预览分栏、拖拽宽度、收起/恢复代码和 AI 侧栏。

**交互面**：`editor` ●；`fullscreen-editor` ●；`openapi-editor` ●。

**契约与边界**：文字编辑器和 Swagger 左下角的箭头可收起和恢复源码。错误栏最小化时，箭头位于红色警告按钮上方。打开 AI Chat 时隐藏 Swagger 源码，关闭后恢复之前的可见性，保留同一个编辑器实例。布局状态不改变持久化图表正文。**验证状态**：Diagramly 开发环境实测新建和编辑已有 OpenAPI 宏的源码收起、恢复及与警告按钮的布局。AI Chat 独立状态由组件测试覆盖。

**布局证据**：[src/components/Workspace.vue:123](src/components/Workspace.vue#L123)、[src/components/Workspace.vue:332](src/components/Workspace.vue#L332)、[src/components/Workspace.vue:351](src/components/Workspace.vue#L351)、[src/components/OpenApi/SwaggerPane.vue:43](src/components/OpenApi/SwaggerPane.vue#L43)。

**代码证据**：[src/components/Workspace.vue:35](src/components/Workspace.vue#L35)；[src/components/Workspace.vue:101](src/components/Workspace.vue#L101)；[src/components/Workspace.vue:168](src/components/Workspace.vue#L168)；[src/components/Workspace.vue:215](src/components/Workspace.vue#L215)。

<a id="f08"></a>
### F08 · Starter templates — `starter-templates`

**能力**：按当前文字类型选择模板替换当前源码。

**交互面**：`editor` ↗；`fullscreen-editor` ↗；`template-gallery` ●。

**契约与边界**：ZenUML/Mermaid/PlantUML 有模板；Markdown 不显示模板入口。新建、空白或未修改样例可按 cloud+type 自动展示一次；模板替换可由编辑器撤销。

**代码证据**：[src/components/Header/Header.vue:29](src/components/Header/Header.vue#L29)；[src/components/Header/Header.vue:268](src/components/Header/Header.vue#L268)；[src/components/Header/Header.vue:380](src/components/Header/Header.vue#L380)；[src/components/TemplateGallery/TemplateGallery.vue:18](src/components/TemplateGallery/TemplateGallery.vue#L18)；[src/model/Diagram/EditorTemplates.ts:3](src/model/Diagram/EditorTemplates.ts#L3)。

<a id="f09"></a>
### F09 · 标题与自动标题 — `titles`

**能力**：手工标题、清空、建议生成、关闭建议及保存约束。

**交互面**：`editor` G；`fullscreen-editor` G；`graph-editor` G；`openapi-editor` G。

**契约与边界**：文字/Graph 使用的 useAutoTitle 将 available 固定为 true，不靠远端开关；自动请求仍受内容、手动编辑和请求状态约束。新图打开时是示例代码，按示例自动生成的标题在代码不再是示例后会重新生成一次；手填、按钮生成、恢复或已发布的标题不会被替换。缺标题不再阻止 Publish（ADR-0013 G3）：文字编辑器按内容自动命名（`autoTitleFromCode`，无内容时 "Untitled diagram"），Graph 的 ensureTitle 生成不了标题时同样用 "Untitled diagram"，不再等待；OpenAPI 的标题与规范 info.title 同步。改标题时仅替换对应源码，保留 YAML 注释和 JSON 格式。无法安全写回时提示并保留原文。并非所有格式都使用同一标题输入组件。

**端到端覆盖**：`titles × editor` 由 [auto-title.spec.ts](tests/e2e-tests/tests/fullscreen/auto-title.spec.ts) 断言示例标题被替换、手填标题保留（标题服务用固定返回）。其余三个交互面没有端到端覆盖。

**代码证据**：[src/composables/useAutoTitle.ts:13](src/composables/useAutoTitle.ts#L13)；[src/components/Header/DiagramTitleInput.vue:1](src/components/Header/DiagramTitleInput.vue#L1)；[src/components/Header/DiagramTitleInput.vue:113](src/components/Header/DiagramTitleInput.vue#L113)；[src/components/Header/Header.vue:182](src/components/Header/Header.vue#L182)；[src/components/DrawIoExtension/DrawIoExtension.vue:120](src/components/DrawIoExtension/DrawIoExtension.vue#L120)；[src/components/OpenApi/OpenApiTitle.vue:44](src/components/OpenApi/OpenApiTitle.vue#L44)；[src/utils/openapi/updateOpenApiTitle.ts:175](src/utils/openapi/updateOpenApiTitle.ts#L175)。

<a id="f10"></a>
### F10 · 查看器内重命名 — `inline-rename`

**能力**：在原页面内直接修改已保存图表标题。

**交互面**：`inline-viewer` G；`external-agent` G；`page-editor-preview` G。

**契约与边界**：UI 只针对已认证、真实可编辑的 ZenUML/Mermaid custom content；嵌入、复制、恢复、缓存、加载失败和 fullscreen 不提供该 UI。Enter/blur 保存、Escape 取消。外部 Agent 的 title 更新走独立写工具权限。 PEP 仅 isEditing、无 configuring/inserting 的分支不会被 isDisplayMode 排除；记录该条件接线，不把它等同于已验证宿主可交互。

**代码证据**：[src/components/Viewer/GenericViewer.vue:58](src/components/Viewer/GenericViewer.vue#L58)；[src/components/Viewer/GenericViewer.vue:1009](src/components/Viewer/GenericViewer.vue#L1009)；[functions/agent-link/oauth/headlessTools.ts:226](functions/agent-link/oauth/headlessTools.ts#L226)。

<a id="f11"></a>
### F11 · 未发布草稿保存 — `unsaved-drafts`

**能力**：保存编辑中的本地正文、标题和模式缓冲。

**改动复核中的草稿** 由 [Header](src/components/Header/Header.vue#L278) 在确认放弃时先更新。部分放弃后立即保留其余类型的内容及尚未发布的标题。全部放弃时清理本窗口的待写入内容和对应草稿。更新失败时保留编辑并显示错误。草稿重开与失败路径尚无新增现场断言。

**交互面**：`editor` A；`fullscreen-editor` A；`graph-editor` A；`openapi-editor` A；`embed-picker` A。

**契约与边界**：文字/Graph/OpenAPI 使用按 cloud 等身份限定的 draftStore；发布成功后清除已提交的草稿。文字图表和 OpenAPI 在关闭前同步保存晚到的修改，标记为 editedDuringPublish。草稿不再按 30 天过期删除（ADR-0013 P5：草稿可能是唯一副本，被付费墙挡住的作者到不了 Publish）。键盘输入时草稿写不进去，编辑器提示一次（P3；开关打开时为 ADR-0013 5.9 P3b 的持续提示 "This browser isn't keeping a backup"，Publish / Copy code / Dismiss；开关关闭时不提示）。草稿记录基线版本（`baseVersion`）；打开编辑器时只丢弃与已加载内容相同的草稿，不再因为“比已保存版本旧”而删除；基线早于当前版本时标记冲突，保留并通过恢复横幅提供（ADR-0013 G2）。Publish 后未同步的本地副本不是 draftStore 草稿，存在 `zenuml.sync.*`，永不过期（P5），包括被付费墙挡住的作者。Graph 的 Diagram/Board 分别保存。通用 Embed 只看到关闭时保存选中 ID；AsyncAPI 单一 localStorage document 缓冲不属于这套草稿恢复契约。

**代码证据**：[src/utils/draftStore.ts:17](src/utils/draftStore.ts#L17)；[src/utils/draftStore.ts:65](src/utils/draftStore.ts#L65)；[src/components/Header/Header.vue:420](src/components/Header/Header.vue#L420)；[src/components/Header/Header.vue:736](src/components/Header/Header.vue#L736)；[src/components/DrawIoExtension/ForgeGraphEditor.vue:115](src/components/DrawIoExtension/ForgeGraphEditor.vue#L115)；[src/components/DocumentList/DocumentList.vue:212](src/components/DocumentList/DocumentList.vue#L212)。

<a id="f12"></a>
### F12 · 恢复未发布草稿 — `draft-recovery`

**能力**：重新打开后选择 Restore、Discard 或 Not now。

**交互面**：`editor` G；`fullscreen-editor` G；`graph-editor` G；`openapi-editor` G。

**契约与边界**：恢复提示保留 Not now 的草稿；Graph 要将模式对应草稿恢复到 iframe。冲突草稿（`local-first-sync-enabled` 打开时）用 ADR-0013 5.9 C2 的提示：按钮 Use my changes（= Restore）/ Keep published（= Discard）/ Not now，事件同普通横幅（带 `is_conflict`）；普通草稿仍是 Restore / Discard / Not now。不能把 Embed 的一次本地保存或 Studio 的共享缓冲记为完整重开恢复。 文字图表和 OpenAPI 的发布中修改只要与已保存内容不同，即使草稿时间早于服务器写入时间，也可在重开后恢复。

**代码证据**：[src/utils/restoreDraftBanner.ts:76](src/utils/restoreDraftBanner.ts#L76)；[src/components/Header/Header.vue:444](src/components/Header/Header.vue#L444)；[src/components/Header/Header.vue:635](src/components/Header/Header.vue#L635)；[src/components/DrawIoExtension/ForgeGraphEditor.vue:379](src/components/DrawIoExtension/ForgeGraphEditor.vue#L379)。

<a id="f13"></a>
### F13 · 关闭保护与刷盘 — `close-protection`

**能力**：关闭编辑壳时处理未发布变更和草稿。

**改动复核与关闭保护** 各自处理显式放弃与宿主关闭。关闭编辑器时沿用原有草稿保护。`sequence-edit:7` 只覆盖复核流程。

**交互面**：`editor` A；`fullscreen-editor` A；`graph-editor` G；`openapi-editor` A；`embed-picker` G。

**契约与边界**：文字/Swagger 在宿主关闭链路刷盘并记录结果。文字 Header 没有可见 Exit 按钮；没有调用方的 "All changes will be lost!" / "Discard Changes" 对话框（原 `src/utils/modalService.ts`）已删除，`tests/unit/noDiscardChangesDialog.spec.ts` 防止它回来（ADR-0013 P3：关闭只保留草稿，不让作者丢弃工作）。Graph/Embed 的关闭保护按各自 bridge 流程判断。

**代码证据**：[src/components/Header/Header.vue:1](src/components/Header/Header.vue#L1)；[src/components/Header/Header.vue:453](src/components/Header/Header.vue#L453)；[src/forgeIndex.ts:1585](src/forgeIndex.ts#L1585)；[src/components/Header/Header.vue:698](src/components/Header/Header.vue#L698)；[src/components/DocumentList/DocumentList.vue:205](src/components/DocumentList/DocumentList.vue#L205)。

<a id="f14"></a>
### F14 · 语法诊断 — `syntax-validation`

**能力**：检查当前源版本并展示对应错误，避免旧诊断覆盖新输入。

**交互面**：`editor` ●；`fullscreen-editor` ●；`openapi-editor` ●；`syntax-error-panel` ●；`external-agent` G。

**契约与边界**：ZenUML/Mermaid/PlantUML 有防抖验证；Markdown 跳过整篇语法错误判定。OpenAPI 仅展示当前修订的规范检查结果。错误栏默认显示行号和摘要，点击可展开完整错误。最小化后不占底部空间，浏览器记住选择直到用户主动展开。Copy error 复制错误详情，Copy for AI 额外包含提示词及完整源码。**验证状态**：新版 Mermaid 摘要和最小化已在 Storybook 观察，复制内容和失败提示有组件测试。详见 [src/components/SyntaxErrorBox.vue:12](src/components/SyntaxErrorBox.vue#L12)、[src/features/autoRepair/preferences.ts:17](src/features/autoRepair/preferences.ts#L17)、[src/forge-swagger-editor.ts:81](src/forge-swagger-editor.ts#L81)。外部 MCP 的检查深度因格式不同，Graph/AsyncAPI 等 pass-through 不是完整语义验证。

**残缺 ZenUML 源码（Core 4.15.3）**：编辑器在输入停顿时解析尚未写完的源码。Core 4.13.1 的解析器遇到 `<< A{newnew` 这类文字会耗尽内存，使标签页崩溃；4.15.3 返回语法错误，编辑可以继续。[parser.malformed.spec.ts](src/utils/sequence/parser.malformed.spec.ts#L1) 在有内存上限的子进程里固定 5 种触发写法。编辑器会自动补右括号：其中 2 种在键入途中就会触发，另外 3 种要删掉自动补上的 `}` 才触发。**验证状态**：在 Storybook 的真实编辑器里逐字键入这 5 种写法，4.13.1 全部崩溃，4.15.3 显示错误标记，改正后图恢复。

**代码证据**：[src/components/Editor/Editor.vue:50](src/components/Editor/Editor.vue#L50)；[src/forge-swagger-editor.ts:81](src/forge-swagger-editor.ts#L81)；[src/components/SyntaxErrorBox.vue:40](src/components/SyntaxErrorBox.vue#L40)；[functions/agent-link/parseDsl.ts:13](functions/agent-link/parseDsl.ts#L13)；[functions/agent-link/parseDsl.ts:69](functions/agent-link/parseDsl.ts#L69)。

<a id="f15"></a>
### F15 · 异种 DSL 纠正 — `dialect-detection`

**能力**：粘贴 Mermaid/PlantUML 到 ZenUML 时提供准确的类型切换。

**交互面**：`editor` G；`fullscreen-editor` G；`syntax-error-panel` G。

**契约与边界**：迁移原文到匹配标签并清除旧错误；关闭提示只针对当前精确源文本。它不是任意格式的自动语义转换。 目标标签已有作者内容时，切换把源码追加在原内容下方（空行分隔），不再静默覆盖；目标为空、为新宏的示例种子（`Example.Mermaid`/`Example.PlantUml`）或已是同一源码时直接写入。**验证状态（本 PR）**：单元测试覆盖；Lite `pr-1432` 环境实测通过（1440，2026-12-05）。

**代码证据**：[src/components/ForeignDialectHint.vue:76](src/components/ForeignDialectHint.vue#L76)；[src/components/ForeignDialectHint.vue:122](src/components/ForeignDialectHint.vue#L122)；[src/components/Workspace.vue:73](src/components/Workspace.vue#L73)；[src/components/ForeignDialectHint.vue:129](src/components/ForeignDialectHint.vue#L129)。

<a id="f16"></a>
### F16 · AI 语法修复 — `ai-repair`

**能力**：持续语法错误触发 AI 修复，并让用户审阅和应用结果。

**交互面**：`editor` G；`fullscreen-editor` G；`openapi-editor` G；`syntax-error-panel` ↗；`ai-repair-dialog` ●。

**契约与边界**：ZenUML、Mermaid、PlantUML 和 OpenAPI 共用 `ai-repair-enabled`。错误持续后可以手动请求。粘贴至少 10 行或 500 个字符且自动修复偏好开启时，当前版本最多自动请求一次。偏好默认关闭：用户没有在这个浏览器里打开过 Auto repair，粘贴不会发出请求；在展开的错误栏切换，打开后只影响之后的粘贴。最小化时隐藏空闲操作，保留修复进度、结果和撤销。Cancel 只取消本次请求。请求会向现有修复服务发送当前源码和错误。错误栏直接启动修复，AI Chat 仍有独立入口。Graph、Markdown 和 AsyncAPI Studio 不接入。 OpenAPI 应用修复后[重新计算 Ace 高度和可见行](src/utils/openapi/editorSource.ts#L43)。如果读者已滚离光标位置，且调整后光标仍在屏外，保留当前阅读位置。

失败后可点 Retry 重试，或点 Dismiss 恢复原有 AI Repair 入口，最小化时仅保留错误图标。同一次粘贴不会再次自动请求。关闭失败提示单独记录为 `ai_repair_failure_dismissed`。候选校验和渲染成功后，在错误栏上方展示缩略图，保留主图。自动提醒持续显示，关闭后悬停 Preview 可临时查看小图，点击 Preview 直接打开大图。放大预览和双栏差异可双向切换。双栏右侧标记各处改动，短代码的标记与行对齐，长代码支持点击定位和拖动滚动。关闭保留建议，Dismiss 放弃建议，Apply fix 才写回。应用后可撤销，发布另行操作。继续编辑、切换图表类型或更换文档会丢弃过期结果。**验证状态**：Storybook 已验证 Mermaid 和 Sequence 缩略图、放大和双向切换。Diagramly 开发隧道实测已有 Sequence 宏的手动修复、十行粘贴自动修复、最小化、应用和撤销。Mixpanel 开发事件已核对会话关联。单元测试覆盖提醒保留、悬停、点击入口、编辑冲突和迟到响应。其他图种及 Staging 仍需实测。

**代码证据**：[src/components/Editor/Editor.vue:84](src/components/Editor/Editor.vue#L84)、[src/forge-swagger-editor.ts:444](src/forge-swagger-editor.ts#L444)、[src/features/autoRepair/session.ts:128](src/features/autoRepair/session.ts#L128)、[src/features/autoRepair/RepairSuggestion.vue:21](src/features/autoRepair/RepairSuggestion.vue#L21)、[src/components/CodeDiff/CodeDiff.vue:29](src/components/CodeDiff/CodeDiff.vue#L29)、[src/components/SyntaxErrorBox.vue:32](src/components/SyntaxErrorBox.vue#L32)。

<a id="f17"></a>
### F17 · AI 修改宏内容 — `ai-chat`

**能力**：给当前宏的适用源内容（图表源码或 OpenAPI 规范）和指令，接收修改并应用到编辑器。

**交互面**：`editor` G；`fullscreen-editor` G；`openapi-editor` G；`ai-chat-panel` ●。

**契约与边界**：文字编辑器和 OpenAPI 共用 Vue 工作区和 AI Chat 侧栏；支持 ZenUML/Mermaid/PlantUML/OpenAPI。绑定远端 Diagramly 文档、轮询、取消、超时和错误处理，与普通 Publish 分开；开关代码存在不代表某租户已开启。 应用失败时显示固定文案 "AI Chat couldn't make this change. Try again."，不显示原始报错；遥测只记分类后的 failure_phase / failure_reason（原有测试禁止把原始报错写进事件）。**验证状态（本 PR）**：单元测试覆盖；Storybook 通过；实站未验证（需要 AI Chat 失败）。

**代码证据**：[src/components/Header/Header.vue:207](src/components/Header/Header.vue#L207)；[src/components/Workspace.vue:168](src/components/Workspace.vue#L168)；[src/components/Workspace.vue:19](src/components/Workspace.vue#L19)；[src/services/GenerateService.ts:103](src/services/GenerateService.ts#L103)；[src/services/AIChatSessionService.ts:177](src/services/AIChatSessionService.ts#L177)；[src/components/AIChat/aiChatPrototype.ts:47](src/components/AIChat/aiChatPrototype.ts#L47)。

<a id="f18"></a>
### F18 · AI 变更审阅与撤销 — `ai-change-history`

**能力**：审阅 AI 差异、撤销应用、查看/恢复 AI 侧版本。

**交互面**：`editor` G；`fullscreen-editor` G；`ai-chat-panel` ●；`openapi-editor` G。

**契约与边界**：Chat 自动应用结果后提供差异和 undo/restore；它使用远端 AI 版本存储，不是 Confluence 全部版本历史。查看 Confluence 中已发布的宏版本见 [F83](#f83)。恢复失败时显示固定文案 "AI Chat couldn't restore this version. Try again."，不显示原始报错。**验证状态（本 PR）**：单元测试覆盖；实站未验证（需要恢复失败）。

**代码证据**：[src/components/AIChat/AIChatPanel.vue:243](src/components/AIChat/AIChatPanel.vue#L243)；[src/components/AIChat/AIChatPanel.vue:912](src/components/AIChat/AIChatPanel.vue#L912)；[src/components/AIChat/AIChatPanel.vue:1001](src/components/AIChat/AIChatPanel.vue#L1001)；[src/components/Workspace.vue:19](src/components/Workspace.vue#L19)。

<a id="f19"></a>
### F19 · API 规范编辑 — `api-spec-authoring`

**能力**：Swagger 与 AsyncAPI Studio 的专门加载、编辑和保存。

**交互面**：`openapi-editor` ●；`asyncapi-editor` ●；`api-document-viewer` G；`api-dashboard` ↗。

**契约与边界**：Swagger 在共享工作区中保留 Ace 源码编辑和 API 预览，加载文档后再挂载，校验和 AI 修复使用当前规范；Studio 通过共享 document 缓冲与轮询衔接 Monaco，并在保存前刷新待处理改动。已有文档加载失败时拒绝把占位内容当成可保存的原文。

**代码证据**：[src/forge-swagger-editor.ts:81](src/forge-swagger-editor.ts#L81)；[src/components/OpenApi/SwaggerPane.vue:49](src/components/OpenApi/SwaggerPane.vue#L49)；[src/components/Editor/AsyncApiEditor/AsyncApiStudioEditor.tsx:49](src/components/Editor/AsyncApiEditor/AsyncApiStudioEditor.tsx#L49)；[src/components/Editor/AsyncApiEditor/AsyncApiStudioEditor.tsx:83](src/components/Editor/AsyncApiEditor/AsyncApiStudioEditor.tsx#L83)；[src/forge-asyncapi-editor.ts:126](src/forge-asyncapi-editor.ts#L126)；[src/forge-asyncapi-viewer.ts:117](src/forge-asyncapi-viewer.ts#L117)。

**验证状态**：Lite 开发版 3.42.0 实测五种编辑器的新建、预览、发布、关闭后恢复草稿及再次发布重开。OpenAPI 另验标题格式保留、发布期间晚到的修改和长文档应用修复后的可见范围。上述结果不代表其他变体或 Staging 已通过。

<a id="f20"></a>
### F20 · Graph / Board 工作模式 — `graph-board-mode`

**能力**：分别保留 Diagram 与 Board 文档，并保存发布模式。

**交互面**：`graph-editor` ●；`inline-viewer` G；`fullscreen-viewer` G；`embedded-viewer` G。

**契约与边界**：切换模式前刷盘并恢复目标草稿；Board 使用 sketch UI。普通 Graph 查看器按发布 mode 选择 XML，空/损坏 Board 不借用 Diagram 内容。嵌入路径先传 effectiveDoc.graphXml，renderer 又优先取 graphXml prop；它可以绕过 published-mode resolver，所以不能把普通查看器的模式隔离保证直接沿用到 Embed。此源码不一致需要专门覆盖。

**代码证据**：[src/components/DrawIoExtension/ForgeGraphEditor.vue:173](src/components/DrawIoExtension/ForgeGraphEditor.vue#L173)；[src/forge-graph-editor.ts:66](src/forge-graph-editor.ts#L66)；[src/utils/graph/graphEditorMode.ts:38](src/utils/graph/graphEditorMode.ts#L38)；[src/utils/graph/boardDocument.ts:68](src/utils/graph/boardDocument.ts#L68)；[src/components/Viewer/ForgeGraphViewer.vue:97](src/components/Viewer/ForgeGraphViewer.vue#L97)；[src/components/Viewer/ForgeEmbedViewer.vue:15](src/components/Viewer/ForgeEmbedViewer.vue#L15)；[src/components/Viewer/ForgeGraphViewerEmbed.vue:73](src/components/Viewer/ForgeGraphViewerEmbed.vue#L73)。

<a id="f21"></a>
### F21 · Graph 多页文档 — `graph-multipage`

**能力**：保存完整 mxfile，并在查看器中切换图页。

**交互面**：`graph-editor` ●；`inline-viewer` G；`fullscreen-viewer` G；`embedded-viewer` G。

**契约与边界**：多页保存保留全部 pages；pageCount>1 时展示图页导航，通用 Graph 和 embedded Graph 各有独立渲染路径。

**代码证据**：[src/components/DrawIoExtension/ForgeGraphEditor.vue:328](src/components/DrawIoExtension/ForgeGraphEditor.vue#L328)；[src/components/Viewer/ForgeGraphViewer.vue:25](src/components/Viewer/ForgeGraphViewer.vue#L25)；[src/components/Viewer/ForgeGraphViewerEmbed.vue:11](src/components/Viewer/ForgeGraphViewerEmbed.vue#L11)。

<a id="f22"></a>
### F22 · 宏内容渲染 — `rendering`

**能力**：呈现宏的已存或当前编辑内容；依类型显示图表、API 规范、Markdown 文档或引用内容。

**交互面**：`inline-viewer` ●；`page-editor-preview` ●；`editor` ●；`fullscreen-editor` ●；`fullscreen-viewer` ●；`graph-editor` ●；`openapi-editor` ●；`asyncapi-editor` ●；`api-document-viewer` ●；`embedded-viewer` ●；`embed-picker` ●；`asyncapi-embed-picker` ●；`mcp-app-view` ●；`byline-activation` ●。

**契约与边界**：DiagramPortal 分发 ZenUML/Mermaid/PlantUML/Markdown，Graph、OpenAPI、AsyncAPI 和 Embed 有独立宿主。不同宿主的工具栏、交互和支持格式不相同；MCP Apps 不支持 AsyncAPI/Markdown/Embed。PlantUML 可走浏览器或公共服务，并有回退。AsyncAPI 宏的查看器（`@asyncapi/react-component` ESM，经 `openapi-sampler` 的 `module` 入口引入 `fast-xml-parser`）随 AsyncAPI、Lite、Full 三个变体打包（ADR-0005，`vite.config.mjs` 的 AsyncAPI runtime 变体判断）。**覆盖缺口**：`rendering` × `inline-viewer` 的已登记 E2E 中，渲染 AsyncAPI 宏的只有 `asyncapi/macro-create-edit.spec.ts`，它只跑 `@variant:asyncapi`；PR 流水线只部署 Lite，所以 PR 选中这一对时不会渲染 AsyncAPI 宏。改动只影响 AsyncAPI 查看器依赖时，PR 的 E2E 不能证明 AsyncAPI 渲染，需另做现场验证；Lite 的 AsyncAPI 渲染用例尚未建立。单元测试 `src/components/Viewer/apiDescriptionMarkdown.spec.ts` 用两个查看器真实依赖渲染同一段描述，固定净化后保留和删除的内容；它不是浏览器证据。**版本约束**：lockfile 把 swagger-ui 依赖的 `immutable` 留在 3.8.2。从 3.8.3 起它的 `toJS()` 丢弃名为 `constructor` 的键，OpenAPI 查看器会不显示同名字段和同名 schema，也没有提示；4.x 和 5.x 的对应版本行为相同。同一个 spec 文件用 OpenAPI 2.0、3.0、3.1 各查一次，升级后会失败。 **Mermaid 12.4.1（本 PR）**：Mermaid 从 11.17.2 升到 12.4.1。站点配置 `MERMAID_CONFIG` 固定 `layout: 'dagre'` 和各图种的 classic look（12 的默认是 elk 和 neo）；MCP 视图原先自己 `initialize` 只传 `securityLevel`，在 12 下会落到 elk/neo，现在用同一个 `MERMAID_CONFIG` 加 `securityLevel: 'strict'`，因此 MCP 视图的 Mermaid 主题也从 Mermaid 默认变成与宏一致的 `neutral`。本地补丁 `patches/mermaid@12.4.1.patch` 有两处修复，同时改生产查看器用的 `mermaid.esm.min` 和 `import 'mermaid'` 用的 `mermaid.core`：一是非 Latin1 标签的 `data-points` 编码（`btoa` 崩溃，上游 #8251）；二是 12.1 起曲线连线的标签离线（上游 PR #9076，发布后移除，见 `patches/README.md`）。**验证状态（本 PR）**：单元测试覆盖两处补丁（两种构建各跑一遍）；Storybook `Viewer/MermaidEdgeLabelOnCurve` 在未打补丁的 12.4.1 上复现（标签离线 9 单位）、打补丁后通过；103 张抽样客户图结构比对相对 11.17.2 为 0 坏、0 布局变化；各交互面的现场结果见 PR 的回归矩阵。

**ZenUML Core 4.15.3**：从 4.13.1 升级，影响全部绘制 ZenUML 的界面以及 Mermaid 的 `zenuml` 图。画法有变的写法：单独一行的 `return` 不再吞掉下一行；`return A->B: msg` 和 `return A: msg` 画成一条返回；`X.read(in)` 画成一条消息；`ref` 或嵌套自调用之后，创建的方框与箭头对齐。版本历史预览和 Mermaid `zenuml` 用 `renderToSvg`，页面和编辑器用 HTML 渲染，两条路径要分别核对。**验证状态**：Storybook 里 38 份合成图在页面、全屏、编辑器、版本历史和 PNG 导出上与 4.13.1 对照，节点和连接只在上述写法上不同；深色主题的颜色不变。

**ZenUML Core 4.17.5**：从 4.15.3 升级，影响全部绘制 ZenUML 的界面以及 Mermaid 的 `zenuml` 图。外观有意改变（事业部 2026-12-27 接受）：图标题和片段头改为左上角的小标签（45 度切角），`ref` 头加图标；没有标题的图少一条横线。布局：自调用标签不再压到生命线或边框，长标签换行（与下一参与者的间距最多撑到 240px），因此部分已有的图变宽或变高；重复 `new X()` 的 «create» 箭头不再停在空白处；被缩小显示的图下方不再多出可滚动空白；打开标签不修改就离开，不再改写 DSL。版本历史预览和 Mermaid `zenuml` 走 `renderToSvg`，页面、全屏和编辑器走 HTML 渲染，两条路径分别核对；钉的元素锚点（[F84](#f84)）和深色 PNG 底色读 Core 的 DOM 类名。

**Mermaid 时序图的空行（WebKit）**：标签里的空行（`<br/><br/>`、末尾 `<br/>`）在 WebKit 量出 0 x 0，只有空格的行在所有引擎都量出 0 x 0，Mermaid 12.4.1 因此报 `svg element not in render tree`，整张图不显示。`patches/mermaid@12.4.1.patch` 在这种情况下改用全角空格量行高，两份构建（查看器和编辑器预览的 `mermaid.esm.min`、MCP 视图的 `mermaid.core`）都改；画出的文字不变，[F78](#f78) 的逐行比对不受影响。真正没有布局时仍报同一个错，`Mermaid.vue` 的等待重试不变。升级到 Mermaid 13 后删除（见 `patches/README.md`）。**验证**：`pnpm test:mermaid-engines` 在 WebKit 和 Chromium 里渲染真实组件和两份构建，由 `E2E: Viewer preview` 作业运行；它是仓库里唯一的 WebKit 测试，不经过 Confluence，不能证明 Safari 里的 Forge iframe。

**Mermaid 模块的完整性**：构建把每个 Mermaid 模块的 SHA-384 写进 `index.html` 的 import map（[scripts/build/mermaid-integrity.mjs](scripts/build/mermaid-integrity.mjs)）。没有哈希时，Firefox 会把正文前就断线的压缩响应当成完整的空模块，之后同一 iframe 的 Mermaid 都画不出；有哈希时浏览器拒收。`loadMermaid` 的重试能否重新下载取决于 Firefox 版本：161 和 162 会重新下载并画出；148 记住失败的加载，不再下载，该 iframe 的 Mermaid 仍画不出，结果与没有哈希时相同；中间版本未实测。哈希与线上文件不一致时，所有浏览器都画不出 Mermaid。残缺副本进了 HTTP 缓存，或浏览器记住了失败的加载时，同一地址再导入没有用（云端 Firefox、Chromium 复现，Mac Safari 26.5 和 Chrome 159 本机复现）。构建因此把同一套 Mermaid 运行文件放两份（`vendor/mermaid/` 和 `vendor/mermaid-retry/`，[mermaidDirs.mjs](src/utils/mermaid/mermaidDirs.mjs)），都带哈希；`loadMermaid` 的重试换到第二份，画图、解析和语法校验时的延迟模块失败也换到第二份再做一次（[withMermaid.ts](src/utils/mermaid/withMermaid.ts)）。不读报错里的地址，不按浏览器区分；每页最多换一次，语法错误不触发。代价是包里多一份运行文件（约 5.7 MB、110 个）。没有接的路径：源码定位（inline edit 的 source map）。Mermaid 模块失败时 `viewer_load_failed` 报固定文字、模块文件名和下载情况，不报完整地址（[moduleFailure.ts](src/utils/mermaid/moduleFailure.ts)）；这些值能说明模块是空的，不能说明为什么空。**验证状态**：`pnpm test:mermaid-engines` 在 Chromium、WebKit、Firefox 里通过；官方 Firefox 161 和 162 本地断线实测。线上读者遇到的原因未证实。

**首次看图的下载顺序**：页面里的 ZenUML/Mermaid/PlantUML/Markdown 宏轮到绘制时，查看器外壳和图的内容同时下载，不再等内容取完。宏参数里没有图种，所以外壳下完而内容还没到时，接着按最常见的 Mermaid 下载其核心；内容先到就按真实图种加载。内容已缓存时图种已知，只有 Mermaid 才下载 Mermaid。屏幕外的宏仍等视口门槛放行后才下载。编辑器、全屏、Graph、OpenAPI、AsyncAPI、Embed 不走这条路径。提前下载失败不影响显示，绘制时会再次加载并由原路径上报。**验证状态**：单元测试 `src/forgeIndex.parallelDownload.spec.ts`；另用真实 Lite 构建在本地浏览器测过首次看图、一页多图和下载失败，未在 Confluence 里验证。

**代码证据**：[src/components/DiagramPortal.vue:1](src/components/DiagramPortal.vue#L1)；[src/components/Workspace.vue:45](src/components/Workspace.vue#L45)；[src/forgeIndex.ts:1075](src/forgeIndex.ts#L1075)；[src/model/Diagram/DiagramTypeConfig.ts:121](src/model/Diagram/DiagramTypeConfig.ts#L121)；[src/utils/plantuml/renderer.ts:3](src/utils/plantuml/renderer.ts#L3)；[src/mcp-app-view.ts:252](src/mcp-app-view.ts#L252)；[src/mcp-app-view.ts:368](src/mcp-app-view.ts#L368)；[src/utils/mermaid/mermaidConfig.ts:24](src/utils/mermaid/mermaidConfig.ts#L24)；[patches/README.md:1](patches/README.md#L1)。

**Mermaid 画不出时的说明**（`inline-viewer`、`embedded-viewer`、`fullscreen-viewer`）：阅读端渲染失败时不再留空框，显示 "This diagram can't be shown" 和原因：语法错误带行号（与编辑器同一解析，[renderFailure.ts](src/utils/mermaid/renderFailure.ts)），超过 500 条连线说明图过大，其他错误只说画不出；后半句指向能编辑页面的人；全屏查看没有 Edit 按钮，改为先关闭全屏、再在页面上点 Edit。编辑器不显示该说明，发布不受影响。时序图和 PlantUML 不走这条路径。见 [Mermaid.vue](src/components/Mermaid.vue)、[MermaidRenderNotice.vue](src/components/Viewer/MermaidRenderNotice.vue)。**验证状态**：单元测试与 Storybook；Confluence 实页结果见本 PR 的回归矩阵。

<a id="f23"></a>
### F23 · 缩放、适配与平移 — `viewport-controls`

**能力**：按渲染器控制画布尺寸和浏览方式。

**交互面**：`inline-viewer` G；`page-editor-preview` G；`editor` G；`fullscreen-editor` G；`fullscreen-viewer` G；`graph-editor` ●；`embedded-viewer` G。

**契约与边界**：SVG/transform/mxGraph 使用不同实现。`inline-viewer` 中普通滚轮滚动页面，Ctrl/Cmd-wheel 或触控板捏合在指针处缩放；`fullscreen-viewer` 与编辑器预览中普通滚轮在指针处缩放，Shift 或横向滚轮平移。缩放范围从打开尺寸到原始尺寸（1:1），平移时图边不进入框内；拖动 Sequence 不选中文字。支持适配宽/高与拖动。导出采集可禁用交互。embedded Graph 有图页导航，但没有普通 Graph 的同等自定义 viewport 控件。内联标题栏在移走 Edit、Refined、Fullscreen 后仍超出宏宽时，zoom 按钮移入 More（Zoom in／Zoom out，点击后菜单保持打开），行内的 zoom 组隐藏（#1600 round 4）。

**代码证据**：[src/components/Viewer/DiagramViewport.vue:1](src/components/Viewer/DiagramViewport.vue#L1)；[src/components/Viewer/DiagramViewport.vue:95](src/components/Viewer/DiagramViewport.vue#L95)；[src/components/Viewer/DiagramTransformViewport.vue:1](src/components/Viewer/DiagramTransformViewport.vue#L1)；[src/components/Viewer/ForgeGraphViewer.vue:234](src/components/Viewer/ForgeGraphViewer.vue#L234)；[src/components/Viewer/ForgeGraphViewerEmbed.vue:1](src/components/Viewer/ForgeGraphViewerEmbed.vue#L1)；[src/components/Viewer/ForgeEmbedViewer.vue:12](src/components/Viewer/ForgeEmbedViewer.vue#L12)；[src/components/Viewer/GenericViewer.vue:12](src/components/Viewer/GenericViewer.vue#L12)。

<a id="f24"></a>
### F24 · ZenUML 图上交互 — `zenuml-inline-interaction`

**能力**：主题与参与者文字的图上编辑/变更回传。

**交互面**：`inline-viewer` G；`page-editor-preview` G；`editor` G；`fullscreen-editor` G；`fullscreen-viewer` G；`embedded-viewer` G。

**契约与边界**：主题按浏览器或内容保存偏好；参与者变更通过 onContentChange 更新内容。readOnly 分支移除变更回调，因此预制只读预览不具备同一编辑契约。 通用文字 Embed 没有统一传 readOnly，仍可保留 onContentChange 接线；这不是已经验证跨引用写回安全的保证。

**代码证据**：[src/components/Sequence.vue:53](src/components/Sequence.vue#L53)；[src/components/Sequence.vue:135](src/components/Sequence.vue#L135)；[src/components/Sequence.vue:191](src/components/Sequence.vue#L191)；[src/components/Viewer/ForgeEmbedViewer.vue:12](src/components/Viewer/ForgeEmbedViewer.vue#L12)；[src/components/Viewer/GenericViewer.vue:12](src/components/Viewer/GenericViewer.vue#L12)。

<a id="f25"></a>
### F25 · Markdown 文档 — `markdown-documents`

**能力**：GFM 文档、Mermaid fenced blocks、链接与局部渲染错误。

**交互面**：`editor` ●；`fullscreen-editor` ●；`inline-viewer` ●；`fullscreen-viewer` ●；`embedded-viewer` ●；`page-editor-preview` G。

**契约与边界**：HTML 经过安全处理，链接新窗口打开；单个图块失败保留源文及其他文档内容。Markdown 不继承整篇 AI Chat、Starter templates 或 AI Repair。

**代码证据**：[src/utils/markdown/renderMarkdown.tsx:24](src/utils/markdown/renderMarkdown.tsx#L24)；[src/components/Markdown.vue:1](src/components/Markdown.vue#L1)；[src/model/Diagram/DiagramTypeConfig.ts:115](src/model/Diagram/DiagramTypeConfig.ts#L115)。

<a id="f26"></a>
### F26 · Mermaid 关系高亮 — `mermaid-highlights`

**能力**：hover/click 关系高亮、开关、首次提示与反馈。

**交互面**：`inline-viewer` G；`fullscreen-viewer` G；`embedded-viewer` G；`page-editor-preview` G。

**契约与边界**：支持相应的 Mermaid flowchart 模型；Workspace 的 hideHeader/readOnly 预览不接高亮 wrapper，但 page-editor-preview 仅 isEditing 的分支和通用文字 Embed 没有统一设置这些属性，仍可保留 wrapper。关闭或不支持的模型走普通渲染；采集期间禁用交互高亮。

**代码证据**：[src/components/DiagramPortal.vue:2](src/components/DiagramPortal.vue#L2)；[src/components/Viewer/MermaidHighlightViewer.vue:1](src/components/Viewer/MermaidHighlightViewer.vue#L1)；[src/components/Mermaid.vue:154](src/components/Mermaid.vue#L154)；[src/utils/mermaid/renderMermaid.ts:42](src/utils/mermaid/renderMermaid.ts#L42)；[src/components/Viewer/ForgeEmbedViewer.vue:12](src/components/Viewer/ForgeEmbedViewer.vue#L12)；[src/components/Viewer/GenericViewer.vue:12](src/components/Viewer/GenericViewer.vue#L12)。

<a id="f27"></a>
### F27 · Mermaid Refined 布局 — `refined-layout`

**能力**：在已准备的安全布局产物与原始图之间切换并反馈偏好。

**交互面**：`inline-viewer` G；`fullscreen-viewer` G；`page-editor-preview` G；`forge-remote-api` G。

**契约与边界**：读取并校验已存 artifact，不由查看器发起新模型生成。缺失/过期时可请求 writeback；guest/anonymous、复制、孤儿或 Workspace 内 hideHeader/非 display 预览等有排除条件。失败保留原始图。 Confluence page-editor-preview 只带 isEditing 的分支不等于 Workspace 预览，需按实际 display/header 条件评估。 FRA 单列 /magic-writeback 的调用契约：POST、已验证的 app／tenant／environment、用户凭证与读取权限、source hash／版本新鲜度。无 user credential 是 403，不能用系统 token 替用户写回。源文写回成功与布局呈现仍是不同完成条件。 **验证状态**：关系登记核实了源码及已有测试边界；候选 API 集成证据见非 UI 覆盖边界追加说明，未验证生产或第三方链路。

**代码证据**：[src/components/Viewer/GenericViewer.vue:127](src/components/Viewer/GenericViewer.vue#L127)；[src/components/Viewer/GenericViewer.vue:1603](src/components/Viewer/GenericViewer.vue#L1603)；[src/components/Viewer/GenericViewer.vue:1657](src/components/Viewer/GenericViewer.vue#L1657)；[src/components/Viewer/GenericViewer.vue:1878](src/components/Viewer/GenericViewer.vue#L1878)；[functions/magic-writeback.ts:53](functions/magic-writeback.ts#L53)；[functions/magic-writeback.ts:37](functions/magic-writeback.ts#L37)。

<a id="f28"></a>
### F28 · 查看与复制源码 — `view-source`

**能力**：对已渲染内容打开只读源文面板并复制。

**交互面**：`inline-viewer` ↗；`fullscreen-viewer` ↗；`source-panel` ●；`byline-diagrams` G；`embedded-viewer` G；`page-editor-preview` G。

**契约与边界**：查看器面板支持 ZenUML/Mermaid/PlantUML/Markdown，独立于编辑权限；byline 的 Copy source 还受行状态与更高优先级放置动作影响。

**代码证据**：[src/components/Viewer/GenericViewer.vue:1035](src/components/Viewer/GenericViewer.vue#L1035)；[src/components/Viewer/ViewSourcePanel.vue:1](src/components/Viewer/ViewSourcePanel.vue#L1)；[src/components/Byline/BylineDiagrams.vue:213](src/components/Byline/BylineDiagrams.vue#L213)；[src/components/Byline/BylineDiagrams.vue:985](src/components/Byline/BylineDiagrams.vue#L985)；[src/components/Viewer/ForgeEmbedViewer.vue:12](src/components/Viewer/ForgeEmbedViewer.vue#L12)；[src/components/Viewer/GenericViewer.vue:12](src/components/Viewer/GenericViewer.vue#L12)。

<a id="f29"></a>
**F29 · 复制给外部 AI — `copy-for-ai`（已退役）**：2026-11-14 随 Copy for AI 移除而删除（提交 `0ffada762`），编号保留不复用，其他编号不变。

<a id="f30"></a>
### F30 · 宏内容、页面与放置链接 — `diagram-links`

**能力**：复制源页面 URL、图表 deeplink 或可放置的类型化链接。

**交互面**：`inline-viewer` G；`fullscreen-viewer` G；`byline-diagrams` ●；`unplaced-banner` G；`home-feed` ↗；`api-dashboard` ↗；`diagram-locations` ↗；`embedded-viewer` G；`page-editor-preview` G；`page-banner` G；`byline-activation` G。

**契约与边界**：普通 Copy diagram link 不会铸造临时 PNG 分享票据。类型化四段链接与三段 Embed 引用链接用途不同；Owning page 导航不等于打开图表模态框。产品 host 和已存 content ID 也影响按钮可用性。PB 的 unplaced 分支与 UB 共用链接组件。BA 完成链接使用三段 buildEmbedDeeplink；富预览票据失败也回落到这种链接，区别于 byline／banner 的四段 typed link。三段路由表示引用，不表示所有 Embed 分支都已强制隐藏 Edit，见 F31。

**代码证据**：[src/components/Viewer/GenericViewer.vue:2257](src/components/Viewer/GenericViewer.vue#L2257)；[src/components/Viewer/GenericViewer.vue:2522](src/components/Viewer/GenericViewer.vue#L2522)；[src/components/Byline/BylineDiagrams.vue:1013](src/components/Byline/BylineDiagrams.vue#L1013)；[src/components/Byline/UnplacedDiagramsBanner.vue:523](src/components/Byline/UnplacedDiagramsBanner.vue#L523)；[src/utils/embedDeeplink.ts:85](src/utils/embedDeeplink.ts#L85)；[src/components/Viewer/ForgeEmbedViewer.vue:12](src/components/Viewer/ForgeEmbedViewer.vue#L12)；[src/components/Viewer/GenericViewer.vue:12](src/components/Viewer/GenericViewer.vue#L12)。[src/routes/pageBanner.ts:109](src/routes/pageBanner.ts#L109)；[src/components/Byline/BylineActivationDialog.vue:243](src/components/Byline/BylineActivationDialog.vue#L243)。

<a id="f31"></a>
### F31 · 引用已有内容 — `embedding`

**能力**：搜索、预览、选择、发布或重定向对源内容的引用。

**交互面**：`embed-picker` ●；`asyncapi-embed-picker` ●；`embedded-viewer` ●；`editor` ↗。

**契约与边界**：通用选择器含类型、标题/内容/页面搜索、页面分组和引用发布；其 registry 不含 AsyncAPI，后者用专用宏/选择器。选择目标缺失时保持编辑器并报错；Viewer Edit 与原生引用重配置能力不同。EV 格的 ● 表示引用渲染；另有 Edit → 选择器的交接：适用 GenericViewer 分支未排除 isEmbedded，点击不携带源编辑参数，沿 Embed 模块进入选择器。这不证明能够修改源正文。forgeIndex 与 Embed 入口均追加 edit 监听，一次事件可调用两次 openModal；选择器保存依赖 view.submit。**待 UI 验证**：宿主如何处理两次打开、modal 内提交是否失败、引用是否正确重绑定。原生宏配置的引用发布不能作为此 modal 路径通过的证据。

**代码证据**：[src/components/DocumentList/DocumentList.vue:6](src/components/DocumentList/DocumentList.vue#L6)；[src/components/DocumentList/DocumentList.vue:147](src/components/DocumentList/DocumentList.vue#L147)；[src/model/Diagram/DiagramTypeConfig.ts:121](src/model/Diagram/DiagramTypeConfig.ts#L121)；[src/forge-embed-editor.ts:66](src/forge-embed-editor.ts#L66)；[src/components/Editor/AsyncApiEmbedEditor/AsyncApiEmbedEditor.tsx:63](src/components/Editor/AsyncApiEmbedEditor/AsyncApiEmbedEditor.tsx#L63)；[src/forgeIndex.ts:1107](src/forgeIndex.ts#L1107)。[src/components/Viewer/GenericViewer.vue:961](src/components/Viewer/GenericViewer.vue#L961)；[src/forgeIndex.ts:1271](src/forgeIndex.ts#L1271)；[src/forge-embed-viewer.ts:205](src/forge-embed-viewer.ts#L205)；[src/forge-embed-editor.ts:138](src/forge-embed-editor.ts#L138)；[src/EventBus.ts:5](src/EventBus.ts#L5)。

<a id="f32"></a>
### F32 · 粘贴创建与引用宏 — `paste-insertion`

**能力**：在 Confluence 页面编辑器/Live Docs 中将 deeplink 转为正确宏。

**交互面**：`page-editor` ●；`embedded-viewer` G；`byline-diagrams` ↗；`unplaced-banner` ↗；`page-banner` ↗；`byline-activation` ↗。

**契约与边界**：/new/type 触发对应新宏；四段 typed link 放入可编辑真实宏；三段 bare link 是 Embed 引用。按变体 host 避免多应用 matcher 冲突；跨 tenant 引用会被拒绝。页面宿主的粘贴与宏内 page-editor-preview 是两个不同界面。PB 和 UB 的复制动作交给宿主粘贴处理；BA 完成链接粘贴后匹配 Embed 引用，而非直接放置可编辑的类型化源宏。链接生成与 matcher 已由代码确认，实际粘贴及后续编辑结果**待 UI 验证**。

**代码证据**：[manifest.yml:216](manifest.yml#L216)；[manifest.yml:279](manifest.yml#L279)；[src/utils/embedDeeplink.ts:47](src/utils/embedDeeplink.ts#L47)；[src/utils/embedDeeplink.ts:85](src/utils/embedDeeplink.ts#L85)；[src/forge-embed-viewer.ts:30](src/forge-embed-viewer.ts#L30)；[src/components/Byline/BylineDiagrams.vue:1252](src/components/Byline/BylineDiagrams.vue#L1252)。[src/components/Byline/UnplacedDiagramsBanner.vue:518](src/components/Byline/UnplacedDiagramsBanner.vue#L518)；[src/components/Byline/BylineActivationDialog.vue:243](src/components/Byline/BylineActivationDialog.vue#L243)。

<a id="f33"></a>
### F33 · 临时富分享预览 — `rich-share`

**能力**：生成带 PNG 的短期外部链接及原页面回链。

**交互面**：`byline-activation` G；`external-share-preview` ●；`forge-remote-api` G。

**契约与边界**：预制图接受后可采图并铸造签名票据；PNG TTL 为 600 秒。无效/缺失票据给说明页，过期给失效页；采图或铸造失败可保留普通链接。GenericViewer 的普通 Copy link 不具有此生命周期。 FRA 表示 /deeplink-ticket 的受验证 FIT 约束的票据铸造；公开分享票据的消费仍在 ESP。签发与消费属于不同身份／失败边界，不能用公开预览通过证明签发授权正确。 **验证状态**：关系登记核实了源码及已有测试边界；候选 API 集成证据见非 UI 覆盖边界追加说明，未验证生产或第三方链路。

**代码证据**：[src/components/Byline/BylineActivationDialog.vue:225](src/components/Byline/BylineActivationDialog.vue#L225)；[functions/deeplink-ticket.ts:140](functions/deeplink-ticket.ts#L140)；[functions/d/[[path]].ts:23](functions/d/[[path]].ts#L23)；[functions/utils/deeplink.ts:17](functions/utils/deeplink.ts#L17)；[functions/deeplink-ticket.ts:59](functions/deeplink-ticket.ts#L59)。

<a id="f34"></a>
### F34 · PNG 导出 — `export-image`

**能力**：从查看器进入工作区，下载图像或处理导出状态。

**交互面**：`inline-viewer` ↗；`fullscreen-viewer` ↗；`export-workspace` ●；`embedded-viewer` G；`page-editor-preview` G。

**契约与边界**：内联入口通过更大 Forge modal 承载，已有全屏查看器原位打开；关闭临时 export host 会关闭该宿主。普通格式不能向 AsyncAPI raw fullscreen 自动继承同一导出动作。AsyncAPI 内联 Export 仍交到 fullscreen modal，但 raw AsyncApiViewer 不消费 openExport，也没有 ExportWorkspace；规范仍可渲染。**待 UI 验证**：该按钮交接后的画面及导出结果。

**缩放或平移后的导出**（F23、F34）：全屏里放大、拖动过的 ZenUML、Mermaid、PlantUML、Graph，导出预览和下载都是打开时的完整视图，屏幕上的缩放位置不变。截图直接读页面 DOM，所以每个视口在 [captureRestView](src/utils/viewport/captureRestView.ts) 登记"回到初始视图"，新增视口要同样登记，否则只导出可见区域。**验证状态**：三个视口的组件单测；`tests/export-modal/export-modal.spec.ts` 用时序图比对真实下载的 PNG。Confluence 里的导出**待 UI 验证**。

**Graph 拖动**（F23）：Graph 拖动不用 mxGraph 的平移。它的拖动预览改写画布 `transform`，而 GraphViewer 把缩放和平移也放在这里；被边界限住或在图外松手的拖动会丢掉视图，图偏出容器，导出空白。现在拖动直接移动视图（与滚轮平移同一方法）。**验证**：`tests/export-modal` 在小图上拖动后导出与拖动前一致。

**时序图截图与页面一致**（F34、F37、F38、F39、F59）：所有截图都经 [captureBlob](src/model/captureBlob.ts#L249)。html-to-image 从 1.11.12 起不给内嵌 SVG 的子元素写样式，所以 [sequenceSvgPaintCss](src/model/captureBlob.ts#L61) 把 Core 只用类名上色的规则（自调用折线、分组虚线框）写进截图。[清成透明的只有画布和外框](src/model/captureBlob.ts#L121)；REF 框、REF 标签和条件文字保留底色，在透明底导出里也不透明。Core 若改用新的类名给 SVG 子元素上色，要同步这里。同一段样式还隐藏截图里的滚动条：站点上的导出宿主给图元素 `overflow: auto`，内容比盒子高 1px 时，PNG 右侧曾多出一条灰色滚动条。只影响含 `.zenuml` 的截图，其他图种原样返回。**验证状态**：`captureBlob.spec.ts` 检查样式；`tests/export-modal/export-modal.spec.ts` 在 Chromium 里按像素检查自调用、分组、REF、白底和透明底。Confluence 里的导出**待 UI 验证**。

**深色主题的截图底色**（F34、F37、F38、F39、F59）：底色不透明时（White、Warm、Cool、Custom、PNG 备份、反馈截图），深色主题的图保留自己的深色外框，只有外框以外的边缘是所选底色；此前外框一律清成透明，浅色文字落在白底上看不清（#643 起）。透明底和浅色主题照旧清成透明。深浅由图上实际的底色判断（[isDarkSurface](src/model/captureBlob.ts#L78)），不看主题名。导出预览与下载一致：只有这类图按所选底色截预览，并在换底色时[重新截图](src/components/ExportModal/ExportModal.vue#L388)；其他图只截一次透明底，由界面垫底色。**验证状态**：单元测试，加上 Chromium 里从真实按钮下载的 PNG 与预览的像素比对（Clear Dark、Neon Dark；Core 4.13.1，下载和复制另在 4.15.3 验证）。E2E 覆盖缺口：深色主题没有登记的 E2E，Confluence 里**待 UI 验证**。

**代码证据**：[src/components/Viewer/GenericViewer.vue:2370](src/components/Viewer/GenericViewer.vue#L2370)；[src/forgeIndex.ts:1630](src/forgeIndex.ts#L1630)；[src/components/ExportModal/ExportWorkspace.vue:2](src/components/ExportModal/ExportWorkspace.vue#L2)；[src/components/ExportModal/useExportEngine.ts:17](src/components/ExportModal/useExportEngine.ts#L17)；[src/forge-asyncapi-viewer.ts:92](src/forge-asyncapi-viewer.ts#L92)；[src/components/Viewer/ForgeEmbedViewer.vue:12](src/components/Viewer/ForgeEmbedViewer.vue#L12)；[src/components/Viewer/GenericViewer.vue:12](src/components/Viewer/GenericViewer.vue#L12)。[src/forge-asyncapi-viewer.ts:92](src/forge-asyncapi-viewer.ts#L92)；[src/forge-asyncapi-viewer.ts:155](src/forge-asyncapi-viewer.ts#L155)；[src/forge-asyncapi-viewer.ts:171](src/forge-asyncapi-viewer.ts#L171)；[src/forgeIndex.ts:1630](src/forgeIndex.ts#L1630)。

<a id="f35"></a>
### F35 · 导出标注 — `export-annotations`

**能力**：为导出图像增加可选择、移动、调整和删除的标注。

**交互面**：`export-workspace` ●。

**契约与边界**：文字、箭头、callout、矩形可多实例；只影响导出图像。当前页面访问内关闭/重开及跨导出宿主 handoff 保留会话；刷新后不作为文档草稿恢复。

**代码证据**：[src/components/ExportModal/ExportWorkspace.vue:2](src/components/ExportModal/ExportWorkspace.vue#L2)；[src/components/ExportModal/useAnnotations.ts:1](src/components/ExportModal/useAnnotations.ts#L1)；[src/components/ExportModal/ExportModal.vue:81](src/components/ExportModal/ExportModal.vue#L81)；[src/components/ExportModal/exportSessionHandoff.ts:1](src/components/ExportModal/exportSessionHandoff.ts#L1)。

<a id="f36"></a>
### F36 · 导出水印 — `export-watermark`

**能力**：为 PNG 设置一个文字水印。

**交互面**：`export-workspace` ●。

**契约与边界**：同一导出图只有一个水印；其设置属于当前导出会话，不写回图表正文。它与可重复实例的 annotations 分开。

**代码证据**：[src/components/ExportModal/ExportSidebar.vue:1](src/components/ExportModal/ExportSidebar.vue#L1)；[src/components/ExportModal/ExportModal.vue:81](src/components/ExportModal/ExportModal.vue#L81)；[src/components/ExportModal/useExportEngine.ts:17](src/components/ExportModal/useExportEngine.ts#L17)。

<a id="f37"></a>
### F37 · 导出背景与预览 — `export-background`

**能力**：选择预设/自定义背景、刷新预览并保留错误状态。

**交互面**：`export-workspace` ●。

**契约与边界**：导出预览、背景和生成失败属于工作区会话；固定输出 PNG，不是多格式选择器。

**代码证据**：[src/components/ExportModal/ExportWorkspace.vue:2](src/components/ExportModal/ExportWorkspace.vue#L2)；[src/components/ExportModal/ExportPreview.vue:1](src/components/ExportModal/ExportPreview.vue#L1)；[src/components/ExportModal/useExportEngine.ts:17](src/components/ExportModal/useExportEngine.ts#L17)。

<a id="f38"></a>
### F38 · 复制 PNG 到剪贴板 — `export-clipboard`

**能力**：生成图像后复制，提供拒绝和生成失败的反馈。

**交互面**：`export-workspace` ●。

**契约与边界**：图像剪贴板与 DSL/URL 文本复制是不同契约；权限拒绝不会改变原始图表。 引擎返回 `clipboard_denied` 时显示 "Couldn't copy the image — the browser blocked clipboard access. Download the image instead."；截图失败仍显示 "Export failed — couldn't capture the diagram…"。**验证状态（本 PR）**：单元测试覆盖；UI 未验证（需要浏览器拒绝剪贴板）。

**代码证据**：[src/components/ExportModal/ExportWorkspace.vue:2](src/components/ExportModal/ExportWorkspace.vue#L2)；[src/components/ExportModal/useExportEngine.ts:17](src/components/ExportModal/useExportEngine.ts#L17)；[src/components/ExportModal/ExportModal.vue:191](src/components/ExportModal/ExportModal.vue#L191)；[src/components/ExportModal/exportErrorMessages.ts:9](src/components/ExportModal/exportErrorMessages.ts#L9)。

<a id="f39"></a>
### F39 · Confluence PDF / Word 导出 — `document-export`

**能力**：在宿主导出的文档中输出图像或 API 规范。

**交互面**：`document-export` ●；`inline-viewer` A；`editor` A；`fullscreen-editor` A；`embedded-viewer` A；`page-editor-preview` A；`forge-remote-api` A。

**契约与边界**：普通 Diagram/Graph/OpenAPI/Embed 的 adfExport 使用 Confluence PNG 附件作为 native media；缺图、未发布、生成/权限失败用占位状态。AsyncAPI 分支导出规范内容。图像附件由渲染/保存路径维护；不等于用户下载的标注 PNG。PEP 在仅 extension.isEditing、无 configuring/inserting 的条件下仍是 display 模式，可触发 PNG 维护；EV 也有独立的 PNG 路径。Embed、Graph、OpenAPI 仅在权威正文与已挂载查看器的成功渲染一致后启动后台 PNG；文档未加载或终止错误不启动。两者均受模式、正文、权限及附件上传结果限制，存在调用不等于附件生成成功。序列家族查看器命中内容 SWR 缓存（按 customContentId，编辑器模态框打开时会用编辑前的正文写入）时，视图时 PNG 备份等后台重新读取完成，只写与读到的正文相同的源文；否则 Publish 后重载的预览会用旧图覆盖刚保存的 PNG（[src/utils/renderCache/backupSourceGate.ts:1](src/utils/renderCache/backupSourceGate.ts#L1)）。写 PNG 备份前的查询返回 429（JSON 或网页正文）时本次不写任何东西，按限流冷却处理（attachment_upload_rate_limited），下次浏览再补；其他 JSON 正文的查询失败仍按“没有附件”继续新建。导出时 Confluence 对附件列表、draftKey 内容查找或 AsyncAPI 正文返回 429，会按 Retry-After（没有则 1 秒、2 秒）等待后重试，每次导出最多多发 2 次请求，等待不晚于导出开始后 10 秒；仍被限流则文档里显示稍后再导出的提示（不含状态码），记 attachments_api_429 或 custom_content_api_429（[src/export.js](src/export.js) 的 createExportReader）。**验证状态**：429 只有单元测试（合成响应），真实限流未验证。MCP 创建／更新不直接维护这些附件，见 F67。 FRA 表示 PNG 附件上传契约：先按用户身份验证页面可读，再使用 app/system credential 写附件。上传 API 的很多失败以 HTTP 200 内嵌 ok:false／status 返回；缺少用户凭证则可直接返回 HTTP 403。传输成功不代表附件上传或 PDF／Word 导出成功。新建附件遇到 v1 "same file name" 400 时按"已存在、改为更新"处理：前端用 v2（立即一次、1.5 秒后一次）按文件名重读，再 POST 新版本（Forge bridge 对 PUT /child/attachment 返回 404，所以前端不用 PUT）；后端重读不到时改用 v1 集合 PUT（create-or-update）。博客文章里的宏按 /api/v2/blogposts/{id}/attachments 查已有 PNG（/pages/ 对博客返回 404，会让每次浏览都撞同名 400）。浏览时的 PNG 备份上传若用户和 app 兜底都被拒（403 PermissionException），同一站点、页面、账号 24 小时内不再重试，只发抽样 10% 的 attachment_upload_suppressed；首次失败照常上报；保存时的写入不受影响。同一页面加载里多个宏同时需要上传时（每个宏是独立 iframe，共享 origin），第一个宏持有 Web Lock 上传，其他宏等它的结果：被拒（403 PermissionException）就不发请求，只发 attachment_upload_suppressed（suppress_source: in_flight）；上传成功则其他宏各自上传（每个宏有自己的附件）；用户写入 401/403 且 app 兜底因其他原因失败（请求未完成、5xx、429，或 app 也被拒 401/403/404；413 等只与本附件有关的失败不算）时，本次页面加载的其他宏也不再上传（后加入的宏只在 2 分钟内沿用这个结论，STOPPED_MARKER_TTL_MS，因为另一个标签页或刷新也能看到同源的标记），只发 attachment_upload_suppressed（suppress_reason: fallback_failed，不带 http_status），不写 24 小时记录，下次加载再试；没有结论（截图失败、429、用户写入 5xx、404）则由下一个宏接着上传；等待的宏一直等到第一个宏结束、它的 iframe 卸载或持有满 5 分钟（LEADER_HOLD_MS），不再按 20 秒放行（生产 2026-12-08：第一个宏上传超过 2 分钟，其余 11 个宏在 20 秒时同时放行并上传）；localStorage 抛错或被清空时同样生效（permissionDenialFlight.ts）。验证：单元测试按每个宏一个模块实例建模；lite-stg 实测 Web Lock 跨宏 iframe 生效（Chrome）；whimet6 PR 环境强制 403 实测 3 个宏只发 1 次上传、1 个失败事件（Chrome），Safari 未验证。 **验证状态**：关系登记核实了源码及已有测试边界；候选 API 集成证据见非 UI 覆盖边界追加说明，未验证生产或第三方链路。E2E 覆盖缺口：document-export × inline-viewer 没有登记的 E2E；PNG 备份的 403 负缓存路径只有在用户和 app 都被拒时才走到，E2E 无法触发，PR 选择 smoke 底线 + 直接改动的 spec，证据为单元测试（Conf App 事业部负责人阿朱批准，2026-12-04）。同名 400 的恢复：单元测试 + lite-stg 直连 REST（含 api.atlassian.com 网关 PUT）已验证，生产效果待发布后看 recovered_read_via。E2E 覆盖缺口：document-export × inline-viewer / forge-remote-api 没有登记的 E2E；同名 400 只在 Confluence 拒绝新建时出现，E2E 无法触发，PR 选择 smoke 底线 + 直接改动的 spec，证据为单元测试与 lite-stg REST 探测（Conf App 事业部负责人阿朱批准，2026-12-04）。后端集合 PUT 已用 app 身份（Forge `asApp()`，2026-12-23）验证，返回 200；浏览器路径是主修复。 **占位文案（ADR-0013 P1/E1）**：没有可用 PNG 附件时，导出文档只写一句中性的 "Diagram image isn't available in this export yet."，不写原因、不叫读者去做事；具体状态只进 `png_export_placeholder_reason`。有附件（含旧版本）时照常使用附件。**验证状态（本 PR）**：单元测试覆盖；UI 未验证（需要缺 PNG 附件的页面导出）。 **E2E**：[tests/e2e-tests/tests/render/document-export.spec.ts](tests/e2e-tests/tests/render/document-export.spec.ts) 覆盖 document-export × document-export：用 REST 新建页面（不打开，所以没有 PNG），读 `body.export_view`（触发 adfExport，exportType=email），断言出现占位文案；先打开页面让查看器写入 PNG 备份、等附件出现后再读，断言出图、无占位（测试里直接上传附件会被 Confluence 以 XSRF 拒绝）。staging 不发 Mixpanel，事件属性不在 E2E 断言范围内。

**后端按文件名查已有附件**：`/forge-upload-attachment` 新建遇到同名 400 时，用 app 身份查 `/api/v2/pages/{id}/attachments?filename=`（v1 的附件列表接口对 app 身份返回 410）。查到且 `comment` 相同：不写，返回已有 id 和版本；查到但不同：POST 新版本；查询失败或查不到：v1 集合 PUT；查询返回 429：不再写任何东西，返回 429。查询状态码记在 `lookup_http_status`（`attachment_upload_succeeded`、`_failed`、`_rate_limited`、`snapshot_create_failed`）；JSON 快照因查询 429 停止时发 `attachment_upload_rate_limited`（`attachment_name` 以 `.json` 结尾），其他跳过仍不发。此接口只处理页面：用户可读检查用 `/api/v2/pages/{id}`，博客文章在这一步被拒绝，不会走到查询。

**时序图 PNG 备份**：[Attachment.ts](src/model/Attachment.ts#L352) 用同一个 captureBlob，绘制规则见 [F34](#f34)。修复前保存的附件不会自动重画，要等该图下次重新截图。E2E 覆盖缺口：document-export × inline-viewer 没有登记的 E2E；备份内容**待 UI 验证**。

**代码证据**：[manifest.yml:211](manifest.yml#L211)；[manifest.yml:332](manifest.yml#L332)；[src/export.js:373](src/export.js#L373)；[src/export.js:585](src/export.js#L585)；[src/asyncapi-export.js:30](src/asyncapi-export.js#L30)；[src/model/Attachment.ts:1142](src/model/Attachment.ts#L1142)；[src/forge-embed-viewer.ts:140](src/forge-embed-viewer.ts#L140)。[src/model/ApWrapper2.ts:1513](src/model/ApWrapper2.ts#L1513)；[src/forgeIndex.ts:1224](src/forgeIndex.ts#L1224)；[functions/forge-upload-attachment.ts:409](functions/forge-upload-attachment.ts#L409)；[functions/utils/forgeUserToken.ts:16](functions/utils/forgeUserToken.ts#L16)；[src/export.js:589](src/export.js#L589)。

<a id="f40"></a>
### F40 · 源文快照与附件后备 — `source-snapshots`

**能力**：给适用文字图表保留 Confluence 源文附件，并在读取失败时回退。

**交互面**：`inline-viewer` A；`fullscreen-viewer` A；`editor` A；`fullscreen-editor` A；`page-editor-preview` A；`forge-remote-api` A。

**契约与边界**：ZenUML/Mermaid/PlantUML/Markdown 的 zenuml-ID.json 与 PNG 附件有不同用途。快照失败软降级；Graph/OpenAPI/AsyncAPI 不属于这条文字快照管线。D1/Cloudflare 镜像不是用户图表正文的必需存储。PEP 的上述 display 模式会单独进入 forgeIndex 的 maybeBackfillSnapshot；该函数检查源版本、适用格式与已知拒绝状态，非 display 分支仅补跨页引用。**图存在别的页面时**：JSON 与 PNG 共用 [pageBackupRule.ts](src/lib/pageBackupRule.ts)。引用页处于编辑态（`extension.isEditing`）或当前版本的发布者打开该页时，只有图所在页面与当前页在同一空间、且图所在页面及其上级都没有查看限制才写或刷新备份。不同空间不写；任一方的空间读不到、或其他条件无法确认，也不写。两种备份共用一次发布者查询。本页图不变。`/forge-upload-attachment` 用当前用户身份核对编辑权限、两页的空间、来源页面及上级的查看限制，非编辑态还核对当前版本的发布者。后端没查到结果时同样不写，但按限流（429）或服务端错误（502）回应，不当作拒绝。保留已有备份。EV 的 PNG 路径没有对应 JSON 快照调用，故不新增 EV 快照关系。MCP 写入后的 JSON 更新依赖适用读取／保存路径再触发，并非任意一次渲染都保证补齐。 FRA 复用附件 API 的 JSON 上传分支；格式、命名、版本和恢复用途与 PNG 分开。正文快照写入的权限／内嵌失败要单独验证，不能因 PNG 导出通过就声称 JSON 快照后备通过。 **写入身份**：`uploadSnapshot` 与 PNG 备份共用 `Attachment.ts` 的 `writeAttachment`：先以当前用户身份经 `requestConfluence` POST 附件；同名 400 转为新版本（或发现同版本已写入即停止）；用户 POST 得到 401/403 时由应用身份经 `/forge-upload-attachment` 重写一次。事件的 `snapshot_writer`（`user`/`app`）记录写入者。页面编辑限制未包含应用时，应用写入得到 403 PermissionException，而页面编辑者仍可附加（lite-stg 2026-12-10，同一次查看：用户 PNG POST 200，应用快照 POST 403）。保存路径（`editor`、`fullscreen-editor`）与查看补写（`inline-viewer`、`fullscreen-viewer`、`page-editor-preview`）共用这一规则。用户写入遇到草稿页面的 200 包装 404 记为 `page_not_published`。查看补写共查两次附件：先读现有快照（`fetchSnapshot`：查询，再下载内容），再由 `uploadSnapshot` 查要更新的附件。任何一次查询、下载或写入本身得到 429（JSON 或网页正文）时停止：不写入，也不再发后面的查询，记为 `rate_limited`，由之后的查看补写；查询和下载的其他失败仍按“没有快照”继续写入。没有快照的图表类型在查询之前就返回。读取快照来显示图时，任何失败（含 429）都按没有快照处理，不影响加载（[src/forgeIndex.ts:961](src/forgeIndex.ts#L961)）。 **验证状态**：关系登记核实了源码及已有测试边界；候选 API 集成证据见非 UI 覆盖边界追加说明，未验证生产或第三方链路。

**代码证据**：[src/model/SnapshotAttachment.ts:103](src/model/SnapshotAttachment.ts#L103)；[src/model/SnapshotAttachment.ts:282](src/model/SnapshotAttachment.ts#L282)；[src/model/ContentProvider/Persistence.ts:66](src/model/ContentProvider/Persistence.ts#L66)；[src/model/ContentProvider/Persistence.ts:290](src/model/ContentProvider/Persistence.ts#L290)；[src/forgeIndex.ts:717](src/forgeIndex.ts#L717)；[src/forgeIndex.ts:856](src/forgeIndex.ts#L856)；[functions/forge-upload-attachment.ts:349](functions/forge-upload-attachment.ts#L349)。

<a id="f41"></a>
### F41 · 加载与内容恢复 — `content-recovery`

**能力**：缓存读取、后台校验、孤儿/旧内容/快照恢复以及只读提示。

**交互面**：`inline-viewer` G；`page-editor-preview` G；`editor` G；`fullscreen-editor` G；`embedded-viewer` G。

**契约与边界**：缓存/恢复所得内容与可编辑实时正文不同；复制、孤儿和未验证旧源状态会限制编辑。原生页面编辑器负责部分重绑定修复；Persistence 拒绝把未验证的 legacy-loaded 源直接保存。 孤儿恢复的标记改为只有图标，tooltip / aria-label 为 "Recovered copy. Save it from the page editor."（原为大写 READ-ONLY 文字）；快照后备的 Edit 提示改为 "Recovered copy from {date}. Save it from the page editor."，不再写 "may have been deleted"。Edit 拒绝本身保留（ADR-0013 E2）；"Recovered from backup." 状态行未改。**验证状态（本 PR）**：单元测试覆盖；Storybook 通过（1440、1728）；实站未验证（需要孤儿恢复的宏）。

**代码证据**：[src/forgeIndex.ts:458](src/forgeIndex.ts#L458)；[src/forgeIndex.ts:678](src/forgeIndex.ts#L678)；[src/components/Viewer/GenericViewer.vue:46](src/components/Viewer/GenericViewer.vue#L46)；[src/components/Viewer/GenericViewer.vue:979](src/components/Viewer/GenericViewer.vue#L979)；[src/model/ContentProvider/Persistence.ts:51](src/model/ContentProvider/Persistence.ts#L51)；[src/forge-embed-viewer.ts:87](src/forge-embed-viewer.ts#L87)；[src/components/Viewer/GenericViewer.vue:47](src/components/Viewer/GenericViewer.vue#L47)；[src/components/Viewer/GenericViewer.vue:975](src/components/Viewer/GenericViewer.vue#L975)；[src/components/Viewer/GenericViewer.vue:994](src/components/Viewer/GenericViewer.vue#L994)。

<a id="f42"></a>
### F42 · 加载失败与重试 — `load-retry`

**能力**：结束加载状态、显示原因并在安全情况下重新读取。

**交互面**：`inline-viewer` ●；`fullscreen-viewer` ●；`embedded-viewer` ●；`editor` ●；`fullscreen-editor` ●；`graph-editor` ●；`openapi-editor` ●；`asyncapi-editor` ●；`api-dashboard` ●；`diagram-locations` ●；`byline-diagrams` ●；`page-editor-preview` G。

**契约与边界**：有源失败可 Retry；无源显示解释。Embed 缺失/不支持进入终态；其 Retry 仅适用于已挂载 GenericViewer 且满足 hasRetryableFailure 的分支，并非所有失败都有重试按钮；Studio 有自己的准备/加载错误和 Retry，失败的旧文档不能用占位内容覆盖保存。各列表也有独立 retry/resume。PEP 复用 GenericViewer 的加载错误／Retry 区块；G 表示源码条件关系，**待 UI 验证**其在 Confluence 编辑态中的可见性和可操作性。 无源失败的说明不再建议 "remove and recreate this macro"，只留 Contact support（其邮件正文自带诊断字段）。 **验证状态（本 PR）**：单元测试覆盖；Storybook 通过；实站未验证（需要数据已不存在的宏）。

查看器有源失败的文案与按钮（`inline-viewer`、`fullscreen-viewer`，以及复用 GenericViewer 加载错误区块的场景）：Confluence 回 404／403（含 not_found；未登录读者另含 401）时，提示图可能存在别的页面或站点，已登录读者请页面作者检查，未登录读者先登录，Contact support 为主按钮，也不对读者有无权限下结论。404（含 not_found）另有次级 Try again（Figma 01.09，事项 197：生产中同一读者、页面和图出现过先成功、再 404、又成功；改了 #1786 的决定），不自动重试；403（未登录另含 401）不给 Try again。不抽样的 `load_failed_shown` 带 `surface`、`snapshot_lookup`、`probe_outcome`、`had_cached_copy`、`instance_nonce`，`load_custom_content_v2_missing` 同带 `instance_nonce`（[事件目录](docs/analytics/events-catalog.md#load_failed_shown)）。网络错误、429、5xx、无法解析的响应、草稿键查找失败和没有记录原因的失败仍显示 Try again。代码：[src/utils/loadFailedReason.ts:14](src/utils/loadFailedReason.ts#L14)。无来源 id 的面板、Embed 宏自带提示、OpenAPI 查看器提示和 AsyncAPI 查看器提示同样说明图可能存在别的页面或站点；Embed 和 OpenAPI 在临时性失败时改为 just now 文案。**验证状态**：单元测试与 Storybook（覆盖请求构造 404／429／网络错误）通过；Forge Tunnel 与 staging 实站未验证。404 次级 Try again 与上述属性（本 PR）：单元测试与 Storybook 覆盖；Forge Tunnel 与实站未验证。

编辑器打不开已保存的图（Figma 01.05，owner decision 2026-12-10）：宏有 customContentId，按 id 读取失败（404、403、5xx、网络失败）且孤儿、旧内容属性、按 uuid 查找、本地副本都没找到时，`editor`、`fullscreen-editor`（文字图种，forgeIndex）、`graph-editor`（forge-graph-editor）、`openapi-editor`（forge-swagger-editor）都把编辑器文档标成 `loadError`，并显示同一条警告 "Couldn't open the saved diagram"（Close editor / Try again，不显示原因）。警告只在假设图已删除的前提下建议从页面移除旧宏并插入新宏，不判定删除，也不新增按钮（owner decision 2026-12-11）。Publish 关闭：文字编辑器按钮禁用，Graph 的 DrawIO 不显示 Publish（`saveAndExit=0&publishClose=0`），OpenAPI 按钮禁用；`saveToPlatform` 遇到 `loadError` 抛 `LoadFailedSaveError`，任何保存路径都不能用空图替换已保存的图。不写草稿、不提供草稿恢复、不弹 starter 模板、OpenAPI 不填示例规范。Try again 重新加载 iframe；Close editor 关闭编辑器不保存。警告出现时警告后面的整个页面（编辑区：代码区、标题、类型切换、Templates、AI Chat、AI Repair、DrawIO，以及旁边挂载的宿主）设为 `inert`，只读，键盘焦点移到 Close editor；Graph 在 DrawIO 里按 Cmd+S / Ctrl+S 发出的 save 消息被忽略。已有内容的未同步本地副本（update，作者发布失败后留下的）在加载失败时不套用、不提供，仍保留，Try again 成功后照常打开；上文说的“本地副本”是带 draftKey 的新宏留下的 create 副本，它仍可作为恢复来源。新宏（还没有 customContentId）不受影响。Graph 与 OpenAPI 原来的 404 自愈（保存新内容并把宏改指过去）已删除（Conf App division decision）。`embed-picker` 与 `asyncapi-editor` 未改。查看器不变。 **验证状态（本 PR）**：单元测试与 Storybook（代码、Graph）覆盖；实站证据见 PR。

**代码证据**：[src/components/Viewer/GenericViewer.vue:419](src/components/Viewer/GenericViewer.vue#L419)；[src/utils/saveFailureNotice.ts:46](src/utils/saveFailureNotice.ts#L46)；[src/model/ContentProvider/Persistence.ts:36](src/model/ContentProvider/Persistence.ts#L36)；[src/components/Header/Header.vue:429](src/components/Header/Header.vue#L429)；[src/forge-graph-editor.ts:531](src/forge-graph-editor.ts#L531)；[src/components/DrawIoExtension/ForgeGraphEditor.vue:121](src/components/DrawIoExtension/ForgeGraphEditor.vue#L121)；[src/model/OpenApi/OpenApiEditorState.ts:31](src/model/OpenApi/OpenApiEditorState.ts#L31)；[src/components/Header/Header.vue:771](src/components/Header/Header.vue#L771)；[src/components/Viewer/ForgeEmbedViewer.vue:68](src/components/Viewer/ForgeEmbedViewer.vue#L68)；[src/components/Editor/AsyncApiEditor/AsyncApiStudioEditor.tsx:217](src/components/Editor/AsyncApiEditor/AsyncApiStudioEditor.tsx#L217)；[src/forge-asyncapi-editor.ts:126](src/forge-asyncapi-editor.ts#L126)；[src/components/PlanUsage/DiagramLocations.vue:153](src/components/PlanUsage/DiagramLocations.vue#L153)；[src/components/Viewer/GenericViewer.vue:362](src/components/Viewer/GenericViewer.vue#L362)。

<a id="f43"></a>
### F43 · 页面编辑态过时提示 — `staleness-hint`

**能力**：提示页面编辑预览中的内容已陈旧，并提供编辑入口。

**交互面**：`page-editor-preview` G。

**契约与边界**：限定 ZenUML/Mermaid/PlantUML（sequence 家族；Graph 走自己的入口 forge-graph-viewer/-editor，不接这条提示，2026-12-09 从类型集合中去掉）、开关、漂移阈值和未关闭提示；只在 Confluence page editor 的宏预览触发，不把原生配置或所有 fullscreen 统称 editor。页面编辑态预览不算 `isEditorMode()`，会走内容 SWR 缓存命中的渲染；提示判断在网络加载和缓存命中后的重新校验（`revalidateSequenceViewer`）两处都运行，同一个 `runStalenessHint`。此前只接在网络加载上，浏览器里有该图缓存时（编辑者先看过页面）提示从不出现。

**代码证据**：[src/utils/stalenessHint/core.ts:15](src/utils/stalenessHint/core.ts#L15)；[src/utils/stalenessHint/maybeShowStalenessHint.ts:6](src/utils/stalenessHint/maybeShowStalenessHint.ts#L6)；[src/forgeIndex.ts:581](src/forgeIndex.ts#L581)；[src/forgeIndex.ts:635](src/forgeIndex.ts#L635)；[src/forgeIndex.ts:760](src/forgeIndex.ts#L760)。

<a id="f44"></a>
### F44 · 作者与可选浏览信息 — `attribution`

**能力**：图下方一行显示创建者、最后编辑者的姓名和日期，以及可选浏览数。点击姓名打开作者列表，可由此进入版本历史（F83）。

**交互面**：`inline-viewer` G；`fullscreen-viewer` G；`page-editor-preview` G；`embedded-viewer` G。

**契约与边界**：
- 创建者、最后编辑者的账号与日期来自读取宏内容的同一个请求，不另发请求，也不加参数：读图请求不得带 `include-versions`，否则 Confluence 拒绝版本数据时图会打不开。嵌入显示源内容的作者。
- 由 Lite 转换来的图（正文带 `liteSource`）显示 Lite 原图的创建者；未在 Full 编辑过时，最后编辑者和日期也取自 Lite 原图。在 Full 编辑或恢复版本后，创建者不变，最后编辑者换成操作者。由它另存出的新图显示新图自己的作者。
- 打开作者列表时才用版本历史的 `/versions` 读最近 50 版的作者，每次查看最多成功读一次。读取中和失败（含 429）时列表仍显示创建者和最后编辑者，失败时写明名单可能不完整；不自动重试，再次打开才再读。打开前这一行不写人数。
- 行高 36 px 从首次渲染起预留，行内文字不参与 fit-content 边框的宽度，姓名到达时页面不移动。浏览器缓存命中的渲染从缓存条目取账号和日期，重新校验后换成最新值。
- 图画完且进入屏幕后才以查看者身份批量查一次姓名（`users-bulk`）。这一行等的是“已画出内容”信号（`viewerContentPainted`）。时序图、Mermaid、PlantUML、Markdown、Graph 和 OpenAPI 上报画好时一并发出；AsyncAPI 在规范首次有高度时发出，内容无法解析而显示错误时也发出。AsyncAPI 不发 `viewerContentReady`，也不把加载状态设为 ready：前者会发送 `fullscreen_view_ready` 并启动 Fullscreen 临时授权，后者会登记浏览。其他类型画不出来时（如语法错误），在可见 3 秒后查。姓名只放 sessionStorage，同一标签页内的宏共用；不写入后端、日志或埋点，也不放进 DOM 属性（会话回放不遮盖属性）。
- 查询失败（429、无权限、匿名）不重试，同一标签页一分钟内不再查，只显示日期。5 秒没有答复也先显示日期。Confluence 没有返回某人的资料时，该处只写日期，列表写 Unknown author。
- 行宽不足 480 px 只写最近一位，不足 260 px 只留圆标（姓名仍供读屏）。只用首字母圆标，没有照片。
- 内联左对齐；全屏右对齐，因为 MCP 推广卡固定在左下角。
- 浏览数是可选后端增强。归属信息与计数都不是正文加载或渲染的前置条件，加载失败时整行不显示，PNG 导出不包含这一行。

**验证状态**：Storybook `Viewer/MacroWithAttribution` 覆盖设计稿的八个状态、列表读取中和名单不完整，以及 AsyncAPI 的正常与无法解析两种内容。真实宿主的结果见引入该改动的 PR。`src/lite-full-conversion.roundtrip.spec.ts` 用真实转换、编辑器保存和查看器代码覆盖转换来的图（页内、全屏、嵌入、版本恢复、页面复制）。没有带本 Feature 标签的 E2E。

**代码证据**：[src/components/Viewer/DiagramAttributionFooter.vue](src/components/Viewer/DiagramAttributionFooter.vue)；[src/services/authorNames.ts](src/services/authorNames.ts)；[src/utils/fullscreenReady.ts](src/utils/fullscreenReady.ts)；[src/components/Viewer/AsyncApiViewer/AsyncApiMacroViewer.vue](src/components/Viewer/AsyncApiViewer/AsyncApiMacroViewer.vue)；[src/forge-asyncapi-viewer.ts](src/forge-asyncapi-viewer.ts)；[src/model/DiagramAttribution.ts](src/model/DiagramAttribution.ts)；[src/components/Viewer/GenericViewer.vue:413](src/components/Viewer/GenericViewer.vue#L413)；[src/utils/viewerBootstrap.ts](src/utils/viewerBootstrap.ts)；[src/forgeIndex.ts](src/forgeIndex.ts)。

<a id="f46"></a>
**F46 · Create 插入引导 — `creation-guidance`（已退役）**：2026-12-10 随 Create 引导（`create-guide-enabled` 开关，从未对客户开启）移除而删除，交互面 `create-guide`（CG）一并删除；编号保留不复用，其他编号不变。

<a id="f47"></a>
### F47 · 宏内容清单、搜索与打开 — `diagram-discovery`

**能力**：按所在界面列出可访问图表，筛选并导航到图表或拥有页面。

**交互面**：`home-feed` ●；`byline-diagrams` ●；`api-dashboard` ●；`diagram-locations` ●；`embed-picker` ●；`asyncapi-embed-picker` ●；`dashboard` G。

**契约与边界**：Home 卡片最多三个 recent 且要求拥有页面/空间；byline 是当前页面清单；My API Documents 包含格式、状态、排序和搜索；Embed 是选引用；Diagram locations 是部分全站拥有页面清单。DB/GS 没有通用文档库。 byline 创建后重读失败的处理见 F01（静默重试，之后安静状态）。

**代码证据**：[src/components/HomepageFeed/HomepageFeedCard.vue:304](src/components/HomepageFeed/HomepageFeedCard.vue#L304)；[src/components/Byline/BylineDiagrams.vue:684](src/components/Byline/BylineDiagrams.vue#L684)；[src/components/AsyncApiDashboard/AsyncApiDashboard.vue:52](src/components/AsyncApiDashboard/AsyncApiDashboard.vue#L52)；[src/components/AsyncApiDashboard/AsyncApiDashboard.vue:510](src/components/AsyncApiDashboard/AsyncApiDashboard.vue#L510)；[src/components/PlanUsage/DiagramLocations.vue:13](src/components/PlanUsage/DiagramLocations.vue#L13)；[src/components/DocumentList/DocumentList.vue:147](src/components/DocumentList/DocumentList.vue#L147)。

<a id="f48"></a>
### F48 · 归档 API 文档 — `archive-api-documents`

**能力**：在 API 文档清单确认并归档已有文档。

**交互面**：`api-dashboard` ●。

**契约与边界**：PUT 将正文状态更新为 trashed，修改标题后缀并递增版本；当前模板未发现 Restore 操作，不能按确认文案承诺可在此恢复。kebab 状态变量也不代表已有更多可见动作。

**代码证据**：[src/components/AsyncApiDashboard/AsyncApiDashboard.vue:667](src/components/AsyncApiDashboard/AsyncApiDashboard.vue#L667)。

<a id="f49"></a>
### F49 · 已保存但未放置的宏内容 — `placement-recovery`

**能力**：识别未放置内容，添加到页面或提供可复制的放置链接。

**交互面**：`byline-diagrams` G；`page-banner` G；`unplaced-banner` G。

**契约与边界**：检查 marker/property 与实时页面；成功放置会更新记录。写入不被允许时撤下动作、保留复制方案；被截断的属性清单可引导用户到 byline。未放置记录不等于丢失正文。共享 PB 的 unplaced 分支使用 marker 来源，独立 UB 使用页面 property 来源，两者挂载同一 UnplacedDiagramsBanner；展示还分别受路由优先级和触发条件限制。MCP 创建失败可能留下未被页面引用的正文；是否出现在此清单、是否可从此修复，**待 UI 验证**，不保证自动发现所有孤儿。

**代码证据**：[src/components/Byline/BylineDiagrams.vue:194](src/components/Byline/BylineDiagrams.vue#L194)；[src/components/Byline/BylineDiagrams.vue:952](src/components/Byline/BylineDiagrams.vue#L952)；[src/components/Byline/UnplacedDiagramsBanner.vue:236](src/components/Byline/UnplacedDiagramsBanner.vue#L236)；[src/components/Byline/UnplacedDiagramsBanner.vue:478](src/components/Byline/UnplacedDiagramsBanner.vue#L478)；[src/routes/pageBanner.ts:109](src/routes/pageBanner.ts#L109)。

<a id="f50"></a>
### F50 · 接受预制图表 — `prepared-diagram-activation`

**能力**：预览预制内容，接受保存、再编辑并取得完成链接。

**交互面**：`byline-activation` ●。

**契约与边界**：支持 ZenUML/Mermaid/PlantUML；其他格式显式报错。只读预览不允许图上编辑。Edit prepared 会先保存再打开编辑器；代码本身注明嵌套 modal 行为尚待 UI 验证。接受成功不等于已向页面插入类型化宏。完成链接及票据的 bare fallback 均使用三段 Embed 链接，粘贴匹配引用宏；源宏放置、引用重定向与源正文编辑分别判断。mintDeeplink 对 AsyncAPI 返回 undefined，不能扩展此处支持格式。 **保存失败（ADR-0013 P1）**：Use this diagram 或 Edit diagram 的保存失败都留在预览页，标题改为 "The diagram wasn’t saved"，主按钮变为 Retry（重做上次的动作）；不再进入完成页显示 "Your diagram is ready"（Edit diagram，此前链接为空），也不再显示 "Couldn't load a diagram" + 只有 Close（Use this diagram）。保存成功但编辑器打不开时仍进入完成页，链接可用。**验证状态（本 PR）**：单元测试覆盖；UI 未验证（需要预制图表加保存失败）。

**代码证据**：[src/components/Byline/BylineActivationDialog.vue:74](src/components/Byline/BylineActivationDialog.vue#L74)；[src/components/Byline/BylineActivationDialog.vue:108](src/components/Byline/BylineActivationDialog.vue#L108)；[src/components/Byline/BylineActivationDialog.vue:158](src/components/Byline/BylineActivationDialog.vue#L158)；[src/components/Byline/BylineActivationDialog.vue:187](src/components/Byline/BylineActivationDialog.vue#L187)。[src/components/Byline/BylineActivationDialog.vue:243](src/components/Byline/BylineActivationDialog.vue#L243)；[src/utils/embedDeeplink.ts:28](src/utils/embedDeeplink.ts#L28)；[src/utils/embedDeeplink.ts:85](src/utils/embedDeeplink.ts#L85)；[src/components/Byline/BylineActivationDialog.vue:192](src/components/Byline/BylineActivationDialog.vue#L192)；[src/components/Byline/BylineActivationDialog.vue:218](src/components/Byline/BylineActivationDialog.vue#L218)。

<a id="f51"></a>
### F51 · 入门教程与资源 — `onboarding-guides`

**能力**：介绍类型、插入/创建/保存步骤，提供文档、视频和支持链接。

**交互面**：`dashboard` ●；`get-started` ●；`home-feed` ●。

**契约与边界**：Dashboard 与 Admin Get Started 是两个入口、同一个 GetStarted 教程组件；2026-12-18 起删除了没有模板绑定的 createFirstDiagram 等方法，资源链接和各区块曝光发 `app_page_*` 事件。Dashboard 在 flag `app-page-workspace-enabled` 打开时按站点对半分（[src/utils/appPageExperiment.ts](src/utils/appPageExperiment.ts)：cloudId 哈希决定 new_page/old_page，同一站点永远在同一半；flag 只是总闸，排除站点用 flag 规则对其返回 false），new_page 一半改挂 AppPage（[src/routes/getStarted.ts](src/routes/getStarted.ts)），教程和资源折叠在页底；Admin Get Started 不查 flag，始终是教程页。**AppPage（Dashboard 的 G 关系）**：Lite 首屏是用量块，数据与 Plan and usage 同源（`/api/plan-usage`、批量 `/api/space-status`），超限时直接给 Unlock this space（同一 checkout、同价）和 Request Full（跳 Plan and usage 的 request_full 视图）；Full 没有用量块，不显示图数，也不请求 `/api/plan-usage`；“我的图表”是 CQL `contributor = currentUser()`，“本站最近”是同类型的 CQL，都以用户身份执行；站点管理员（memberof 管理员组）在本站最近上额外看到近 7 天新建／更新数与最活跃空间；没有自己的图表时默认打开本站最近。“创建图表”只弹出说明和示例（复制到剪贴板），不写入任何页面。Use with AI 打开 ConnectMcpDialog（`mcp_button_placement: app_page`）。flag 打开时，Dashboard 页上的 paywall 黄条让位给用量块（[src/utils/banners/appPageYield.ts](src/utils/banners/appPageYield.ts)），其他页面不变。**验证状态**：AppPage 有 Storybook 故事与单元测试；lite-stg 上 Dashboard 页确实挂载了 pageBanner iframe（观察到第二个高度为 0 的应用 iframe），黄条让位的实际显示**待 UI 验证**。Home 的 Flowchart/Graph/Sequence/OpenAPI 样例 accordion 提供截图与操作说明，Quick start 打开文档。

**由我们隐藏标题下的图表入口（只有 Lite）**：客户没有开关。我们用 [scripts/byline-links.mjs](scripts/byline-links.mjs) 把站点写进 KV 名单（`hidden` / `shown`）；该站点下一次更新页面、每日任务或安装事件自己发来的请求，会让后端 [functions/service/bylineLinks.ts](functions/service/bylineLinks.ts) 用这次请求的 app token 写入或删除 app property `zenuml-byline-off`。没进名单的站点什么也不做。manifest 的 `displayConditions` 直接读取这个属性，同时隐藏 `byline-diagrams`（Diagrams Lite）和 `byline-activation`（View as diagram），全站所有人、包括新空间都生效，已打开的页面刷新后生效；已有图表不受影响。隐藏期间 `dashboard`（新旧两个页面）最后多一行说明（[BylineHiddenNotice.vue](src/components/AppPage/BylineHiddenNotice.vue)，读取 `/api/byline-visibility`）；状态读不到时不显示。未放置横幅（`unplaced-banner`）和标题草稿撤销提示在入口隐藏或状态未知时不再指向 Diagrams Lite（[bylineShown.ts](src/utils/byline/bylineShown.ts)）。Full、Diagramly、AsyncAPI 的生成 manifest 不变。操作步骤：[docs/ops/byline-links.md](docs/ops/byline-links.md)。**验证状态**：单元测试和 Storybook 覆盖。候选 `fa0968e40` 在 lite-stg 实测两轮：写 `hidden` 后只更新一个普通页面，几秒内两个入口消失、应用页出现说明；写 `shown` 后再更新页面，入口恢复。每日任务和安装事件两条路径只有单元测试。没有登记的 E2E。

**代码证据**：[src/forgeIndex.ts:113](src/forgeIndex.ts#L113)；[src/forgeIndex.ts:123](src/forgeIndex.ts#L123)；[src/components/GetStarted/GetStarted.vue:15](src/components/GetStarted/GetStarted.vue#L15)；[src/components/GetStarted/GetStarted.vue:98](src/components/GetStarted/GetStarted.vue#L98)；[src/components/GetStarted/GetStarted.vue:161](src/components/GetStarted/GetStarted.vue#L161)；[src/components/HomepageFeed/HomepageFeedCard.vue:192](src/components/HomepageFeed/HomepageFeedCard.vue#L192)。

<a id="f52"></a>
### F52 · 站点与空间用量 — `site-usage`

**能力**：展示站点总量、超限空间和空间级计数。

**交互面**：`plan-usage` ●；`page-banner` ↗；`dashboard` G。

**契约与边界**：Plan and usage 接收 `/api/plan-usage` 的站点统计及空间计数，显示陈旧提示；该接口必须带有效的 Forge 令牌，站点和产品都取自令牌、不取自参数；接口只服务 Lite，其他产品的令牌得到 403，且不读统计（只有 Lite 有每日统计任务，其他产品的计数由前端零散写入，加起来不是全站图数）（前端 `callRemote`，所以调用它的模块都要声明 `remote-connect` resolver，包括 Admin Get Started 的曝光事件）；读数只用于展示，不能作为付款／许可判断。页面仅在计数达到或超过 100 的行显示空间购买候选，随后用独立、已认证的批量 `/api/space-status` 查询许可状态。只有明确 `isPaid=false` 且 `decisionKnown=true` 的行可购买；已付费（含用户级许可）、未知或 pending 状态均不提供购买操作。该行操作面向任何能打开此页面的人，不继承 banner 的 space-admin 限制。Page banner 的 View plan and usage 跳转到此入口。统计数值不是某页面的图表内容清单。既有共享单空间状态语义及 `useCustomerSuccessService` 的 `enterpriseBundleCheckout` 构造器继续复用。 **示例页排除（第 212 项）**：空间计数不含安装示例页创建的图表，即 body 的 `samplePageId` 等于自身 `pageId` 的自定义内容。复制到其他页面的示例图（`samplePageId` 不等于新页面）和用户在示例页上新建的图（无该字段）照常计数。判断函数只有一个（`isSamplePageDiagram`），每日快照（`macro-count-snapshot`）和前端 `MacroMetrics` 两个写入方共用；F54 付费墙、F57 Fullscreen 恢复和 agent-link 读同一个 KV 计数，所以随之一致。已有站点在下一次快照时整体替换空间计数，多算的部分减回；由前端维护计数的空间在下一次保存或缓存未命中时重算。v1 CQL 回退路径没有 `pageId`，不做排除。F53 的页面清单照常列出示例图，它本来就注明可能与站点计数不一致。

**代码证据**：[src/utils/samplePageContent.ts:8](src/utils/samplePageContent.ts#L8)；[src/macro-count-snapshot.ts:600](src/macro-count-snapshot.ts#L600)；[src/services/MacroMetrics.ts:149](src/services/MacroMetrics.ts#L149)；[src/components/PlanUsage/PlanUsage.vue:181](src/components/PlanUsage/PlanUsage.vue#L181)；[src/components/PlanUsage/PlanUsage.vue:189](src/components/PlanUsage/PlanUsage.vue#L189)；[src/components/PlanUsage/PlanUsage.vue:191](src/components/PlanUsage/PlanUsage.vue#L191)；[src/components/PlanUsage/PlanUsage.vue:204](src/components/PlanUsage/PlanUsage.vue#L204)；[src/components/PlanUsage/PlanUsage.vue:282](src/components/PlanUsage/PlanUsage.vue#L282)；[src/apis/spaceStatuses.ts:5](src/apis/spaceStatuses.ts#L5)；[functions/api/plan-usage.ts:1](functions/api/plan-usage.ts#L1)；[functions/api/space-status.ts:20](functions/api/space-status.ts#L20)；[src/composables/useCustomerSuccessService.ts:1](src/composables/useCustomerSuccessService.ts#L1)；[src/composables/useCustomerSuccessService.ts:88](src/composables/useCustomerSuccessService.ts#L88)；[src/utils/paywall/enterpriseBundleCheckout.ts:2](src/utils/paywall/enterpriseBundleCheckout.ts#L2)；[src/components/UpgradePrompt/PaywallWarningBanner.vue:184](src/components/UpgradePrompt/PaywallWarningBanner.vue#L184)。

**验证状态**：候选源码 `a87551e99388d2a548ba837609b1d6c7a0037555` 的 Storybook（混合、pending、empty、unknown 行状态及 Fullscreen）、Forge Tunnel（SD 行）和 CI 部署 staging（两条 unpaid 行，含恰好 100 条；两个不同空间键生成不同 Stripe 跳转目标）均已观察；只验证了跳转目标，未付款。可审阅的 staging UI 证据：[PR 1192](https://github.com/ZenUml/conf-app/blob/59a61fc990aeeabe04c7979eaf4c394dd111d4c8/pr-1192/staging-ui-evidence.md)。

<a id="f53"></a>
### F53 · 宏内容所在页面盘点 — `diagram-locations`

**能力**：从 Plan and usage 展示空间、图表与拥有页面的定位结果。

**交互面**：`plan-usage` ↗；`diagram-locations` ●；`dashboard` G。

**契约与边界**：由查看者身份读 Confluence；清单明确为部分结果，只计拥有页面而非全部复用位置。增量读取、retry/resume、单轮 500 条预算、空间/类型/文字过滤、10/25/50 分页。

**代码证据**：[src/components/PlanUsage/PlanUsage.vue:39](src/components/PlanUsage/PlanUsage.vue#L39)；[src/components/PlanUsage/PlanUsage.vue:97](src/components/PlanUsage/PlanUsage.vue#L97)；[src/components/PlanUsage/DiagramLocations.vue:13](src/components/PlanUsage/DiagramLocations.vue#L13)；[src/components/PlanUsage/DiagramLocations.vue:19](src/components/PlanUsage/DiagramLocations.vue#L19)；[src/components/PlanUsage/DiagramLocations.vue:202](src/components/PlanUsage/DiagramLocations.vue#L202)；[src/components/PlanUsage/DiagramLocations.vue:256](src/components/PlanUsage/DiagramLocations.vue#L256)。

<a id="f54"></a>
### F54 · 用量提示与付费引导 — `paywall`

**能力**：以当前用量、付款状态、豁免和受众决定非阻断提示。

**交互面**：`inline-viewer` G；`page-banner` G；`plan-usage` ●。

**契约与边界**：当前 shouldBlockActions 恒 false，旧 create/edit 阻断不接入常规流程。>=85 的 actionRequired 计算仍保留，但当前 共享 Header 没有对应消费 UI；page banner 使用严格 >100 的 Lite 本地记录筛选候选，并在每次页面加载时通过认证的 `/api/space-status` 确认未付费、未豁免后才显示。等待期间不显示黄条；超时、服务失败或答复未知时，继续现有的其他横幅优先级。另一个未放置提示模块采用同一判断。Page banner 面向 recent author/space admin，且其既有受众限制独立于 F52 的 Plan and usage 行购买；该页面行操作不要求 space admin。banner 当前组件没有 Dismiss 控件，也不按旧 impression taper 控制可见性。Fullscreen 独立访问策略见 fullscreen-access-recovery。 IV 的 G 是按站点的 enforcement 水印（非阻断）：仅 Lite；后端在确认 unpaid 后，按站点 policy（stage、effectiveAt）、服务端豁免判定与空间缓存计数 >=150（ENFORCEMENT_THRESHOLD；对外公布的上限仍为 100）决定，任一输入未知即不启用（fail open）；Lite 的 space-status 答复使用 `no-store`。手动站点例外与 `*` 继续有效；Full 的活跃商业和试用 licence 由每日 Marketplace 快照按 cloudId 自动覆盖。快照最多有效 48 小时，读取失败或过期视为未知。Plan and usage 及 Dashboard 用量块仅对服务端明确未覆盖的空间提示购买；用量数字仍取既有计数。查看器在图表区域叠加三行水印并显示提示条，水印不进入导出截图节点。没有站点 policy 时该路径不生效。block_create／block_edit 阶段已实现为编辑／创建申请门：站点 policy 到 `block_edit` 时 `editRequestGateApplies` 为真（编辑已有图表要先申请），到 `block_create` 及以后时 `createRequestGateApplies` 为真（新建也要申请），二者都由服务端决定，前端不比较计数；申请与放行流程登记在 fullscreen-access-recovery 的 `edit` 分支（F57）。同一 GenericViewer 路径没有排除全屏模式，但 `fullscreen-viewer` 的实际表现**待 UI 验证**，本轮不登记。**验证状态**：IV 水印已在 staging 实际页面观察（>=150 的空间显示，低计数空间不显示）；100..149 边界未在实际页面观察；该场景对没有已登记 E2E，单元测试见代码旁 spec。事项 353 已在隔离 Storybook 观察到基线误报、候选豁免不显示、普通超限站仍显示。候选的 Forge Tunnel 和 CI Staging 验证待完成。

**代码证据**：[functions/service/litePaywallExemption.ts:5](functions/service/litePaywallExemption.ts#L5)；[functions/service/fullMarketplaceCoverage.ts:5](functions/service/fullMarketplaceCoverage.ts#L5)；[src/utils/paywall/confirmLiteWarning.ts:5](src/utils/paywall/confirmLiteWarning.ts#L5)；[src/composables/useCustomerSuccessService.ts:46](src/composables/useCustomerSuccessService.ts#L46)；[src/composables/useCustomerSuccessService.ts:60](src/composables/useCustomerSuccessService.ts#L60)；[src/composables/useCustomerSuccessService.ts:68](src/composables/useCustomerSuccessService.ts#L68)；[src/utils/paywall/mountPaywallGate.ts:244](src/utils/paywall/mountPaywallGate.ts#L244)；[functions/service/paywallEnforcement.ts:35](functions/service/paywallEnforcement.ts#L35)；[src/utils/paywall/warningBanner.ts:247](src/utils/paywall/warningBanner.ts#L247)；[src/components/UpgradePrompt/PaywallWarningBanner.vue:13](src/components/UpgradePrompt/PaywallWarningBanner.vue#L13)；[src/components/Header/Header.vue:1](src/components/Header/Header.vue#L1)。[functions/service/paywallEnforcement.ts:86](functions/service/paywallEnforcement.ts#L86)；[functions/api/space-status.ts:102](functions/api/space-status.ts#L102)；[src/features/licenseNotice/siteEnforcementNotice.ts:44](src/features/licenseNotice/siteEnforcementNotice.ts#L44)；[src/components/Viewer/GenericViewer.vue:2231](src/components/Viewer/GenericViewer.vue#L2231)；[src/components/Viewer/GenericViewer.vue:390](src/components/Viewer/GenericViewer.vue#L390)；[src/components/Viewer/LicenseWatermark.vue:1](src/components/Viewer/LicenseWatermark.vue#L1)。

<a id="f55"></a>
### F55 · Full 升级入口 — `marketplace-upgrade`

**能力**：将用户带到 Atlassian Marketplace 的 Full 安装/购买流程。

**交互面**：`plan-usage` ↗；`request-full` ↗；`page-banner` ↗；`dashboard` G。

**契约与边界**：站点级 Full 入口仍打开 Atlassian Marketplace，由 Marketplace 处理站点级升级/购买；它不受新增空间 checkout 行为改变。Plan and usage 另提供每空间 Stripe checkout：仅对达到 100 条且状态明确为 unpaid 的行显示，用户身份不限制该行操作；使用明确的空间 key 构造 Stripe `client_reference_id`，既有字符替换与长度截断仍适用。Request Full 理由引导、空间 Stripe checkout 和 Full Marketplace 入口彼此独立；旧 UpgradePrompt 的按钮存在不表示旧模态框仍会正常打开。checkout 跳转不代表支付完成或许可生效。

**代码证据**：[src/components/PlanUsage/PlanUsage.vue:88](src/components/PlanUsage/PlanUsage.vue#L88)；[src/components/PlanUsage/PlanUsage.vue:145](src/components/PlanUsage/PlanUsage.vue#L145)；[src/components/PlanUsage/PlanUsage.vue:189](src/components/PlanUsage/PlanUsage.vue#L189)；[src/components/PlanUsage/PlanUsage.vue:204](src/components/PlanUsage/PlanUsage.vue#L204)；[src/components/PlanUsage/PlanUsage.vue:213](src/components/PlanUsage/PlanUsage.vue#L213)；[src/utils/paywall/enterpriseBundleCheckout.ts:2](src/utils/paywall/enterpriseBundleCheckout.ts#L2)；[src/composables/useCustomerSuccessService.ts:88](src/composables/useCustomerSuccessService.ts#L88)；[src/components/UpgradePrompt/PaywallWarningBanner.vue:184](src/components/UpgradePrompt/PaywallWarningBanner.vue#L184)。

**验证状态**：候选 UI 与 staging 证据同 F52；验收仅打开/核实两个空间各自的 Stripe 目标，没有完成付款或验证 Stripe 履约。

<a id="f56"></a>
### F56 · 向管理员请求 Full — `request-full`

**能力**：组织/复制使用理由并进入 Atlassian 请求/安装流程。

**交互面**：`plan-usage` ↗；`request-full` ●；`dashboard` G。

**契约与边界**：Plan and usage 内的 reason copy 和 Atlassian handoff；此处 app 不接收 Request Full 文本。它与 Fullscreen recovery 收集邮箱、同意并存储请求的后端流程分开。

**代码证据**：[src/components/PlanUsage/PlanUsage.vue:114](src/components/PlanUsage/PlanUsage.vue#L114)；[src/components/PlanUsage/PlanUsage.vue:123](src/components/PlanUsage/PlanUsage.vue#L123)；[src/components/PlanUsage/PlanUsage.vue:204](src/components/PlanUsage/PlanUsage.vue#L204)；[src/components/PlanUsage/PlanUsage.vue:340](src/components/PlanUsage/PlanUsage.vue#L340)。

<a id="f57"></a>
### F57 · Fullscreen 访问恢复 — `fullscreen-access-recovery`

**能力**：为符合 Lite 试点策略的空间申请、激活和查看临时全屏访问。

**交互面**：`fullscreen-viewer` G；`fullscreen-recovery` ●；`plan-usage` G；`request-full` G；`forge-remote-api` G；`operator-admin-api` G；`operator-support-cli` G；`provider-webhook` A。

**契约与边界**：已知 unpaid、有效计数 >=100、空间及后端策略满足条件才进入；请求选择场景、邮箱与同意，首次成功渲染后激活 7 天。请求保存、pending_activation、active、expired 是不同状态。已打开页面到期不强制关闭；不可用/策略关闭有 fail-open/正常路径。手动站点豁免需 reviewed override 才允许恢复界面；活跃 Full 商业许可、试用和 fleet-wide 通配豁免不受该 override 影响。Marketplace 快照不可用时放行，且不消耗临时授权。AsyncAPI 的 tryFullscreenViewerPaywall 调用位于非 modal 分支，未覆盖 raw fullscreen 分支，不能计作已接入 RC；源码已确认接线缺口，实际访问恢复表现**待 UI 验证**，见下方边界表。RC 有两个宿主：FullscreenRecoveryHost，以及 PU 的 fullscreen_request 视图（surface=dashboard），后者也能承载申请。RF 的 G 仅表示保留 Fullscreen 场景的文案／理由及 Marketplace 引导；RF 不提交临时访问申请，也不等于 RC 表单。导航 URL 虽带 request 参数，fullscreenSource 解析器只读取来源、场景和页面／空间字段；实际 request 来自后端 snapshot，不能写成按 URL request ID 直接载入申请。跨宿主导航、参数保留和实际申请结果**待 UI 验证**。 FRA 是已验证 Forge 身份的 request／activate／snapshot；OAA 是独立 operator token 的个案处理、override 与邮件预览／发送／重试；OSC 是其本地客户端，默认 dry-run、输入严格校验且限制目标 origin。PW 接受 Svix 签名的邮件投递回调，区分无效签名、重放、未知消息与不可用；邮件投递状态更新不激活临时访问。不能把支持 API、CLI 或回调的成功当成用户在 RC 完成了申请。 **`edit` 分支（编辑／创建申请门）**：仅 Lite；站点 policy 处于 `block_edit`（编辑已有图表）或 `block_create` 及以后（新建图表）且已知空间 key 时，`tryPageEditorPaywall` 以 `feature: 'edit'`、`editTarget` 为 `existing_diagram` 或 `new_diagram` 挂载 FullscreenRecoveryHost，把编辑器包在申请界面里；一份 `edit` 授权同时覆盖编辑与新建。覆盖的编辑器入口：Diagram 编辑器（`editor`、`fullscreen-editor`，forgeIndex）、`graph-editor`、`openapi-editor`、`asyncapi-editor`、`embed-picker`。`edit` 授权 active 时直接进入普通编辑器；查询失败或门不可用时放行（fail open）。`edit` 申请打开的 Plan and usage 不带 Fullscreen 上下文。本条只登记源码接线；这些编辑器交互面上的实际申请表现**待 UI 验证**，本轮不新增矩阵关系。 **验证状态**：关系登记核实了源码及已有测试边界；候选 API 集成证据见非 UI 覆盖边界追加说明，未验证生产或第三方链路。

**代码证据**：[src/utils/paywall/fullscreenRecoveryEligibility.ts:4](src/utils/paywall/fullscreenRecoveryEligibility.ts#L4)；[src/utils/paywall/fullscreenRecoveryGate.ts:13](src/utils/paywall/fullscreenRecoveryGate.ts#L13)；[src/components/FullscreenRecovery/FullscreenRecoveryGate.vue:1](src/components/FullscreenRecovery/FullscreenRecoveryGate.vue#L1)；[src/components/FullscreenRecoveryHost.vue:61](src/components/FullscreenRecoveryHost.vue#L61)；[src/components/FullscreenRecoveryHost.vue:110](src/components/FullscreenRecoveryHost.vue#L110)；[src/components/PlanUsage/PlanUsage.vue:7](src/components/PlanUsage/PlanUsage.vue#L7)。[src/forge-asyncapi-viewer.ts:92](src/forge-asyncapi-viewer.ts#L92)；[src/forge-asyncapi-viewer.ts:155](src/forge-asyncapi-viewer.ts#L155)；[src/forge-asyncapi-viewer.ts:171](src/forge-asyncapi-viewer.ts#L171)；[src/forgeIndex.ts:1630](src/forgeIndex.ts#L1630)。[src/components/PlanUsage/fullscreenSource.ts:11](src/components/PlanUsage/fullscreenSource.ts#L11)；[src/components/PlanUsage/PlanUsage.vue:233](src/components/PlanUsage/PlanUsage.vue#L233)；[src/components/PlanUsage/PlanUsage.vue:104](src/components/PlanUsage/PlanUsage.vue#L104)；[src/components/PlanUsage/PlanUsage.vue:123](src/components/PlanUsage/PlanUsage.vue#L123)；[src/utils/paywall/fullscreenRecoveryGate.ts:32](src/utils/paywall/fullscreenRecoveryGate.ts#L32)；[functions/api/fullscreen-recovery.ts:12](functions/api/fullscreen-recovery.ts#L12)；[functions/api/support/fullscreen-recovery.ts:25](functions/api/support/fullscreen-recovery.ts#L25)；[scripts/fullscreen-recovery-support.mjs:14](scripts/fullscreen-recovery-support.mjs#L14)；[functions/api/fullscreen-recovery-webhook.ts:12](functions/api/fullscreen-recovery-webhook.ts#L12)。`edit` 分支：[src/utils/paywall/mountPaywallGate.ts:244](src/utils/paywall/mountPaywallGate.ts#L244)；[src/utils/paywall/fullscreenRecoveryGate.ts:29](src/utils/paywall/fullscreenRecoveryGate.ts#L29)；[src/utils/paywall/fullscreenRecoveryGate.ts:42](src/utils/paywall/fullscreenRecoveryGate.ts#L42)；[src/forgeIndex.ts:1068](src/forgeIndex.ts#L1068)；[src/forge-graph-editor.ts:414](src/forge-graph-editor.ts#L414)；[src/forge-swagger-editor.ts:515](src/forge-swagger-editor.ts#L515)；[src/forge-asyncapi-editor.ts:283](src/forge-asyncapi-editor.ts#L283)；[src/forge-embed-editor.ts:233](src/forge-embed-editor.ts#L233)。

**Lite 全屏查看器申请首屏**：标题为 “Fullscreen needs temporary access”。正文说明空间已达到 100 张图表的免费上限，提示在下方申请，并说明 7 天从图表首次在 Fullscreen 成功打开时开始。另起一行提示选择 Back to diagram 后在页面上使用可用的 + 放大。文案仅用于查看器宿主的首屏。**验证状态**：组件单测覆盖新文案、另起一行及 Plan and usage 原文；PR E2E 在 1440×900 与 800×900 的 Forge 产品界面使用合成达限响应，检查首屏内容、布局和 Back to diagram，两个视口的运行结果由 CI 记录。[文案](src/components/FullscreenRecovery/recoveryPresentation.ts#L90)；[渲染](src/components/FullscreenRecovery/FullscreenRecoveryGate.vue#L5)；[组件单测](src/components/FullscreenRecovery/FullscreenRecoveryGate.characterisation.spec.ts#L16)。 [PR E2E](tests/e2e-tests/tests/fullscreen/recovery-request.spec.ts#L10)。

<a id="f58"></a>
### F58 · 空间 Bundle 购买 — `space-checkout`

**能力**：为符合条件的空间管理员打开空间级 checkout。

**交互面**：`page-banner` G；`provider-webhook` A；`dashboard` G。

**契约与边界**：Page banner 本身已没有购买或 checkout 控件（Forge pageBanner 规范禁止在横幅中推销）；它只打开 Plan and usage 页面，空间 checkout 在该页面上（见 F55）。PB 的 G 只表示这条到 Plan and usage 的交接。它不是站点管理员购买 Marketplace Full，也不代表普通成员有空间购买操作。旧 UpgradePrompt 中的同类按钮另列为保留实现。 PW 表示 Stripe 签名事件对空间许可的履约：处理 checkout.session.completed，校验对应的 metadata／client reference，写入 active 许可及索引。许可的 paymentReference 保存 Stripe 订阅编号；续费的 invoice.paid（billing_reason 为 subscription_cycle）按这个编号找到许可，延到已付年度结束后 3 天。有效许可不会被缩短，重复或迟到的事件不改变结果；扣款失败、取消和退款都不改许可。个人空间键以 `~` 开头，Stripe 引用中写成 `_`，回调会还原成 `~`，与 `/api/space-status` 读取的键一致；键中含 `.` 或 `@` 的个人空间仍需人工开通。浏览器打开 checkout 不等于已完成支付、回调已接受或许可已生效。当前 Stripe handler 的时间戳参与签名计算，但未找到时间窗口检查或事件 ID 去重；不能套用邮件 webhook 的重放保证。 **验证状态**：关系登记核实了源码及已有测试边界；候选 API 集成证据见非 UI 覆盖边界追加说明，未验证生产或第三方链路。

**代码证据**：[src/components/UpgradePrompt/PaywallWarningBanner.vue:21](src/components/UpgradePrompt/PaywallWarningBanner.vue#L21)；[src/components/UpgradePrompt/PaywallWarningBanner.vue:192](src/components/UpgradePrompt/PaywallWarningBanner.vue#L192)；[src/composables/useCustomerSuccessService.ts:83](src/composables/useCustomerSuccessService.ts#L83)；[functions/api/stripe-webhook.ts:192](functions/api/stripe-webhook.ts#L192)。

<a id="f59"></a>
### F59 · 反馈报告 — `feedback-report`

**能力**：描述问题、可选截图/上传、披露上下文、保存引用和支持接续。

**交互面**：`inline-viewer` ↗；`editor` ↗；`fullscreen-editor` ↗；`fullscreen-viewer` ↗；`openapi-editor` ↗；`graph-editor` ↗；`asyncapi-editor` ↗；`export-workspace` ↗；`dashboard` ↗；`get-started` ↗；`api-dashboard` ↗；`plan-usage` ↗；`feedback-dialog` ●；`api-document-viewer` G；`page-editor-preview` ↗；`embedded-viewer` ↗；`admin-demo` G；`forge-remote-api` G。

**契约与边界**：真实安装由 feedbackSurfaceForContext 判定；排除 contentBylineItem/pageBanner/Home feed，因此保留父 byline 类型的 modal 也可能被排除。图片只能一张，可预览/重拍/替换/删除；current-view capture 限当前 ZenUML 视图。支持 handoff 与失败重试。 API Dashboard 的 viewer modal 若仍带 spacePage 上下文，也会按 dashboard 分类。宏 moduleKey 判定涵盖 PEP／EV；Diagramly Admin 在保留 globalSettings 的生成包中也安装反馈宿主，并归为 get_started。DA 的 G 保留 CI／本地 wizard 差异。此处确认分类和安装接线，新增宿主中的按钮、截图与提交交互**待 UI 验证**。 FRA 表示反馈 API 的验证和存储契约，按 FIT 身份、报告／截图字段、存储可用性区分失败；截图许可与用户填写仍在 FD。组件提交成功不覆盖所有真实 FIT／网关错误。 **验证状态**：关系登记核实了源码及已有测试边界；候选 API 集成证据见非 UI 覆盖边界追加说明，未验证生产或第三方链路。

**与图上评论并列（F84）**：`diagram-comments-enabled` 打开、读者有评论权限且查看器已发布图的 attribution 时，查看器标题行末尾多一个 Comment 按钮（带打开线程数，见 F82），本按钮改名 “Report a bug”（没有评论权限的只读读者没有 Comment 按钮，本按钮仍叫 “Feedback”，PR #1575 条目 F26）（图标换成虫子，展开宽度 124px）；打开的仍是同一个反馈对话框，`feedback_report_opened` 不加属性。开关关闭或条件不满足时按钮、文案、CSS 和事件与之前完全相同。验证状态：单元测试（`FeedbackHost.spec.ts`、`mountFeedback.comments.spec.ts`）与 Storybook `Viewer/DiagramComments` 的 A_AtRest、A_ReaderWithoutCommentPermission、EdgeButtonsFlagOff。

**保存失败提示入口（ADR-0013 5.9 R1）**：`local-first-sync-enabled` 打开时，Publish 被拒绝的提示有 "Send feedback" 按钮，发 EventBus `open-feedback`，由已安装的 FeedbackHost 打开同一个对话框；没有反馈宿主时不显示该按钮。验证状态：单元测试覆盖（`FeedbackHost.spec.ts`、`saveFailureNotice.spec.ts`）。

**编辑器右下角的避让**（F02、F14、F59） 在 `fullscreen-editor` 和 `openapi-editor` 打开改动复核弹窗时，[FeedbackHost.vue:150](src/features/feedback/FeedbackHost.vue#L150) 隐藏圆形反馈按钮，避免遮挡弹窗。`editor` 和 `openapi-editor` 展开语法错误详情时也会[隐藏按钮](src/features/feedback/FeedbackHost.vue#L151)。退出复核后，只有错误详情仍然可见时才继续隐藏。收起错误栏、修正错误或打开 AI Chat 隐藏错误栏后，按钮恢复。已在 Diagramly 开发环境用 Sequence 和 OpenAPI 验证复核、错误栏与 AI Chat 的切换。其他变体尚未现场核验。

**触发入口位置**：`feedbackSurfaceForContext` 判为 `editor` 的宿主（`editor`、`fullscreen-editor`，以及其中的 `graph-editor`、`openapi-editor`、`asyncapi-editor` 和 Workspace 文字编辑器）显示右下角 32px 圆形按钮：悬停或聚焦不展开，不做首次自动展开，悬停只显示 “Send feedback” 提示。位置来自 `feedbackDock.ts` 写在文档根上的 CSS 变量：`right = var(--zenuml-feedback-right, 16px)`，`bottom = max(var(--zenuml-feedback-bottom, 16px), var(--zenuml-feedback-clear-bottom, 0px))`。`graph-editor` 由 ForgeGraphEditor 按模式设置：Diagram 放在底部页脚栏（right 52／bottom 0），Board 放在缩放条上方（right 16／bottom 64），卸载时清除。MCP promo 卡片占同一角时（Workspace 的新图卡片、EditorMcpPromo 的卡片），按钮抬到卡片上方 12px；graph 的卡片不在该角，不抬升。查看器的 More 打开期间，右缘标签隐藏以免遮挡菜单，关闭即恢复；编辑器圆形按钮不参与此规则（#1614，`tests/ui-details/header-more-fit.spec.ts`）。其余宿主（`inline-viewer`、`fullscreen-viewer`、`page-editor-preview`、`embedded-viewer`、`dashboard`、`get-started`、`plan-usage`、`admin-demo`、`api-dashboard`、`api-document-viewer`）及 `export-workspace` 保留右缘可展开标签和首次提示。对话框、`feedback_report_opened` 事件和本行矩阵标记不变。

**反馈截图**：[feedbackCapture.ts](src/features/feedback/feedbackCapture.ts#L32) 用同一个 captureBlob，时序图的绘制规则见 [F34](#f34)。单元测试使用截图替身，时序图反馈截图的画面**待 UI 验证**。

**代码证据**：[src/forgeIndex.ts:1196](src/forgeIndex.ts#L1196)；[src/features/feedback/feedbackContext.ts:11](src/features/feedback/feedbackContext.ts#L11)；[src/features/feedback/mountFeedback.ts:1](src/features/feedback/mountFeedback.ts#L1)；[src/features/feedback/FeedbackDialog.vue:34](src/features/feedback/FeedbackDialog.vue#L34)；[src/features/feedback/FeedbackDialog.vue:58](src/features/feedback/FeedbackDialog.vue#L58)；[src/features/feedback/FeedbackDialog.vue:192](src/features/feedback/FeedbackDialog.vue#L192)；[functions/api/feedback-report.ts:137](functions/api/feedback-report.ts#L137)；[src/features/feedback/FeedbackHost.vue:52](src/features/feedback/FeedbackHost.vue#L52)；[src/features/feedback/FeedbackHost.vue:139](src/features/feedback/FeedbackHost.vue#L139)；[src/features/feedback/feedbackDock.ts:28](src/features/feedback/feedbackDock.ts#L28)；[src/features/feedback/feedbackDock.ts:50](src/features/feedback/feedbackDock.ts#L50)；[src/components/DrawIoExtension/ForgeGraphEditor.vue:429](src/components/DrawIoExtension/ForgeGraphEditor.vue#L429)；[src/components/DrawIoExtension/ForgeGraphEditor.vue:232](src/components/DrawIoExtension/ForgeGraphEditor.vue#L232)；[src/components/AgentLink/EditorMcpPromo.vue:78](src/components/AgentLink/EditorMcpPromo.vue#L78)；[src/components/Workspace.vue:213](src/components/Workspace.vue#L213)。

**验证状态**：触发入口位置随 [PR 1403](https://github.com/ZenUml/conf-app/pull/1403)（`daa109c92`）验证。单元测试 `src/features/feedback/FeedbackHost.spec.ts` 与 `src/features/feedback/feedbackDock.spec.ts` 覆盖圆形按钮、不展开、不做首次提示、graph 偏移和卡片抬升；E2E `tests/e2e-tests/tests/feedback/feedback-report.spec.ts` 覆盖 `editor`、`inline-viewer`、`fullscreen-viewer`、`export-workspace` 的入口与对话框。人工矩阵在 1440×900 和 1728×1117 下检查：Lite 用 CI 部署的 PR slot，Full 与 Diagramly 用 Forge tunnel，66 格通过，0 格失败，22 格未运行（Full 的 `editor`、`fullscreen-editor`、`fullscreen-viewer`、`export-workspace`、`embedded-viewer`，Diagramly 的 `openapi-editor`、`embedded-viewer`，以及 AsyncAPI 全部，均无可用安装）。因此 `asyncapi-editor` 与 `api-dashboard`、`api-document-viewer` 的入口位置只有源码依据，**待 UI 验证**；截图与提交交互仍按上文。

<a id="f60"></a>
### F60 · 满意度调查 — `csat`

**能力**：Page banner 中的五档评分、可选评论、发送、关闭和撤销。评分不超过 2 或填写评论时创建产品内对话，邮箱可选。支持团队回复后，用户可在页面横幅查看、继续回复或标记已解决。

**交互面**：`page-banner` G。

**开关**：Cloudflare `KV_FEATURE_FLAGS` 中的 `csat-conversation:<product>` 默认为关闭，只有值为 `on` 时开启。开关只控制对话与回复提醒：关闭时，评论和评分照样写入 D1（POST 回 `{disabled:true, saved:true}`），Send 显示 Thanks 并在 3 秒后关闭，无邮箱入口；团队回复横幅不显示，服务端拒绝读取、邮箱和回复操作。旧版低分 Send 会显示保存错误。D1 中已有对话和未读回复保留，重新开启后可继续访问。验证范围为 `csat × page-banner`。

**对话归属**：同一站点安装多个产品时，只有创建对话的产品可以读取或领取该回复。打开对话后，消息列表滚动到最新一条，仍可向上查看历史消息。

**契约与边界**：新评分需新鲜 pending-save marker 并遵循独立 suppression。任何需要保存的提交（评分不超过 2 或有评论），保存失败或超过 8 秒时不显示感谢：显示错误、保留输入、可重试；同一横幅的重试沿用同一 submissionId，服务端更新原记录，不新增。评论和邮箱不进分析事件。团队回复在同一站点、同一账号的共享横幅中优先于新评分。查找只读：GET 直接带回提示内容，不计数。提示渲染且标签页可见后，才发一次计数请求（带 reference 和 replyId），同一时刻发送事件 `csat_reply_displayed`；每次挂载各一次，不重试。服务端只在仍是当前回复、状态为已回复、属于本人且未满三次时加 1，每条回复计满三次后不再返回。查找超过 1.5 秒时先让其他横幅选择位置，请求继续：没有横幅占位时，关闭 iframe 前最多等到第 8 秒，结果到了就显示；已有横幅占位时不替换，只在 localStorage 记一个不含内容的标记（按产品、站点、账号区分），下次打开先等到结果或 8 秒再决定位置，提示显示或服务端答复没有回复时清除。付费提醒和 team-share 占位时不查找。例外：几个页面同时打开时，每多一个页面最多多显示一次；计数请求没有送达时，该次显示不计入三次。旧版前端的 `PUT {}` 仍在领取时计数，所有产品的已安装版本都不再发送后删除。解决前已在传输中的响应可能仍会显示。对话最多读取最新 50 条消息，评分只显示在开启对话的消息上。评论、对话和邮箱保存在 D1，Mixpanel 继续接收评分。尽管部分事件上报 surface=editor，实际 UI 在 Page banner。

**代码证据**：[src/components/CSAT/CsatBanner.vue](src/components/CSAT/CsatBanner.vue)；[src/utils/csat.ts](src/utils/csat.ts)；[src/routes/pageBanner.ts](src/routes/pageBanner.ts)；[src/components/CSAT/csatFollowupTransport.ts](src/components/CSAT/csatFollowupTransport.ts)；[functions/api/csat-followup.ts](functions/api/csat-followup.ts)。慢请求、计数和展示的端到端回归：[src/routes/csatReplyNotice.spec.ts](src/routes/csatReplyNotice.spec.ts)（真实组件、接口和 D1 迁移，模拟网络；未在 staging 或 Confluence 实测）。

<a id="f61"></a>
### F61 · 定向调查 — `targeted-survey`

**能力**：在其他 banner 不展示时获取符合条件的服务端调查。

**交互面**：`page-banner` G。

**契约与边界**：Lite/Full 已认证用户；调查须未过期，支持邀请、多选、可选详情、发送/重试/关闭及跨 origin claim/terminal 协调。不把有调查定义等同于每次页面访问都会展示。Lite 并行读调查和欢迎分配。命中调查即返回，不等待欢迎资格。未命中时只接收下一轮计时器触发前就绪的分配，Full 不查分配。见 [调查优先级和提交重试](tests/e2e-tests/tests/insert/targeted-survey.spec.ts)。

**代码证据**：[src/routes/pageBanner.ts:153](src/routes/pageBanner.ts#L153)；[src/features/targetedSurvey/survey.ts:48](src/features/targetedSurvey/survey.ts#L48)；[src/components/TargetedSurvey/TargetedSurveyBanner.vue:3](src/components/TargetedSurvey/TargetedSurveyBanner.vue#L3)；[src/components/TargetedSurvey/TargetedSurveyBanner.vue:159](src/components/TargetedSurvey/TargetedSurveyBanner.vue#L159)。

<a id="f62"></a>
### F62 · 产品更新发现 — `whats-new`

**能力**：在 Page banner 展开更新，并进入每项说明。

**交互面**：`page-banner` G。

**契约与边界**：由 audience、release window、impression 和 dismissal 条件决定，与 paywall banner 的当前可见性规则不同。

**代码证据**：[src/utils/whatsNew/state.ts:138](src/utils/whatsNew/state.ts#L138)；[src/components/WhatsNew/WhatsNewBanner.vue:8](src/components/WhatsNew/WhatsNewBanner.vue#L8)；[src/components/WhatsNew/WhatsNewBanner.vue:129](src/components/WhatsNew/WhatsNewBanner.vue#L129)。

<a id="f63"></a>
### F63 · Diagramly Aide 问答 — `ai-aide`

**能力**：独立 byline 聊天中的 prompt、历史对话、回答和错误。

**交互面**：`aide` ●。

**契约与边界**：通过 /diagramly/chat 发问并显示回答；未发现把答案直接应用到当前图表的绑定，不把它当 editor AI Chat。

**代码证据**：[src/routes/aiAide.ts:8](src/routes/aiAide.ts#L8)；[src/components/react/AiAide.jsx:68](src/components/react/AiAide.jsx#L68)；[src/components/react/AiAide.jsx:146](src/components/react/AiAide.jsx#L146)；[src/components/react/AiAide.jsx:154](src/components/react/AiAide.jsx#L154)。

<a id="f64"></a>
### F64 · 外部 MCP 接入设置 — `connect-mcp`

**能力**：显示接入命令、服务 URL 和上下文 prompt，供外部 Agent 使用。

**交互面**：`inline-viewer` G；`fullscreen-viewer` G；`home-feed` G；`connect-mcp-dialog` ●；`embedded-viewer` G；`page-editor-preview` G；`dashboard` G。

**契约与边界**：查看器按图表 ID 生成 prompt，Home 按站点生成 recent-diagrams prompt；文字图种和 agent-link-enabled 等条件决定入口。当前 RELAY_SESSIONS_ENABLED=false，所以实际设置流是 headless OAuth，不是 CL-token/live rail。

**代码证据**：[src/components/Viewer/GenericViewer.vue:1030](src/components/Viewer/GenericViewer.vue#L1030)；[src/components/Viewer/GenericViewer.vue:2303](src/components/Viewer/GenericViewer.vue#L2303)；[src/composables/agentLink/connectInstructions.ts:65](src/composables/agentLink/connectInstructions.ts#L65)；[src/composables/agentLink/connectInstructions.ts:81](src/composables/agentLink/connectInstructions.ts#L81)；[src/components/HomepageFeed/HomepageFeedCard.vue:327](src/components/HomepageFeed/HomepageFeedCard.vue#L327)；[src/components/Viewer/ForgeEmbedViewer.vue:12](src/components/Viewer/ForgeEmbedViewer.vue#L12)；[src/components/Viewer/GenericViewer.vue:12](src/components/Viewer/GenericViewer.vue#L12)。

<a id="f65"></a>
### F65 · Agent 用户授权 — `agent-authorization`

**能力**：登录 Atlassian、按客户端允许/拒绝、返回账户与切换账户。

**交互面**：`oauth-consent` ●；`external-agent` G；`oauth-protocol` G。

**契约与边界**：浏览器绑定同意；read/write scopes 分离，访问范围是同意用户可访问的 site/page。令牌刷新、客户端身份和 grant 检查是写入前置，不是 app-wide 越权访问。 OP 把授权协议与 OS 的 consent UI、AM 的 Bearer MCP 调用分开：公开发现文档、客户端注册、PKCE code／redirect 绑定及 refresh ledger 各有失败与重放契约。MCP 未授权请求返回 discovery challenge 只验证 AM 的挑战响应，未读取发现文档，不能算 OP 的完整 E2E。 **验证状态**：关系登记核实了源码及已有测试边界；候选 API 集成证据见非 UI 覆盖边界追加说明，未验证生产或第三方链路。

**代码证据**：[functions/agent-link/oauth/consent.ts:43](functions/agent-link/oauth/consent.ts#L43)；[functions/agent-link/oauth/authServer.ts:374](functions/agent-link/oauth/authServer.ts#L374)；[functions/agent-link/oauth/authorize.ts:1](functions/agent-link/oauth/authorize.ts#L1)；[functions/agent-link/oauth/headlessMcp.ts:589](functions/agent-link/oauth/headlessMcp.ts#L589)；[functions/agent-link/oauth/discovery.ts:1](functions/agent-link/oauth/discovery.ts#L1)；[functions/agent-link/oauth/token.ts:1](functions/agent-link/oauth/token.ts#L1)。

<a id="f66"></a>
### F66 · Agent 发现与读取 — `agent-read`

**能力**：list_sites/list_diagrams/read_diagram/read_page/get_status。

**交互面**：`external-agent` G。

**契约与边界**：按用户授权资源检查站点成员和页面访问；读取的图表类型与 MCP Apps 能呈现的类型不同。缺 grant、受限页面、未知站点和刷新失败是独立失败情况。

**代码证据**：[functions/agent-link/oauth/headlessTools.ts:128](functions/agent-link/oauth/headlessTools.ts#L128)；[functions/agent-link/oauth/headlessTools.ts:218](functions/agent-link/oauth/headlessTools.ts#L218)；[functions/agent-link/oauth/headlessTools.ts:287](functions/agent-link/oauth/headlessTools.ts#L287)。

<a id="f67"></a>
### F67 · Agent 创建、更新和页面写入 — `agent-write`

**能力**：创建/更新图表与标题，创建/替换 Confluence 页面正文。

**交互面**：`external-agent` G。

**契约与边界**：图表创建同时存正文并追加宏；需要匹配真实安装的宏身份。写工具需要 diagram.write，处理版本冲突、重复和数据丢失保护。canonical type 包含 Markdown/AsyncAPI，但执行还受变体能力限制；工具描述文本较窄，不作为执行能力的唯一依据。create_diagram 先 POST custom content，再 PUT 页面，两个步骤不具备原子性。页面更新被拒绝、冲突或失败时尝试 DELETE 回滚；回滚失败会报告 contentId／orphaned，可能留下已保存但未放置的正文。当前代码注释记录删除权限范围不足，不能承诺每次回滚成功。创建／更新没有同步 PNG 或 JSON 附件调用，导出图像和快照可能缺失或滞后，需适用的后续渲染／保存路径维护。依赖 F49 的放置恢复、F39 的附件导出和 F40 的快照后备；这些依赖不代表 AM 直接提供对应 UI。**待 UI 验证**：遗留正文是否进入 byline 未放置清单，以及后续附件补齐和文档导出结果。

**代码证据**：[functions/agent-link/oauth/headlessTools.ts:179](functions/agent-link/oauth/headlessTools.ts#L179)；[functions/agent-link/oauth/headlessTools.ts:226](functions/agent-link/oauth/headlessTools.ts#L226)；[functions/agent-link/oauth/headlessTools.ts:461](functions/agent-link/oauth/headlessTools.ts#L461)；[functions/agent-link/oauth/headlessTools.ts:900](functions/agent-link/oauth/headlessTools.ts#L900)；[functions/agent-link/oauth/headlessTools.ts:1168](functions/agent-link/oauth/headlessTools.ts#L1168)；[functions/agent-link/updateDiagramGuard.ts:1](functions/agent-link/updateDiagramGuard.ts#L1)。[functions/agent-link/oauth/headlessTools.ts:800](functions/agent-link/oauth/headlessTools.ts#L800)；[functions/agent-link/oauth/headlessTools.ts:985](functions/agent-link/oauth/headlessTools.ts#L985)；[functions/agent-link/oauth/headlessTools.ts:1021](functions/agent-link/oauth/headlessTools.ts#L1021)；[src/forgeIndex.ts:1224](src/forgeIndex.ts#L1224)；[src/forgeIndex.ts:636](src/forgeIndex.ts#L636)。

<a id="f68"></a>
### F68 · MCP Apps 工具结果预览 — `mcp-app-preview`

**能力**：在外部 MCP 宿主 iframe 中呈现读/写工具返回的图表。

**交互面**：`external-agent` ↗；`mcp-app-view` ●。

**契约与边界**：支持 ZenUML/Mermaid/PlantUML/Graph/OpenAPI；AsyncAPI/Markdown/Embed 有明确 unsupported 状态。宿主握手、加载、CSP 和渲染失败单独处理；不直接接 Forge 编辑器或正文持久化。OpenAPI 禁止 Try it out 和外部 validator。

**代码证据**：[functions/agent-link/oauth/mcpApps.ts:77](functions/agent-link/oauth/mcpApps.ts#L77)；[src/mcp-app-view.ts:201](src/mcp-app-view.ts#L201)；[src/mcp-app-view.ts:229](src/mcp-app-view.ts#L229)；[src/mcp-app-view.ts:252](src/mcp-app-view.ts#L252)。

<a id="f69"></a>
### F69 · 空间演示页 enrollment — `demo-enrollment`

**能力**：Diagramly 管理员提交空间，触发演示页创建流程并查看状态。

**交互面**：`admin-demo` G。

**契约与边界**：显示 success/already-existing/in-progress/error；当前 CI 生成 Diagramly admin 模块，而 local forge-wizard 删除整个 globalSettings，存在入口生成漂移。本地图标/源码存在不足以判定某次生成包有该入口。

**代码证据**：[src/components/Admin/CreateDemoPage.vue:3](src/components/Admin/CreateDemoPage.vue#L3)；[src/components/Admin/CreateDemoPage.vue:67](src/components/Admin/CreateDemoPage.vue#L67)；[manifest.yml:458](manifest.yml#L458)；[.github/workflows/staging-deploy.yml:432](.github/workflows/staging-deploy.yml#L432)；[.github/workflows/release.yml:212](.github/workflows/release.yml#L212)；[scripts/forge-wizard.mjs:210](scripts/forge-wizard.mjs#L210)。

<a id="f70"></a>
### F70 · 下载诊断信息 — `diagnostic-download`

**能力**：通过查看器 More 菜单取得调试包。

**交互面**：`inline-viewer` ●；`fullscreen-viewer` ●；`embedded-viewer` G；`page-editor-preview` G。

**契约与边界**：同一 More 菜单中的宏版本浏览见 [F83](#f83)。**验证状态（本 PR）**：单元测试覆盖；Lite `pr-1432` 环境实测通过：内联与 Fullscreen 的 More 菜单，1440 与 1728，有无 zenumlDebug 各一次（2026-12-05）。专用 AsyncAPI raw fullscreen 没有通用 More 菜单的自动继承。AsyncAPI raw fullscreen 不挂载通用 More／诊断下载；内联 Fullscreen 交接不会自动补齐这些能力。**待 UI 验证**：此路径的菜单和诊断入口表现。**窄宏（#1600、#1614）**：内联及嵌入 More 弹层打开时在 viewer frame 与 iframe 可视区的交集内留出 4 px；保留正常宽度的布局；只有放不下未换行菜单时才限宽、仅在单词边界换行，空间矮时菜单内滚动。Storybook 已用 99 和 197 px 的 Sequence 嵌入复现并验证（`tests/ui-details/header-more-fit.spec.ts`）；部署后的逐格状态见 PR 截图矩阵。定位代码：[src/components/Viewer/menuKeyboard.ts:94](src/components/Viewer/menuKeyboard.ts#L94)，文字换行：[src/components/Viewer/OverflowMenu.vue:142](src/components/Viewer/OverflowMenu.vue#L142)。stage 仍按 main 的标题规则选；只有标题栏各控件的宽度之和超出栏宽时才逐级处理，且在同一次计算里选定（不按帧逐级试探，不读渲染后标题栏的右端位置，所以与 frame 是否比栏宽、标题栏是否被横向滚动、何时点击都无关，#1600 重做）：先升到剩余的 stage（无 Source 的 Graph 也可到 stage 3，把 Connect MCP 移入 More），再按 Edit → Refined → Fullscreen → zoom 的顺序把控件移入 More；More 本身永远留在行内。标题栏在 main 能放下的宽度与 main 完全一致（标题截断不触发移动）。More 内顺序：移入的控件（Edit、Refined、Fullscreen、Connect MCP、Zoom in／Zoom out），再是该图类型自己的项（如 Relationship highlights），再是原有项。199–760 px 宽度扫描与 main 对比见 PR 和 `tests/ui-details/header-sweep.spec.ts`；首帧起不再变化、嵌入宏里图比栏宽时 Edit 仍在行内，见 `tests/ui-details/header-settle.spec.ts`。

**代码证据**：[src/utils/viewerHeaderLayout.ts:163](src/utils/viewerHeaderLayout.ts#L163)；[src/components/Viewer/GenericViewer.vue:2029](src/components/Viewer/GenericViewer.vue#L2029)；[src/components/Viewer/GenericViewer.vue:2454](src/components/Viewer/GenericViewer.vue#L2454)；[src/components/Viewer/ForgeEmbedViewer.vue:12](src/components/Viewer/ForgeEmbedViewer.vue#L12)；[src/components/Viewer/GenericViewer.vue:12](src/components/Viewer/GenericViewer.vue#L12)。[src/forge-asyncapi-viewer.ts:92](src/forge-asyncapi-viewer.ts#L92)；[src/forge-asyncapi-viewer.ts:155](src/forge-asyncapi-viewer.ts#L155)；[src/forge-asyncapi-viewer.ts:171](src/forge-asyncapi-viewer.ts#L171)；[src/forgeIndex.ts:1630](src/forgeIndex.ts#L1630)；[src/utils/viewerHeaderLayout.ts:165](src/utils/viewerHeaderLayout.ts#L165)；[src/components/Viewer/GenericViewer.vue:607](src/components/Viewer/GenericViewer.vue#L607)。

<a id="f71"></a>
### F71 · 宏内容独立查看与全屏导航 — `fullscreen-navigation`

**能力**：从宏或列表打开独立图表查看模态框，并返回原宿主。

**交互面**：`inline-viewer` ↗；`page-editor-preview` G；`embedded-viewer` G；`byline-diagrams` ↗；`api-dashboard` ↗；`fullscreen-viewer` ●；`api-document-viewer` ●。

**契约与边界**：GenericViewer 的 Fullscreen 入口、byline 的 fullscreen 模式、API Dashboard 的 viewer 模式是三条明确路径。API Dashboard 虽使用 fullscreen 尺寸，但 macroMode=viewer 不等于 fullscreen-viewer；AsyncAPI 与 OpenAPI 的内部操作仍由各自模式决定。内联标题栏在 stage 3 仍溢出且 Edit、Refined 已移入 More 后，Fullscreen 入口也移入 More（#1600，见 F70）。AsyncAPI 内联 Fullscreen 进入 raw React modal 并渲染规范；它不具备通用 Viewer 的 ExportWorkspace／More，恢复 gate 也未覆盖此分支。**待 UI 验证**：真实交接画面、操作入口及访问限制，分别见 F34／F57／F70。

**代码证据**：[src/components/Viewer/GenericViewer.vue:345](src/components/Viewer/GenericViewer.vue#L345)；[src/forgeIndex.ts:1630](src/forgeIndex.ts#L1630)；[src/components/Byline/BylineDiagrams.vue:923](src/components/Byline/BylineDiagrams.vue#L923)；[src/components/AsyncApiDashboard/AsyncApiDashboard.vue:592](src/components/AsyncApiDashboard/AsyncApiDashboard.vue#L592)；[src/model/ApWrapper2.ts:1513](src/model/ApWrapper2.ts#L1513)。[src/forge-asyncapi-viewer.ts:92](src/forge-asyncapi-viewer.ts#L92)；[src/forge-asyncapi-viewer.ts:155](src/forge-asyncapi-viewer.ts#L155)；[src/forge-asyncapi-viewer.ts:171](src/forge-asyncapi-viewer.ts#L171)；[src/forgeIndex.ts:1630](src/forgeIndex.ts#L1630)。

<a id="f72"></a>
### F72 · 运维分析与报表 — `analytics-exploration`

**能力**：报表、筛选、事件明细、保存视图 CRUD 和 CSV 导出。

**交互面**：`analytics-console` B。

**契约与边界**：analytics.html 被 Vite 构建，但未找到 Forge 模块或产品菜单链接；部署的访问控制未在本次代码检查中验证。它不是 customer Dashboard 或 Plan and usage。

**代码证据**：[analytics.html:10](analytics.html#L10)；[src/analytics-page.ts:5](src/analytics-page.ts#L5)；[vite.config.mjs:64](vite.config.mjs#L64)；[src/components/Analytics/AnalyticsDashboard.vue:20](src/components/Analytics/AnalyticsDashboard.vue#L20)；[src/components/Analytics/AnalyticsDashboard.vue:193](src/components/Analytics/AnalyticsDashboard.vue#L193)；[src/components/Analytics/AnalyticsDashboard.vue:420](src/components/Analytics/AnalyticsDashboard.vue#L420)。

<a id="f73"></a>
### F73 · 运维空间许可证操作 — `space-license-admin`

**能力**：激活、列出、过滤、停用、重新激活空间许可证。

**交互面**：`space-license-admin` B；`operator-admin-api` G。

**契约与边界**：/admin/ 使用运维凭证，不等于 Confluence space-admin UI；具体权限取后端认证，禁止在本文记录真实客户、凭证或操作记录。 OAA 表示 Space License 的 GET／POST／DELETE 运维 API：独立 admin Bearer 校验，配置缺失、认证失败、方法不支持分别返回错误。与 Fullscreen support API 虽同属运维入口分类，凭证与授权规则仍按能力隔离；HTML 管理页通过不代表直接 API 的拒绝路径已覆盖。 **验证状态**：关系登记核实了源码及已有测试边界；候选 API 集成证据见非 UI 覆盖边界追加说明，未验证生产或第三方链路。

**代码证据**：[public/admin/index.html:70](public/admin/index.html#L70)；[public/admin/index.html:149](public/admin/index.html#L149)；[public/admin/index.html:213](public/admin/index.html#L213)；[public/admin/index.html:256](public/admin/index.html#L256)；[public/admin/index.html:279](public/admin/index.html#L279)；[functions/api/space-license.ts:1](functions/api/space-license.ts#L1)；[functions/api/space-license.ts:202](functions/api/space-license.ts#L202)。

<a id="f74"></a>
### F74 · 运维缓存诊断 — `metrics-inspection`

**能力**：按目标和可选空间查看指标缓存与诊断。

**交互面**：`metrics-inspector` B。

**契约与边界**：独立 metrics-inspect 入口；与产品内的站点用量/图表清单功能区分。本文只记录接口与契约，不保存任何实际租户查询结果。

**代码证据**：[public/admin/metrics.html:100](public/admin/metrics.html#L100)；[public/admin/metrics.html:140](public/admin/metrics.html#L140)；[functions/admin/metrics-inspect/index.ts:1](functions/admin/metrics-inspect/index.ts#L1)。

<a id="f75"></a>
### F75 · 应用首次出现上报 — `first-seen-telemetry`

**能力**：在共享 Page banner 生命周期中发送带应用身份的 app_first_seen，支撑活动识别与首次出现统计。

**交互面**：`page-banner` A。

**契约与边界**：源码在决定是否显示 banner 前调用，不要求页面存在宏；账号缺失不发送，30 天 marker、失败 backoff 和响应状态分别控制重试／落标。它不是 paywall 或 onboarding UI。现有远端 relay 测试确认目标 app 的请求与成功响应；synthetic relay predicate 仅为测试适配器检查，不冒充该产品场景。未在本轮执行真实请求。

**代码证据**：[src/forgeIndex.ts:219](src/forgeIndex.ts#L219)；[src/utils/firstSeen/firstSeenPing.ts:137](src/utils/firstSeen/firstSeenPing.ts#L137)。

<a id="f76"></a>
### F76 · 渲染事件与阶段遥测 — `render-telemetry`

**能力**：在宏查看器记录 macro_viewed 的身份、渲染耗时及可用的内容加载阶段。

**交互面**：`inline-viewer` A。

**契约与边界**：事件不是渲染成功证明；OpenAPI 内容失败也可上报，时序需等内容加载结算。Graph／OpenAPI 的 fetch_ms 归实际读取方，正文读取与异步 PNG 附件工作分开。现有测试检查一次事件、product_type、duration_ms、fetch_ms 及 custom_content_fetch_ms，不等于检查图像可见。这里只登记已追踪的内联宿主，其他宿主不因引用同一个 helper 自动扩列。非空 Mermaid／Draw.io 内联图在首个可测布局时记录 `initial_scale_ratio`（1 = 原尺寸），不含后续缩放或全屏、嵌入、编辑预览，不改抽样。

**New Customers 看板采集**：在 Mixpanel 重复浏览抽样之前，按浏览器、站点、宏实例和 Sydney 日领取一次 D1 浏览上报。同一页面的浏览在 Forge iframe 之间合批，每批最多 50 条。服务端用已验证的 FIT 归因，按服务端 UTC 接收时间写入专用 D1 表。浏览器渲染和保存无须等待采集。测试覆盖 Sydney 日切、允许事件、身份归因和幂等；线上覆盖以 [只读接口与水位](docs/analytics/macro-dashboard.md) 为准。

**SDK 加载边界**：所有 Mixpanel 调用都经 `mixpanelClient.ts` 的唯一 SDK 实例（async-modules 加载器，不含回放录制器）；`trackAnalyticsEvent.ts` 与旧版 `window.ts` 两处 `mixpanel.init` 共用它。改动这层（SDK 入口、init 配置）时，iframe 启动由 `@smoke` 覆盖，事件经 SDK 发出由本 Feature 的 `fetch-phase-telemetry.spec.ts` 覆盖（PR #1265 的选择依据）。会话回放录制器改为在录制开始时才以同源 `<script>` 加载（`recorder_src`）：这条按需加载路径（如 `feedback-report` × `feedback-dialog` 强制录制）没有注册的 E2E 覆盖，只在 lite-stg 手动验证过（2026-11-21：录制器 200、无 CSP 报错、`/record` 上传 200）。

**代码证据**：[src/utils/analytics/mixpanelClient.ts:36](src/utils/analytics/mixpanelClient.ts#L36)；[src/utils/analytics/mixpanelClient.ts:42](src/utils/analytics/mixpanelClient.ts#L42)；[src/utils/analytics/trackAnalyticsEvent.ts:388](src/utils/analytics/trackAnalyticsEvent.ts#L388)；[src/utils/window.ts:29](src/utils/window.ts#L29)；[src/utils/analytics/trackRenderTime.ts:75](src/utils/analytics/trackRenderTime.ts#L75)；[src/utils/viewerBootstrap.ts:156](src/utils/viewerBootstrap.ts#L156)；[src/components/Viewer/OpenApiViewer.vue:87](src/components/Viewer/OpenApiViewer.vue#L87)；[src/components/Viewer/ForgeGraphViewer.vue:209](src/components/Viewer/ForgeGraphViewer.vue#L209)。

<a id="f77"></a>
### F77 · 渲染器资源空闲预取 — `renderer-prefetch`

**能力**：在宏完成渲染后的空闲时段，或共享 Page banner 空槽关闭前，预热后续渲染器资源。

**交互面**：`inline-viewer` A；`page-banner` G。

**契约与边界**：宏宿主排除自己的已加载图种；PB 只在 banner 与 survey 均未占位的 none 分支运行。受每部署／浏览器 throttle、saveData、网络与可见性等守卫限制，无现行 Forge flag 门槛。DrawIO 资源、ZenUML／OpenAPI chunk 和 Mermaid import-warm 各有路径；PlantUML 无对应浏览器渲染包。local preview 测试直接调用 host=macro 的真实 helper，验证资源响应、Mermaid warming 和二次 no-op；未验证 Forge 的自动调度、生产 CDN 或 PB 入口。

**代码证据**：[src/utils/analytics/trackRenderTime.ts:104](src/utils/analytics/trackRenderTime.ts#L104)；[src/forgeIndex.ts:242](src/forgeIndex.ts#L242)；[src/utils/prefetch/rendererPrefetch.ts:93](src/utils/prefetch/rendererPrefetch.ts#L93)。

<a id="f78"></a>
### F78 · Mermaid 图上编辑 — `mermaid-inline-edit`

**能力**：在编辑器预览里双击 Mermaid 图上的标签直接改字，确认后只改写源码中对应的文字；源码编辑区的光标或单行选区落在某个可编辑标签内时，预览在图上框出最小的那个标签。另有每账户、每图种一次的上手引导。

**交互面**：`editor` G；`fullscreen-editor` G。

**契约与边界**（源码审阅基线 `7c8b15f9d`，2026-12-07；只读源码，本轮未运行浏览器）：
- **图种**：只支持 Mermaid sequence（参与者标签、消息文字）和 flowchart（`flowchart` / `flowchart-v2`：节点标签、连线标签）。sequence 的 note 不可编辑。其他 Mermaid 图种、Markdown 里的 Mermaid 代码块、ZenUML／PlantUML 都不挂载这一能力。ZenUML 的图上交互是 [F24](#f24)，与本 Feature 无关；[F10](#f10) 是查看器内改宏标题，也不是这里的图上改字。
- **交互面**：只在 `Workspace.vue` 下的 Mermaid 预览启用。`forgeIndex.ts` 在 `isEditorMode()` 为真时挂载 Workspace，即原生宏配置（`isConfiguring`，ED）和独立全屏编辑器（`macroMode: editor`，FE）。页面内查看器、全屏查看器、嵌入引用查看器、页面编辑态预览、PNG 导出（`modal.openExport` 与采集期间）、byline 预览和 MCP 视图都不注入这个 surface key，也不下载这个模块（动态 import）。display mode 或 `readOnly` 时同样不启用。
- **开关**：没有 Forge flag，也没有 KV 开关；所有变体的编辑器预览默认开启（2026-11-20 的决定，见 [docs/features/mermaid-inline-edit.md](docs/features/mermaid-inline-edit.md)）。要关掉只能撤回 `Mermaid.vue` `startInlineEdit` 里的挂载。
- **可编辑条件**：位置解析器（`sourcemap/`，从上游 jison 语法打补丁生成）必须给出 source map，且与官方 db 一致；屏幕上的 SVG、source map 和 store 中的源码必须是同一份文本。源码含 U+00A0、flowchart 用 ELK 布局或 `htmlLabels: false`，或标签属于 markdown 字符串、shape data、HTML/实体、多条边共用的标签、`click` 目标等情况时，整图或该标签只读，并发出 `editor_inline_edit_unavailable`。
- **写回**：输入过程中只预渲染候选源码，不写 store；Enter 或点到别处才提交，并且只写一次，走与 AI Chat 应用相同的 store 写入。CodeMirror 撤销、草稿和 dirty 状态随之更新。参与者重名、非法字符、空值或源码已变化时拒绝并提示。
- **定位方向**：只有“源码到图”一个方向：CodeMirror 插件发出 `mermaid-source-selection`，预览为最小的匹配标签画框并显示提示；若多个目标并列，不框。代码里没有“点图上标签就移动源码光标”的反向定位；图上编辑改变的是源码文本，不改变光标位置。
- **上手引导**：只在 Forge 中、有 accountId 和 cloudId 时出现，按图种（sequence/flowchart）每个账户一次。已看过的标记存在 Confluence 用户属性 `zenuml-mermaid-inline-intro-v1-<type>` 中，localStorage 只作缓存。AI Chat、Starter gallery、MCP promo 或未放行的编辑器 paywall 遮挡时不显示。
- **Mermaid 12 与布局（issue #1299）**：mermaid 12 把站点默认 `layout` 从 `dagre` 改成了 `elk`，而 `getFlowchartSourceMap` 拒绝 ELK 输出，所以在 12.4.1 下产品自己渲染的 flowchart 全部变成只读、源码光标也不再框图（Storybook 复现：flowchart 的 6 个 play story 全部失败，sequence 不受影响）。修复是在唯一的站点配置 `src/utils/mermaid/mermaidConfig.ts` 的 `MERMAID_CONFIG` 中显式写 `layout: 'dagre'`：在 11.17.2 下等于默认值，不改变任何渲染；在 12 下保持现在的 dagre 布局。图自己在 front matter 或 directive 里要求 ELK 时仍然得到 ELK，并且仍然只读。单元测试的 `loadMermaid` mock 现在用同一个 `MERMAID_CONFIG`，不再复制配置字面量；`sourcemap/siteConfig.spec.ts` 锁住这一点。是否让 Mermaid 12 用 ELK 布局是升级时的另一个决定，需要先让定位代码支持 ELK。升级到 12.4.1 时，边点编码补丁已重切为 `patches/mermaid@12.4.1.patch`，位置解析器按 12.4.1 语法重建，上游语料改为 12.4.1 版本（见 [F22](#f22)）。
- **来源**：sequence 图上编辑来自 PR #1235，flowchart 来自 PR #1246，Esc 竞态修复来自 PR #1258；源码选区在图上的高亮来自 PR #1314，跟随光标来自 PR #1316；上手引导来自 PR #1315（issue #1312）。

**测试覆盖**：
- 单元测试：`src/features/mermaidInlineEdit/**/*.spec.ts`，覆盖 sourcemap、edit、codec 和 ui 的 controller／flowchartController／sourceSelection／renderLoop／mermaidWiring；另有 `src/components/Editor/mermaidSourceSelection.spec.ts` 和 `src/features/mermaidInlineIntro/seen.spec.ts`。
- 集成测试：`src/features/mermaidInlineEdit/integration.spec.ts`，把真实位置解析器和编辑函数放在一起，与官方 Mermaid 12.4.1 解析器对照。只覆盖 sequence。
- Storybook：`Editor/Diagram/MermaidInlineEdit`（sequence、flowchart、源码光标、只读混合）和 `Editor/Diagram/WorkspaceMermaidInlineIntro`（Sequence／Flowchart／Unsupported／EditorUnderPaywall）。
- E2E：`tests/e2e-tests/tests/insert/mermaid-inline-edit.spec.ts`，在原生宏编辑器中覆盖 sequence 与 flowchart 的编辑、Esc、重名拒绝、源码选区到图，以及发布后查看器不提供图上编辑。它带有 `@scenario:mermaid-inline-edit:editor`。`fullscreen-editor` 没有 E2E，选择该配对时需进入 triage 或由手动矩阵覆盖。E2E 通过 `helpers/mermaidInlineIntro.ts` 屏蔽上手引导，所以引导没有 E2E。

**代码证据**：[src/components/Workspace.vue:189](src/components/Workspace.vue#L189)；[src/components/Workspace.vue:204](src/components/Workspace.vue#L204)；[src/forgeIndex.ts:1185](src/forgeIndex.ts#L1185)；[src/model/globals/forgeGlobal.ts:246](src/model/globals/forgeGlobal.ts#L246)；[src/components/Mermaid.vue:84](src/components/Mermaid.vue#L84)；[src/components/Mermaid.vue:216](src/components/Mermaid.vue#L216)；[src/utils/mermaid/mermaidConfig.ts:9](src/utils/mermaid/mermaidConfig.ts#L9)；[src/features/mermaidInlineEdit/ui/surface.ts:12](src/features/mermaidInlineEdit/ui/surface.ts#L12)；[src/features/mermaidInlineEdit/index.ts:26](src/features/mermaidInlineEdit/index.ts#L26)；[src/features/mermaidInlineEdit/types.ts:175](src/features/mermaidInlineEdit/types.ts#L175)；[src/features/mermaidInlineEdit/sourcemap/getFlowchartSourceMap.ts:333](src/features/mermaidInlineEdit/sourcemap/getFlowchartSourceMap.ts#L333)；[src/features/mermaidInlineEdit/sourcemap/getFlowchartSourceMap.ts:364](src/features/mermaidInlineEdit/sourcemap/getFlowchartSourceMap.ts#L364)；[src/features/mermaidInlineEdit/ui/controller.ts:852](src/features/mermaidInlineEdit/ui/controller.ts#L852)；[src/features/mermaidInlineEdit/ui/controller.ts:863](src/features/mermaidInlineEdit/ui/controller.ts#L863)；[src/features/mermaidInlineEdit/ui/sourceSelection.ts:14](src/features/mermaidInlineEdit/ui/sourceSelection.ts#L14)；[src/components/Editor/mermaidSourceSelection.ts:5](src/components/Editor/mermaidSourceSelection.ts#L5)；[src/components/Editor/Editor.vue:85](src/components/Editor/Editor.vue#L85)；[src/features/mermaidInlineIntro/seen.ts:10](src/features/mermaidInlineIntro/seen.ts#L10)；[src/features/mermaidInlineIntro/useMermaidInlineIntro.ts:48](src/features/mermaidInlineIntro/useMermaidInlineIntro.ts#L48)；[tests/e2e-tests/tests/insert/mermaid-inline-edit.spec.ts:120](tests/e2e-tests/tests/insert/mermaid-inline-edit.spec.ts#L120)。


<a id="f79"></a>
### F79 · 入口曝光上报 — `entry-point-exposure`

**能力**：在能让人发现或插入我们宏的入口被展示时（曝光，不是点击）发送 `entry_point_exposed`，让新客户漏斗能区分“从未看到入口”和“看到了但没用”。

**交互面**：`page-editor` A（斜杠菜单与宏浏览器，后端图标请求）；`dashboard` A（Apps 菜单里的应用页）；`get-started` A；`api-dashboard` A（AsyncAPI My API Documents）；`home-feed` A。

**契约与边界**：
- `page-editor`：Confluence 在斜杠菜单或宏浏览器列出我们的宏时，以跨站 `<img>` 请求 `/macro-icon/<name>.png`，后端写一行 D1 `MacroIconRequest`。同一站点、同一变体、同一 UTC 日的第一行发送一次事件（`entry_point_surface: insert_menu`，`exposure_window: site_variant_utc_day`），`distinct_id` 是 `site:<domain>`：请求不带用户，所以只有租户身份。不受 `macro_icon_requested` 每日 1,000 条上限和 12 月 10% 采样影响。只覆盖从后端加载图标的变体：Lite、Diagramly、Full（本 PR 起）；AsyncAPI 和 Embed 宏仍用打包图标，没有曝光。
- 浏览器入口：Home 卡片、Admin Get Started、Apps 菜单应用页、AsyncAPI 空间页，在 Forge 上下文就绪后、挂载 UI 前发送；每账户 × 站点 × 入口 × 浏览器每 30 天一次（localStorage `entry_point_exposed-<site>`），带用户身份；没有 accountId 不发送；存储失败不发送，不抛错。
- 不采样（`OCTOBER_RETAINED_EVENTS`，不在 12 月紧急采样名单）。
- 不覆盖：页面 byline 入口（Confluence 自己渲染，iframe 只在点击后启动；用图标信标会按每次页面浏览计数，超出 D1 每日上限）；`View as diagram` byline（同理）。其他入口已有各自曝光事件：`insert_hint_shown`（page-banner）、`unplaced_banner_shown`、`page_editor_opened`（仅 Lite）。
- **验证状态（本 PR）**：单元测试覆盖去重、身份、采样和路由顺序；UI 和事件到达见 PR 证据。

**代码证据**：[functions/macro-icon/[name].ts](functions/macro-icon/[name].ts)；[src/utils/analytics/entryPointExposed.ts](src/utils/analytics/entryPointExposed.ts)；[src/routes/homepageFeed.ts](src/routes/homepageFeed.ts)；[src/routes/getStarted.ts](src/routes/getStarted.ts)；[src/routes/asyncApiDashboard.ts](src/routes/asyncApiDashboard.ts)；[scripts/forge-wizard.mjs](scripts/forge-wizard.mjs)。

<a id="f80"></a>
### F80 · Lite licence 失效提示 — `licence-inactive-notice`

**能力**：Lite 站点的免费订阅已被取消、应用仍在安装时，在每个宏的查看器底部显示一行提示：图表预计何时停止显示、请站点管理员重新激活，并提供“Copy message for admin”（复制给管理员的英文短消息）。设计稿：Figma Conf App 06.23。

**交互面**：`inline-viewer` G；`page-editor-preview` G（编辑页中的宏预览走同一查看器，同样显示，2026-12-08 在 PR 槽位实测）。`fullscreen-viewer` 不显示（与 LicenseNoticeStrip 现有规则一致）。

**契约与边界**： Lite 限制豁免确认后服务端省略该提示。
- 数据：`KV_FEATURE_FLAGS` 有 `lite-licence-inactive:<cloudId 小写>` = `{"predictedUninstall":"YYYY-MM-DD"}`，由 `conf-first-touch` worker（`workers/first-touch/liteNotice.ts`）每日写入和删除，键带到期时间作兜底；`.claude/skills/uninstall-risk/scripts/lite_licence_inactive_kv.py` 只用于回退或例外，不与 worker 同时写。同一批站点随后由 `workers/first-touch/riskHint.ts` 写入插入提示记录 `insert-hint:site:<子域名>`（`source: uninstall-risk`），只在设置了 `RISK_HINT_SINCE` 时写，见 `docs/features/insert-hint.md`。`/api/space-status`（每次 Lite 宏渲染都已调用）只对 Lite 的 Forge token 读取该键，并以 `liteLicenceInactive` 返回；缺失、格式错或读取失败都不返回。不新增请求，首次打开即显示，无浏览器缓存。
- 显示：仅 Lite；每个宏各自判断；所有读者可见；`LicenseNoticeStrip` basis `lite_licence_inactive`，一行布局（文本可折行，不截断），无水印；窄于 520 px 时链接移到文本下方。优先于按站点的 enforcement 提示（F54 IV）；关闭后同一浏览器 × 站点 3 天内不显示，期间 enforcement 提示照常。
- 日期：`around 13 December`（UTC，含当天）；日期已过仍安装则为 `at any time`。
- 事件：`license_notice_shown`（`license_notice_basis: lite_licence_inactive`、`surface: viewer`、`days_to_uninstall`），沿用该条的每用户 × 站点 × UTC 日去重，不强制 session replay；复制点击发 `license_notice_admin_message_copied`。
- **验证状态（本 PR）**：单元测试覆盖后端键、Lite 门控与失败降级、组合式状态、查看器优先级与全屏、关闭、复制与日期边界；UI 证据见 PR：Storybook（宽、窄、日期已过），PR 槽位查看页与编辑页预览均显示、无水印，复制显示“✓ Message copied”，关闭后刷新仍隐藏。Forge tunnel 未跑（无头浏览器无 CLI 账号登录），由 PR 槽位代替。

**代码证据**：[functions/service/liteLicenceInactive.ts](functions/service/liteLicenceInactive.ts)；[workers/first-touch/liteNotice.ts](workers/first-touch/liteNotice.ts)；[functions/api/space-status.ts](functions/api/space-status.ts)；[src/composables/useCustomerSuccessService.ts](src/composables/useCustomerSuccessService.ts)；[src/components/Viewer/GenericViewer.vue](src/components/Viewer/GenericViewer.vue)；[src/components/Viewer/LicenseNoticeStrip.vue](src/components/Viewer/LicenseNoticeStrip.vue)；[src/features/liteLicenceInactive/state.ts](src/features/liteLicenceInactive/state.ts)。

<a id="f81"></a>
### F81 · 从链接定位到图 — `diagram-link-reveal`

**能力**：页面 URL 带有指向某个宏的参数时，打开页面后该宏把页面滚动到自己并闪一次高亮框（与 byline“Add to page”放置后的定位用同一套 `revealThisMacro`／`followThisMacro`）。这是图上评论（issue #1047）的第一步：评论里的链接会带这些参数；本 PR 只做接收端，没有生成链接的入口。

**交互面**：`inline-viewer` G（URL 带 `zenumlDiagram` 且 `zenumlLocal` 等于本宏 localId）。`fullscreen-viewer`、`editor`／`fullscreen-editor` 不定位（没有可滚动的页面，编辑器不能被移动）。

**契约与边界**：
- 链接格式：`<页面 URL>?zenumlDiagram=<customContentId>&zenumlLocal=<宏 localId>[&dv=<图版本>][&zn=<随机串>]`。每个宏从 `forgeContext.extension.location` 读页面 URL；Confluence 从 `viewpage.action?pageId=` 跳到带标题的 URL 时保留这些参数（lite-stg 2026-12-09 实测）。
- 没有 `zenumlDiagram`（或为空）的 URL 不是我们的链接，不做任何事，即使 `zenumlLocal` 碰巧相同。`zenumlLocal` 不等于本宏 localId 的宏也不做任何事。
- 普通页面加载只做一次字符串查找：不调用模式判断，不读写 sessionStorage，不加载定位代码（`revealDiagram` 动态加载只在匹配时发生）。
- 每个标签页每个链接只定位一次：sessionStorage 键 `zenumlLinkReveal:<localId>|<zn 或 dv 或空>`；刷新同一链接不再闪，`zn` 不同的另一个链接会再次定位。
- 不发埋点事件（`diagram_revealed` 只配对 byline 放置，不复用）。
- 运行位置：`main()` 中查看器加载之后，与 feedback host 同一处；不放在 `loadHeavyComponents` 末尾，因为缓存命中的 sequence 图会在那之前返回。
- **验证状态（本 PR）**：单元测试覆盖参数解析、非本宏与非我方链接、普通加载零开销、每标签页一次、编辑器与全屏不定位；UI 证据见 PR。

**代码证据**：[src/features/diagramLink/linkReveal.ts](src/features/diagramLink/linkReveal.ts)；[src/forgeIndex.ts](src/forgeIndex.ts)；[src/utils/byline/revealDiagram.ts](src/utils/byline/revealDiagram.ts)。

<a id="f82"></a>
### F82 · Lite 欢迎与示例图库 — `lite-welcome`

**能力**：只向已核实、启用试点的 Lite 站点成员展示一次欢迎弹窗。可以手动切换三种示例或去 Apps 全局图库，放大六张示例，并切到订单 OpenAPI 文档。

**交互面**：`page-banner` G（已发布页面，现有提示先判定；关闭或未命中不得留空白宿主）；`welcome-dialog` G（默认 Mermaid，手动切换、关闭与图库交接）；`diagram-gallery` ●（来自欢迎可返回原文，所有 Lite 站点均可直接浏览，与 targeted-survey 无依赖，其他产品不带此入口）。

**契约与边界**：弹窗复用定向调查 GET，依据可信 FIT 标识、有效站点 KV 分组和 D1 原子 claim。无分组时只增加一次 KV 读取，不增加前端请求和桥接调用。缺首次接触记录的站点，仅当分组写明主人对同一 cloud ID 免除时放行；已有记录始终照常核对（`functions/service/welcomePilot.ts` 的 `readPilot`）。缺站点地址不回查 D1。资格和领取均排除 Full 安装和豁免站点。领取及同编号重试在写入语句内复核两种 Full 标识。拿到欢迎分组后才用当前用户身份以 CQL creator 查询各 Lite 自定义内容类型，最多返回一条。当前用户创建且可见的非自动示例阻止弹窗；查询失败、超时或不完整不领取，下页重试。后端领取不按保存图筛站。图库直访仅在本浏览器有本站本账号已展示的实验分组时记录欢迎事件，否则不写访问标记。删除站点分配只停止新准入，既有展示记录仍可归因。分组读到后，首次接触、豁免和 Full 三项核查即与调查读取并行；调查读取结束后分组最多再等 500 ms；分组加核查的期限是请求开始后 1800 ms 与调查读取结束后 1000 ms 中较晚者；读完的 Full 核查耗时记 `welcome_full_status_ms`；三项核查各在 600 ms 未返回时再发一次同样的读，取先成功者，期限不变，领取前复核同样处理，写入从不重发；发过第二次时记 `welcome_read_retries`（哪次先回）；核查超时的 `welcome_skipped` 带未返回项 `welcome_pending_reads`。查询超时下页重试，领取回包丢失时仅同一浏览器凭原尝试编号重试，跨标签页互斥。控制组保留 Insert Hint。弹窗按页签加载由 Mermaid、GraphViewer 和 Swagger UI 生成的静态图。构建校验源码和产物摘要，CI 重新渲染比图。图库用宏的渲染器读取随包发布的 Mermaid 源码、draw.io XML、ZenUML DSL 和 OpenAPI 规范。缩略图与放大视图共用渲染节点。Swagger UI 禁用试调和远程校验。示例不调用 AI，不更改 Confluence 正文或宏。见 [Lite welcome pilot](docs/features/lite-welcome-pilot.md)。

**诊断**：`page-banner` 与 `welcome-dialog` 的终止关卡可记 `welcome_skipped`。仅本次访问已核实分组时才发送；未核实期间最多保留 12 个原因、保留 14 天，供同一浏览器下次核实后按原始发生时间补报。不改变准入、领取或展示。见 [试点诊断口径](docs/features/lite-welcome-pilot.md#skip-diagnostics-and-event-volume)。

**验收矩阵**：`lite-welcome × page-banner` 测欢迎、控制、未分组零 creator 查询、自建或仅编辑他人图、自动示例、查询失败恢复、竞争标签页及其他提示；`lite-welcome × welcome-dialog` 测键盘和鼠标切换、关闭及图库交接；`lite-welcome × diagram-gallery` 测独立进入、放大、OpenAPI、返回及隔日回访。宿主配对回归包括 `targeted-survey × page-banner`、`csat × page-banner`、`paywall × page-banner`，Insert Hint 的编辑态回归使用现有 Storybook 和单元测试。Storybook、Forge Tunnel、CI staging 依序记录 UI 证据，FIT/KV/并发等用端点契约测试补充。

**定向浏览器测试**：[Lite 欢迎与图库 E2E](tests/e2e-tests/tests/insert/lite-welcome-gallery.spec.ts) 覆盖这三个交互对，在本地宿主按 Forge 实测的 648、904、950 像素宽检查三个预览是否完整，验证定稿文案、标题初始焦点、打开即按空格或 Enter、内容超高时空格不滚动、窄窗键盘焦点循环。阻断图库组件时检查六卡骨架，普通入口不加载模板；验证真实双标签页互斥、空名单和图库直访不查问卷，SDK 最终载荷检查指针点 X、键盘激活 X、Esc 和宿主关闭分别归因，事件均无地址属性，缩放时检查可视区域内滚动提示。从文档上的欢迎弹窗手动切换到图库，逐一验证六张卡片的渲染器输出与放大前后节点身份，检查 Swagger UI 加载提示、GET、POST、路径参数和试调禁用，返回原文并在刷新后验证未重弹。测试在独立浏览器内模拟试点分组、Confluence creator 响应及一次 claim，真实平台与后端的验证状态见 PR。

<a id="f83"></a>
### F83 · 宏版本历史 — `macro-version-history`

**能力**：通过查看器 More → Version history 或图下方作者列表的 View version history（F44）浏览 Confluence 中已发布的宏版本，单独预览各版图形和源码，也可比较任意两版的源码。编辑者可以将选定版本恢复为新版本，也可以撤销恢复。

**交互面**：`inline-viewer` ↗；`fullscreen-viewer` G。

**契约与边界**：有已发布内容的受支持宏无需开发模式即可打开版本历史。内联入口打开专用 Forge 全屏模态框，由宿主右上角的关闭按钮退出。全屏入口在现有 iframe 内显示历史，左上角的返回箭头回到原查看器。右侧的侧栏图标用于收起或展开版本历史，并保留当前预览和比较选择。文本宏默认显示 Diagram，View changes 默认关闭。开启后切到 Code，与上一条可用版本比较，首版禁用。旧版菜单的 Compare 预选该版与最新版，可改选任意两版。按时间从旧到新显示源码增删，箭头在改动间跳转。Graph 仅提供 Diagram。链接定位到单版或比较结果。恢复前需确认，可填写备注。恢复与撤销均检查编辑权限、宏引用及最新版本号，遇到并发更新则停止写入。列表每行显示写入该版的账号。由 Lite 转换来的图，第 1 版由应用写入，该行下方加一句 `Converted from ZenUML Lite. Created by {原作者}.`；查不到原作者名字时只写前半句。没有 `liteSource`、第 1 版尚未加载、写入人不是应用账号（如 Confluence 复制出的内容）或查不到写入人时，不显示这一句。原作者与写入人在同一个 `users-bulk` 请求里查。

**验证状态**：已登记内联与全屏 E2E 用例。第 1 版的转换说明由 `VersionHistory.spec.ts`、`src/lite-full-conversion.roundtrip.spec.ts` 和 Storybook `ConvertedFromLite` 覆盖，没有 E2E。2026-12-21 在 Lite Storybook 验证了两个入口、单版预览、源码复制、相邻版差异、四个版本的全部六种组合、恢复备注与撤销、只读、首版和加载失败。同日在 Lite 开发站点通过 Forge Tunnel 验证了内联与全屏入口、六版的全部 15 种源码比较、单版及比较链接、首版、Graph 图形预览以及恢复、撤销和刷新回读。修复了 Graph 历史预览为空白和撤销沿用恢复备注的问题。2026-12-22 在同一候选的 Forge Tunnel 和 Lite 开发版 3.35.0 复验了页面入口仅保留宿主关闭按钮、全屏入口返回原查看器、侧栏收展时的焦点和源码比较状态。CI Staging 待验证。

**ZenUML 历史预览（Core 4.15.3）**：预览由 `renderToSvg` 绘制，`ref` 框显示标题（4.13.1 显示源码 `ref("…",A,B)`），空的 `else`／`finally` 不再叠在片段标题上，注释里的列表按行显示，均与页面一致；部分图的预览尺寸会变。[VersionDiagram.zenumlCore.spec.ts](src/components/Viewer/VersionDiagram.zenumlCore.spec.ts#L1) 用真实 Core 固定 `ref` 标题。

**代码证据**：[src/components/Viewer/GenericViewer.vue](src/components/Viewer/GenericViewer.vue)；[src/forgeIndex.ts](src/forgeIndex.ts)；[src/components/Viewer/VersionHistory.vue](src/components/Viewer/VersionHistory.vue)；[src/utils/versionHistory.ts](src/utils/versionHistory.ts)。

<a id="f84"></a>
### F84 · 图上评论 — `diagram-comments`

**能力**：读者在查看器里把评论钉在图上（Figma／Miro 式）。评论是宿主页面（或博客文章）的 footer comment，正文最后一行 “On diagram” 链接回到本宏（F81 的链接格式），链接参数里带钉的位置；钉以第一个评论者的首字母和评论数显示在图上，点开是线程卡片（回复、Resolve、Move pin、Copy link），右侧列表分 Open／Resolved。issue #1047 第 2 步，设计见 Figma Conf App 节点 849:553 面板 A–H。

**交互面**：`inline-viewer` G、`embedded-viewer` G（Comment 按钮在查看器标题行末尾，钉、线程卡片、列表在查看器里）；`diagram-comments-modal` ●（宏太小时的 Forge modal）；`feedback-dialog` G（反馈按钮改名 “Report a bug”）。`fullscreen-viewer`（v1 不显示钉）、编辑器、页面编辑器里的宏预览（`extension.isEditing`）、匿名读者没有入口。没有评论权限的读者只读（PR #1575 条目 F26）：看得到钉、线程卡片和列表，标题行只有打开数按钮（打开列表）。

**契约与边界**：
- 开关：Forge feature flag `diagram-comments-enabled`（Lite、Full、Diagramly 各一个），fail-closed。先判断查看器面和 `accountId`，再读开关；开关关闭时不加载评论代码、不发权限请求、不改按钮文案和 CSS、不加事件属性。 读开关不发自己的请求（Division decision 2026-12-10）：Full 用 license notice 在每个查看器里已初始化的同一客户端；Lite、Diagramly 与 session replay 共用本 iframe 的那一次 `initialize`（谁先需要谁发起）。答案按站点（cloudId）存进应用源的 localStorage，只在当天（UTC）有效：同一天的重复浏览不发分析事件、不初始化，直接读当天已存的答案；新的一天第一次浏览重新读开关并覆盖。开关打开或关闭最晚在下一个 UTC 日生效（Division decision 2026-12-10 接受）。当天没有存过答案时，本 iframe 自己读一次开关（与 session replay 共用同一次读取，不等分析事件；PR #1575 缺陷 F：以前要等被抽样的分析事件触发初始化，重复浏览可能整天没有评论）；读取失败按关闭处理，不保存。只保存成功的读取结果。请求被中止或返回空的 200 响应时，`initialize` 不报错，只得到空配置，`checkFlag` 返回默认值；这也算读取失败（PR #1575 第 7 轮测试）：只有开关真的在评估结果里（用 false 和 true 两个默认值各问一次，结果相同）才保存，否则不保存，下一次加载重新读，不重试。同一页面上读取失败的 iframe 等其他 iframe 存下的当天答案（localStorage `storage` 事件），一次成功读取后整页答案一致。
- 权限：读 `GET /wiki/api/v2/{pages|blogposts}/{id}/operations`。有 `create comment` 才有 Comment 按钮、回复框和 Resolve／Reopen（与 Confluence 自己的规则一致，Division decision msg_a31afda7d459）；有 `update page|blogpost` 且有 `create comment` 才有 Move pin。
- 只读读者（PR #1575 条目 F26，owner 2026-12-11，Figma 07.08 面板 H）：能看页面、不能评论的读者看得到钉、线程卡片（评论和回复）和列表（Open／Resolved），没有 Comment 按钮、C 快捷键、评论模式、回复框、Resolve、Reopen、Move pin；标题行只留打开数按钮，点它打开列表；没有打开的线程时标题行什么都不加，chrome-less 宿主也不加 32px 条；行溢出、Comment 被移进 More 时，More 里是 “Comments (N)”，只开关列表。线程卡片的无障碍名称是 “N comments, read only”。`operations` 读取失败时记一次 `diagram_comment_load_failed`（`failure_reason: permissions`）后按只读处理：不隐藏，也不可写。写操作在 store 里也拦住（`startPlacing`、`placeAt`、`postThread`、`reply`、Resolve／Reopen、`movePin` 都不发请求）；Confluence 本身也拒绝这类读者的评论写入（PR #1575 证据）。Report a bug 不改名，仍叫 “Feedback”。匿名读者（没有 `accountId`）和看不到页面的读者不变：什么都没有。代码：`commentGate.ts`、`commentsStore.ts`、`DiagramCommentEntry.vue`、`ThreadCard.vue`、`GenericViewer.vue`、`viewerHeaderLayout.ts`；验证：`commentsStore.spec.ts`、`ThreadCard.spec.ts`、`DiagramCommentEntry.spec.ts`、`PinLayer.spec.ts`、`CommentsModal.spec.ts`、`mountFeedback.comments.spec.ts`、`GenericViewer.spec.ts`、`viewerHeaderLayout.spec.ts`，Storybook `A_ReaderWithoutCommentPermission`。
- 钉的数据（URL 参数，按名读取，未知参数忽略）：`px`、`py` 是钉在绘图框内的百分比（0–100，两位小数），绘图框按渲染器取：sequence 用 `.frame`，Mermaid／PlantUML 用 svg-pan-zoom 的 `.svg-pan-zoom_viewport`，Graph 用 `.graph-viewer-canvas svg > g`；`dv` 是发评论时图的版本；可选 `gp`（Graph 页）、`ml=r`（Mermaid 精排布局）。`px`／`py` 缺失或越界时评论不是钉，只在列表里。
- 类型：sequence、Mermaid、PlantUML、Graph 有钉；OpenAPI、AsyncAPI 只有列表（列表里有新评论框）。Embed 的评论挂在宿主页。Embed 的 Edit 仍按 F02 的页面编辑权限显示，与评论权限分别判断（`header-comment-more.spec.ts`）。
- Resolve：用 Confluence 自己的解决状态。`PUT /wiki/api/v2/footer-comments/{id}` 带 `{resolved}`；读取时看 `resolutionStatus`、`resolutionLastModifierId`、`resolutionLastModifiedAt`。在 Confluence 里解决的线程，查看器重载后钉也消失；在查看器里解决的，Confluence 里同样显示已解决。
- 移动后的位置：存在页面属性 `zenuml-diagram-comments`（`{threads: {<rootCommentId>: {pin?}}}`），不存解决状态。写入用属性版本号：409 时重读、只合并自己的那一条、重试，最多 5 次；不覆盖整张表；不存在的评论的条目在下一次写入时删掉（写入前重读页面评论，读失败就不删）。
- 过期：图的版本比 `dv` 新（或精排布局状态不同）时钉变成琥珀色虚线并在卡片里提示；有页面编辑权限的读者可以 Move pin（作者没有编辑权限时也不能）。
- 图的版本只有一个来源：查看器发布的 attribution（`version`，和正文来自同一次 custom content 响应，随内容缓存一起存）。评论跟随它：缓存首屏换成新内容后，旧钉随之变琥珀色。版本还不知道时（本改动之前写入的缓存条目，等重验证返回）评论不启动，钉不会先画成当前；重验证失败时本次加载没有评论。验证：`forgeIndex.commentPinVersion.spec.ts`（扣住内容请求复现顺序）；真实 Confluence 验证（2026-12-26，whimet6）：30 次热缓存刷新和强制延迟中读到结果的刷新，结束时旧钉仍为绿色的都是 0 次，含 Embed。
- 小宏：放不下 360 × 240 的卡片时打开 `diagram-comments-modal`；宏小于 480 × 320 时钉缩成 16px 圆点。新评论框打开时立即保留选中的钉位。首次读取评论尚未返回时也可提交，迟到的读取不会覆盖刚发表的线程（`CommentsModal.spec.ts`）。
- 钉跟随元素（item 279，只有 ZenUML sequence）：点在元素上时，链接在 `px`／`py`／`dv` 之外多存 `ek`（锚类型：`zs` 语句、`zp` 参与者）、`ea`（键）、`eo`（点在元素框内的百分比 `ox,oy`）；点在空白处与 v1 相同。语句键是结构路径（父级路径、所在分段、kind、from>to、规范化的头部文字前 40 字、相同兄弟中的序号），路径找不到时按指纹（kind、from、to、头部）在全图找；参与者按名字（`data-participant-id`）。从不存 `data-statement-key`、行号或序号。图的版本比 `dv` 新时：找到且确定 → 钉画在元素当前位置，实心；找不到（文字改了、参与者改名、删除）→ 回到存的 `px`／`py`，琥珀色，卡片提示 “The pinned element changed or is gone”；相同元素（twins）→ 画在匹配到的那一个上，琥珀色，提示可能在另一个副本上。版本相同时一律用存的位置。Move pin 到元素上换锚，到空白处清除锚（页面属性里的 `pin` 整体替换）。modal 里的图片点击只存位置。其他类型的 `anchorAt`／`find` 返回空，钉仍是 v1 的位置钉。事件：`diagram_comment_posted` 多一个 `has_element_anchor`。`embedded-viewer` 也记录加载的图版本（[forge-embed-viewer.ts](src/forge-embed-viewer.ts)），所以嵌入的图上的钉同样会变琥珀色或跟随元素。代码：[elementAnchor.ts](src/features/diagramComments/elementAnchor.ts)、[zenumlAnchor.ts](src/features/diagramComments/zenumlAnchor.ts)。验证：`zenumlAnchor.spec.ts` 在真实 @zenuml/core 4.13.1 渲染上跑调查报告的编辑矩阵（插入上方／下方、参与者改名、重排、改文字、包进 loop、删除、twins、只改空白），不出现“确定但指错”；Storybook `Viewer/ElementPins`。
- 读取：只用 v2（经 Forge bridge 调 v1 `/wiki/rest/api/content/*` 返回 410，直接 REST 却是 200）。`GET /wiki/api/v2/{pages|blogposts}/{id}/footer-comments?limit=100` 读顶层评论，跟随 `_links.next` 读完全部（超过 100 条也显示所有钉）；回复只为本图的线程读 `GET /wiki/api/v2/footer-comments/{id}/children`（每个线程多一次请求），只读一层：在 Confluence 里对回复的回复留在 Confluence。
- 提及：新线程默认 @ 图的创建者（可删除）；创建者是 app 账号或就是读者本人时不 @。
- 结果不确定（5xx 或桥接调用没有回答）：先读回（新线程按链接里的 `zn`，回复按作者、正文和时间）；找到算已发表，找不到才提示重试。4xx 是拒绝，不读回。
- 事件：`diagram_comment_thread_opened`、`diagram_comment_load_failed`、`diagram_comment_posted`（`comment_kind`、`has_pin`）、`diagram_comment_post_failed`、`diagram_comment_state_changed`（`state_change`）、`diagram_comment_state_change_failed`；`surface` = viewer／modal。不发评论文字、作者或账号 id。
- 同一标签页点回链：Confluence 不重载宏，查看器每秒读一次页面 URL（只读 Forge context，仅标签页可见时），命中本宏就定位并打开线程。这个监视在通过开关和评论权限入口之后才启动（`mountFeedback.ts`），开关关闭时不轮询，行为与没有本功能时相同（F81 只在页面打开时定位一次）。
- 不在本 PR：按评论时的版本显示旧图、Fullscreen 里的钉、隐藏钉的开关；线程全部解决后在图上重新打开（PR #1575 条目 F12，Figma 07.09，留作后续）。
- **验证状态（本 PR）**：单元测试覆盖链接参数、正文、分页读取、读回、页面属性并发合并、钉的几何换算和卡片定位；Storybook `Viewer/DiagramComments`（A–F、H，带 play 检查；`E_StaleOtherLayout` 检查另一布局的提示文案）；真实产品证据见 PR #1575。查看器把当前 Mermaid 布局和 draw.io 页码写入共享的 `viewerView`（不再经 EventBus，避免评论模块挂载前的事件丢失）；draw.io 宏记录加载的自定义内容版本，钉因此带 `dv`。琥珀色钉的卡片提示区分两种原因：图表改过（版本不同）和放在另一 Mermaid 布局。回链指向 draw.io 另一页上的钉时，查看器先切到钉所在的页（`requestGraphPage`），再选中钉；切页失败才退回列表。列表停靠在图旁时，右边缘的 Report a bug 按钮悬停不再展开（展开会盖住列表）。
- **入口与提示不压图（Figma Conf App 07.10，PR #1575 用户测试 F15、F7、F28、F29、F18、F21）**：Comment 按钮是查看器标题行（`.viewer-edge-top`，40px，本来就有）最后一个按钮，固定宽度、静止时可见、悬停不变大，打开数是按钮组里的第二个按钮（打开列表），不是压在图上的角标；无障碍名称是 “Comment (C), N open”。评论模式下标题区变成提示条（“Click a point on the diagram to comment · Esc to cancel”，`role=status` 的 live region 从一开始就在，模式开始时朗读），图上只留蓝框。没有标题行的宿主（chrome-less，`hideHeader`）只有在评论已启动时才加 32px 条；开关关闭时没有按钮、提示、条，宏高度和以前一样。窄宏里按钮不换行、不重叠，标题先截断（`updateHeaderStage` 按实测宽度计入按钮）。标题行分级收起（`viewerHeaderLayout.ts`）：0 全部带文字；1 Edit、Refined、“Use with AI” 变图标；2 Fullscreen 与 Comment 变图标；3 Source、“Use with AI” 进 More（有 Source 的类型为标题让位；没有 Source 的类型只在行仍溢出时用；draw.io 的 “1 of N” 页码在任何级别都不隐藏，已有控件不给 Comment 让位，PR #1575 第二轮 N6）；溢出（#1608 规则，合并于 PR #1575）：只在宽框（行在栏宽处被裁）里、按宽度算出的行在可用的最后一级仍放不下时，控件按从行尾往前的顺序进 More：Comment（成为 “Comment (N)”，点它开始评论模式；More 里排第一）、Fullscreen、Edit、zoom 组、Refined；More 本身不移动；行放得下时就是 main 的行。More 弹层的定位、限宽和按单词换行沿用 #1614（#1615），“Comment (N)” 窄到 99 px 时只在 “Comment” 与 “(N)” 之间换行；fit-content 嵌入的行不被栏宽裁切（与 main 一样可横向滚动），Comment 留在行尾、不进 More，行不比开关关闭时宽。评论模式保持开始时的级别，除非行不再放得下（列表停靠、出现第一条评论的计数），此时只往上升到第一个放得下的级别。评论模式的提示放不下整句时，看到的是短句（“Click to comment · Esc”；移动钉时 “Click the new spot · Esc”），再窄只显示图标和 “Esc”；“放得下”包括给图标和 “Esc” 留的宽度，不够时标题行先往上升级；最后一级仍放不下时只显示图标（16 px），连图标也放不下时不显示可见提示；朗读和悬停提示仍是整句，任何测量宽度都不截断文字（Conf App 事业部决定，2026-12-11）。Comment 在 More 里时，评论模式下 More 里这一项变成 “Cancel comment”（移动钉时 “Cancel move”），点它结束评论模式，与 Esc 相同；放置评论期间，高亮的 Comment 按钮（“Leave comment mode”，不带计数）占 More 的 28px 位置，行宽不变（N7）。评论图层（钉 + 卡片）的 z-index 是 4，并在图的显示区域顶边裁切：靠近顶边的钉留在原位，但不盖住标题行：在图、标题行（2）和缩放提示（3）之上，在浮动按钮和 Source 面板（5）、对话框（6）、菜单（20）和 Report a bug 遮罩之下。开关关闭时级别和溢出规则与 main 相同（溢出顺序里没有 Comment）。代码：[src/features/diagramComments/headerEntry.ts](src/features/diagramComments/headerEntry.ts)、[src/features/diagramComments/DiagramCommentEntry.vue](src/features/diagramComments/DiagramCommentEntry.vue)、[src/components/Viewer/GenericViewer.vue](src/components/Viewer/GenericViewer.vue)。验证：`GenericViewer.spec.ts` “diagram comments in the header (07.10)”、`DiagramCommentEntry.spec.ts`、Storybook `B_CommentMode`、`A_NarrowMacro`、`Viewer/GenericViewer` 的 “Staged header — comments, inline Graph / embed, Sequence”（`tests/ui-details/header-comment-more.spec.ts`：99、197、261、400 px，作者和评论者，开关关闭对照）；真实产品截图见 PR #1575。

**代码证据**：[src/features/diagramLink/linkReveal.ts](src/features/diagramLink/linkReveal.ts)；[src/features/diagramComments/confluenceComments.ts](src/features/diagramComments/confluenceComments.ts)；[src/features/diagramComments/threadState.ts](src/features/diagramComments/threadState.ts)；[src/features/diagramComments/commentsStore.ts](src/features/diagramComments/commentsStore.ts)；[src/features/diagramComments/pinGeometry.ts](src/features/diagramComments/pinGeometry.ts)；[src/features/diagramComments/PinLayer.vue](src/features/diagramComments/PinLayer.vue)；[src/features/diagramComments/CommentsModal.vue](src/features/diagramComments/CommentsModal.vue)；[src/features/diagramComments/mountDiagramComments.ts](src/features/diagramComments/mountDiagramComments.ts)；[src/features/feedback/mountFeedback.ts](src/features/feedback/mountFeedback.ts)；[src/components/Viewer/GenericViewer.vue](src/components/Viewer/GenericViewer.vue)；[src/forgeIndex.ts](src/forgeIndex.ts)。

## 跨 Feature 的共同边界

| 边界 | 对矩阵判断的影响 | 代码证据 |
| --- | --- | --- |
| 正文与存储 | Confluence custom content 是宏内容文档的系统记录；Cloudflare/D1、统计和 AI 副本是可选支撑，不作为正常渲染/编辑的必需正文存储。 | [src/model/ContentProvider/Persistence.ts:42](src/model/ContentProvider/Persistence.ts#L42) |
| 身份与权限 | 查看器的 Edit 与所有宏内容写入都看页面编辑权限（三态，见 F02）；检查失败时保持旧行为（显示 Edit、允许保存）。它不替代 Confluence 自身的授权。Guest/anonymous 的普通渲染与需要 user token 的远端能力分开。 | [src/features/titleDraft/canEdit.ts:1](src/features/titleDraft/canEdit.ts#L1)；[src/model/ApWrapper2.ts:1782](src/model/ApWrapper2.ts#L1782)；[src/model/sync/backgroundSync.ts:1](src/model/sync/backgroundSync.ts#L1)；[functions/agent-link/oauth/headlessTools.ts:1](functions/agent-link/oauth/headlessTools.ts#L1)；[functions/utils/forgeUserToken.ts:1](functions/utils/forgeUserToken.ts#L1) |
| 配置与正文回写 | Native insert/config 与 viewer/byline 启动的 modal 不具备相同 rebind 能力；复制宏和嵌入重定向必须单独判断。 | [src/forgeIndex.ts:1283](src/forgeIndex.ts#L1283)；[src/forgeIndex.ts:1475](src/forgeIndex.ts#L1475) |
| 异步结果与源版本 | AI 取消、最新语法诊断、Refined source hash、内容缓存、附件采集各自有版本/状态边界，不能因共享 renderer 就统一为一个成功状态。 | [src/services/AIChatSessionService.ts:177](src/services/AIChatSessionService.ts#L177)；[src/components/Editor/Editor.vue:50](src/components/Editor/Editor.vue#L50)；[functions/magic-writeback.ts:70](functions/magic-writeback.ts#L70) |
| 宏与应用可用性 | 模块注册、构建裁剪、编辑入口和实际图种支持共同决定可达性；基于泛化模板或旧文档列出的变体不能覆盖实际判断。 | [manifest.yml:309](manifest.yml#L309)；[scripts/forge-wizard.mjs:40](scripts/forge-wizard.mjs#L40)；[src/forgeIndex.ts:1090](src/forgeIndex.ts#L1090) |
| 后端路由 | 外部 Agent、OAuth、分享、writeback、附件等必须在 Pages allowlist 中；有函数文件不等于入口可路由。 | [public/_routes.json:1](public/_routes.json#L1) |
| 查看器的实际模式门槛 | PEP 仅 isEditing 且无 configuring/inserting 可仍是 display 模式；Workspace hideHeader 预览另算。ADV 的 macroMode=viewer 即使承载 OpenAPI GenericViewer 也不显示通用工具栏。 | [src/model/ApWrapper2.ts:1513](src/model/ApWrapper2.ts#L1513)；[src/model/globals/forgeGlobal.ts:227](src/model/globals/forgeGlobal.ts#L227)；[src/components/Viewer/GenericViewer.vue:12](src/components/Viewer/GenericViewer.vue#L12) |
| 数据与页面一致性 | 正文保存、PNG/JSON 附件、页面放置、索引、计数、后端镜像是不同完成条件；列表可能给出延迟/部分数据。 | [src/model/Attachment.ts:433](src/model/Attachment.ts#L433)；[src/components/PlanUsage/DiagramLocations.vue:202](src/components/PlanUsage/DiagramLocations.vue#L202)；[src/components/AsyncApiDashboard/AsyncApiDashboard.vue:557](src/components/AsyncApiDashboard/AsyncApiDashboard.vue#L557) |
| 后台运行面 | 安装/卸载、page capture、macro count、Full presence、Lite→Full conversion、邮件/webhook 通常先作为前述能力的后端依赖记录；若其中某个对外入口有独立契约，且单列有助于界定 E2E 覆盖，则可登记为非 UI Interface，不因其属于后台就排除。 | [manifest.yml:726](manifest.yml#L726)；[src/full-presence.ts:1](src/full-presence.ts#L1)；[src/lite-full-conversion.ts:1](src/lite-full-conversion.ts#L1) |

## 保留实现、源文漂移与尚未验证的边界

| 项目 | 本轮源码结论 | 证据 |
| --- | --- | --- |
| 旧 UpgradePrompt / Continue editing 阻断 | 模态框、延长表单、advocacy copy、计次等仍有实现；正常 create/edit 判定 shouldBlockActions 恒 false，不能计作当前常规阻断 UI。 | [src/composables/useCustomerSuccessService.ts:60](src/composables/useCustomerSuccessService.ts#L60)；[src/components/UpgradePrompt/UpgradePrompt.vue:30](src/components/UpgradePrompt/UpgradePrompt.vue#L30) |
| 旧编辑侧 >=85 提示 | actionRequired 仍定义/导出，但当前共享 Header 没有对应提示消费，不能从阈值常量推断活跃 UI。 | [src/composables/useCustomerSuccessService.ts:46](src/composables/useCustomerSuccessService.ts#L46)；[src/components/Header/Header.vue:1](src/components/Header/Header.vue#L1) |
| 旧 paywall 关闭与频控描述 | 旧术语表中的“7 天 snooze / impression taper”不能直接作为当前 PaywallWarningBanner 契约；当前模板没有 Dismiss，展示判定也不靠旧 impression 历史。 | [src/components/UpgradePrompt/PaywallWarningBanner.vue:13](src/components/UpgradePrompt/PaywallWarningBanner.vue#L13)；[src/utils/paywall/warningBanner.ts:247](src/utils/paywall/warningBanner.ts#L247) |
| Live relay rail / CL token | RELAY_SESSIONS_ENABLED=false；Connect MCP 当前展示 headless OAuth 设置。live status/rail/reconnect 代码保留，当前矩阵不把它当已接通的会话 UI。 | [src/composables/agentLink/connectInstructions.ts:81](src/composables/agentLink/connectInstructions.ts#L81)；[src/components/Viewer/GenericViewer.vue:1157](src/components/Viewer/GenericViewer.vue#L1157) |
| Second diagram prompt | Vite 构建常量 false；组件与创作者匹配逻辑存在，不能计作默认可达的 onboarding 动作；“恰好一个宏”条件也未实现。 | [vite.config.mjs:115](vite.config.mjs#L115)；[src/components/Viewer/SecondDiagramPrompt.vue:31](src/components/Viewer/SecondDiagramPrompt.vue#L31) |
| Dashboard/Get Started 创建方法 | createFirstDiagram 等方法未绑定到当前可见教程模板；不等于 Dashboard 可以直接创建文档。 | [src/components/GetStarted/GetStarted.vue:161](src/components/GetStarted/GetStarted.vue#L161) |
| Viewer History | 菜单打印版本到 console 并 toast；不属于可浏览/回滚的用户版本 UI。AI Chat 的历史与恢复另有实现。 | [src/components/Viewer/GenericViewer.vue:2454](src/components/Viewer/GenericViewer.vue#L2454) |
| Header Exit | 显式 Exit handler 保留，但当前文字 Header 没有 Exit 按钮；正常宿主关闭仍有草稿刷盘。 | [src/components/Header/Header.vue:1](src/components/Header/Header.vue#L1)；[src/components/Header/Header.vue:439](src/components/Header/Header.vue#L439) |
| AsyncAPI 适用变体 | 当前 manifest、forgeIndex、Vite 和 wizard 已把 page macro/运行时接到 Lite 与 AsyncAPI；专用 AsyncAPI Embed 仍仅 AsyncAPI。旧 CLAUDE/术语表文字曾存在差异；本文记录该源码基线，不宣称生产租户版本。 | [manifest.yml:309](manifest.yml#L309)；[manifest.yml:356](manifest.yml#L356)；[src/forgeIndex.ts:1090](src/forgeIndex.ts#L1090)；[vite.config.mjs:21](vite.config.mjs#L21) |
| Diagramly Admin 生成路径 | CI 保留 Diagramly admin，local wizard 删除 globalSettings，不能只看 base manifest 推断任意包的入口。 | [.github/workflows/staging-deploy.yml:432](.github/workflows/staging-deploy.yml#L432)；[.github/workflows/release.yml:212](.github/workflows/release.yml#L212)；[scripts/forge-wizard.mjs:210](scripts/forge-wizard.mjs#L210) |
| AsyncAPI modal 与通用 Viewer | raw React modal 仍渲染规范；Dashboard View 有条件提供 Edit，fullscreen 无此 Edit。内联 Fullscreen／Export 交到该路径，但它不消费 openExport、不挂载 EX／通用 More；paywall gate 调用落在非 modal 分支，未覆盖该 fullscreen 路径。入口实际表现待 UI 验证（F34／F57／F70／F71）。 | [src/forge-asyncapi-viewer.ts:92](src/forge-asyncapi-viewer.ts#L92) |
| 草稿能力不齐 | 通用 Embed 只确认了 save-on-close，没有同等 load/restore；Studio 单一 document 缓冲不是按身份隔离的恢复系统。 | [src/components/DocumentList/DocumentList.vue:212](src/components/DocumentList/DocumentList.vue#L212)；[src/components/Editor/AsyncApiEditor/AsyncApiStudioEditor.tsx:49](src/components/Editor/AsyncApiEditor/AsyncApiStudioEditor.tsx#L49) |
| Embed 能力继承与 Graph 模式 | 文本 Embed 没有统一传 hideHeader/readOnly，因此保留部分 source/AI-copy/viewport/highlight/export/debug/MCP 接线；Graph Embed 的 graphXml prop 优先级可能绕过 Board published-mode 选择。UI 接线与跨引用写回安全分别验证。 | [src/components/Viewer/ForgeEmbedViewer.vue:12](src/components/Viewer/ForgeEmbedViewer.vue#L12)；[src/components/Viewer/ForgeGraphViewerEmbed.vue:73](src/components/Viewer/ForgeGraphViewerEmbed.vue#L73)；[src/components/Sequence.vue:149](src/components/Sequence.vue#L149) |
| 嵌入的 Edit 语义 | 通用 Embed 不能统一写成“隐藏 Edit”：部分 renderer 未传 hideEdit；AsyncAPI Embed 显式传了 hideEdit。通用路径的两个 edit 监听可各调用 openModal；选择器依赖 view.submit。双打开表现、modal 提交及引用重绑定均待 UI 验证（F31）。 | [src/components/Viewer/GenericViewer.vue:961](src/components/Viewer/GenericViewer.vue#L961)；[src/forge-asyncapi-viewer.ts:186](src/forge-asyncapi-viewer.ts#L186) |
| 预览与运维入口 | Storybook、sandbox、editor/viewer-preview 是开发面；analytics/admin 页面另列运维面。本轮未验证其线上授权和实时开关。 | [vite.config.mjs:53](vite.config.mjs#L53)；[src/editorPreview.ts:1](src/editorPreview.ts#L1)；[src/viewerPreview.ts:1](src/viewerPreview.ts#L1) |

## Opus 意见逐项复核（2026-10-27）

以下结论来自源码核对；本轮只修订文档，未执行真实宿主交互或浏览器端到端测试。“待 UI 验证”不是通过状态。

| 意见 | 核实与文档处理 | 尚未验证 |
| --- | --- | --- |
| 1 · AsyncAPI 全屏／导出交接 | 确认 raw modal 与通用 Viewer 能力不同；补 F34／F57／F70／F71 的导出及 RC 接线缺口，保留规范渲染能力。 | 内联按钮交接画面、导出和访问恢复行为。 |
| 2 · PEP／EV 共享能力漏标 | 补 Retry、归属页脚、Create 引导，以及 PEP 的 PNG／JSON 自动路径。收窄建议：EV 只确认 PNG，未找到 JSON 快照接线，F40 不补 EV。 | PEP 可交互性、条件 UI 呈现及附件实际生成结果。 |
| 3 · Embed Edit | F31 保留 EV 的引用渲染关系并补 Edit → picker；确认两个追加监听及 view.submit 调用。F02 不将引用选择器算作源正文编辑。 | 两次 openModal 的宿主表现、提交错误及重绑定结果。 |
| 4 · 反馈宿主 | 补 F59 的 PEP／EV／条件 DA，保留上下文分类和生成路径差异。 | 新增宿主中的反馈按钮、截图与提交。 |
| 5 · PB／UB | 补 F30／F32 的 PB；F49 说明共用组件及 marker／property、路由优先级差异。 | 两个入口下的放置、复制及粘贴结果。 |
| 6 · BA 完成链接 | 补 F30／F32 的 BA；F50 明确三段 Embed 引用及票据 fallback。未采用“永远只读”的绝对表述，见 F31 的 Edit 边界。 | 实际粘贴和后续编辑。 |
| 7 · RC 宿主及 RF | 补 RC 双宿主定义；F57 的 RF 仅表示场景上下文与升级引导，不代表 RF 提交临时访问请求。 | 跨宿主导航、参数保留和申请结果。 |
| 8 · MCP 写入依赖 | F67 补非原子写入、尽力回滚及附件不随写入同步刷新的边界；关联 F49／F39／F40。 | 孤儿的 byline 可发现性、后续附件补齐及导出结果。 |
| 9 · 跨轴同名 ID | 确认四组同名，但命名空间无冲突；保留 ID，要求标签保留前缀、场景元数据保留 feature／interface 字段。Interface 短码仍全局唯一。 | 无需 UI 验证；本次已接入显式场景投影；可信 controller 的激活状态与真实执行另验，见下节。 |

另已将 `RELAY_SESSIONS_ENABLED` 的两处引用更正到定义行 81。源码链接存在及行号范围有效仅是文档检查，不代表每个链接所述交互均已验证。

## 非 UI 入口的覆盖边界（2026-10-27）

**候选验证追加**：OAuth token 重构候选新增了 [真实 HTTP 集成测试](https://github.com/ZenUml/conf-app/blob/37c2513e72ac32bed480c544c438cb1694646ea5/tests/integration/oauth-token/oauth.test.ts)，[独立 CI 通道已通过](https://github.com/ZenUml/conf-app/actions/runs/40428690131)，共 14 个用例，覆盖 `agent-authorization × oauth-protocol` 与 `agent-authorization × external-agent` 的 token 生命周期服务边界。使用实际 Pages router／middleware、本地 D1／KV，并从 MCP HTTP 校验后续访问；授权码 fixture 不验证浏览器 consent、真实 Atlassian SSO、生产部署或 Cloudflare edge。该证据属于关联候选 PR，尚未合并到本文源码基线；可信选择策略将这两对场景登记到 `oauth-token` API 集成通道；策略尚需先进入可信默认分支，候选代码也必须包含匹配的场景清单，才能在授权的 PR 子工作流中实际执行。独立的路径触发集成工作流可以自行运行，但不能代替该授权通道或浏览器 E2E。

本轮按“能否区分端到端覆盖”补充五类接口，而非枚举所有路由。新增矩阵格是源契约登记，不是 E2E 已覆盖声明；现有标签不自动从 UI 扩大到 API、CLI 或回调，缺少对应执行通道／断言时进入 triage。

| 入口 | 为什么独立 | 现有验证层级与缺口 |
| --- | --- | --- |
| OP · OAuth 协议 | 公共发现、PKCE、token／refresh 与浏览器 consent、MCP challenge 分别验证。 | tokenRoute／authServer 是 mock／handler 检查；liveSmoke 是 opt-in、已有 grant 的凭证读取集成，不是完整 consent／授权协议 E2E。 |
| FRA · Forge Remote API | FIT、user/system credential、业务 payload 与内嵌错误构成独立边界。 | writeback／upload／feedback handler 测试使用替身；UI E2E 不自动证明真实网关、缺 user credential 或全部 API 错误分支通过。 |
| OAA · 运维管理 API | 采用运维 Bearer 凭证，身份来源与 Forge 用户完全不同。 | Space License、recovery support API 有 handler／service 检查；未确认真实运营服务端到端覆盖，各能力凭证不可互换。 |
| OSC · 运维支持 CLI | 参数、origin 限制、dry-run／显式确认和退出状态需要独立验证。 | CLI node-test 注入 fetch／文件，属于 CLI 逻辑与边界检查；未执行真实写请求、发信或扩期，不宣称 live CLI→API→存储 E2E。 |
| PW · 第三方回调 | 服务提供商签名、重复／重放和异步状态不依赖交互用户。 | Stripe handler 使用替身，源码未见时间窗口或事件 ID 去重；邮件 webhook 有独立的验签／重放处理及签名／配置失败检查。尚未验证真实 provider→回调→许可／邮件状态链路。 |

没有为 Forge CLI、wrangler、build/test 脚本各增一列：它们目前是开发／部署或测试编排工具，未发现需要在本产品能力矩阵中单列的客户业务契约。外部 Agent 已代表 MCP 工具调用；同一 MCP 契约从命令行或 GUI 客户端发起，不据外壳重复建列。运维支持 CLI 则确有独立参数和 dry-run 合同，因此单列。

相关测试入口：`functions/agent-link/oauth/tokenRoute.spec.ts`、`functions/agent-link/oauth/liveSmoke.spec.ts`、`functions/magic-writeback.spec.ts`、`functions/forge-upload-attachment.spec.ts`、`functions/api/feedback-report.spec.ts`、`tests/unit/space-license.spec.ts`、`scripts/fullscreen-recovery-support.node-test.mjs`、`functions/api/fullscreen-recovery-webhook.spec.ts`。本轮没有把这些较低层检查改称 E2E，也没有新增不存在的浏览器标签。

## 标签、精确场景与测试投影

1. PR 展示两维业务标签，例如 `feature:editing` 与 `interface:editor`；测试使用对应 `@feature:editing`、`@interface:editor`。`test:triage`、`test:selected`、`test:all-approved` 继续表达流程状态。
2. 决定记录与测试元数据保存带轴名的具体场景对，例如 `{feature: "document-export", interface: "document-export"}`；解析器必须保留两个字段，禁止用无类型 slug 集合代替。同一对是 Feature **AND** Interface；多个明确场景是 **OR**。`(editing, editor)` 与 `(paywall, page-banner)` 是已登记的配对示例；其他配对是否存在必须另看矩阵，不能因为维度标签同时存在而新增产品能力。
3. 一个测试可关联多对场景；与 PR 的场景集合有交集就选入一次。标签列表只展示维度，不能据此生成全部笛卡尔积；父/子界面也不自动扩大。
4. 场景选择叠加已约定的 smoke、直接修改且仍存在的 specs、已知依赖最低覆盖。未知映射、代码不可达、身份/变体/状态边界无法判断时进入 triage；全量决定仍由手动 triage 对当前 commit 作出。
5. `pr-triage` 沉淀可复用的**产品契约与依赖**、更新证据；`pr-labeling` 先读对应 Feature/Interface。产品支持和测试覆盖分栏记录：支持但无测试、已有测试但入口已退役是不同状态。
6. PR 选择器直接读取本文登记的精确场景；测试使用 [维度与原子场景标签](tests/e2e-tests/config/tags.ts)，[覆盖登记](tests/e2e-tests/config/scenario-coverage.mjs) 由实际测试断言和标签约束。`@scenario:<feature>:<interface>` 保留配对，维度标签只展示。未覆盖场景进入 triage；产品有接线不等于已有 E2E。原 [category catalog](tests/e2e-tests/config/categories.mjs) 继续服务 main 的 Jev 和已知依赖最低覆盖；[路径影响投影](tests/e2e-tests/config/impact-map.mjs) 保留原有 floor／上下文用途。实现接入不等于已在 GitHub 激活；授权仍依赖默认分支的可信 controller 与一致的目录指纹。

## 未配对 E2E 的逐项核实

原 12 组的逐项结论、保留原因和源码证据见 [E2E 场景核实登记](docs/policies/e2e-scenario-audit.md)。能确认的产品契约加精确场景标签；开发宿主同时注明 local preview／组件级检查。retired relay、测试适配器、宿主契约、测试编排和当前非阻断行为的负向回归分别登记，不把它们硬套到现行产品能力。标签声明测试覆盖意图，不代表本轮浏览器验证通过。

## 测试证据的定位

以下是可复查的测试入口，不把“存在 spec”当作通过或线上可用证明。本轮是源码审计与文档检查，没有运行浏览器端到端测试。

| 契约族 | 现有测试位置 |
| --- | --- |
| 创建、编辑、配置回写、按格式保存 | `tests/e2e-tests/tests/insert/`、`tests/e2e-tests/tests/fullscreen/`；`tests/e2e-tests/tests/asyncapi/` |
| 渲染、模式、图种与嵌入 | `tests/e2e-tests/tests/render/`；`src/components/Viewer/*.spec.ts`；`src/utils/graph/*.spec.ts` |
| AI / 语法 / 草稿 | `src/components/AIRepair.spec.ts`；`tests/e2e-tests/tests/syntax-validation/`；`src/utils/draftStore.spec.ts`；`src/services/*.spec.ts` |
| 导出与反馈 | `tests/export-modal/`；`src/components/ExportModal/*.spec.ts`；`src/features/feedback/*.spec.ts` |
| Byline / Banner / Plan and usage / Locations | `src/components/Byline/*.spec.ts`；`src/routes/pageBanner.spec.ts`；`src/components/PlanUsage/*.spec.ts`；`tests/e2e-tests/tests/insert/paywall-page-banner.spec.ts` |
| Fullscreen recovery | `src/components/FullscreenRecovery/*.spec.ts`；`src/utils/paywall/fullscreenRecovery*.spec.ts`；`functions/service/fullscreenRecovery*.spec.ts` |
| 外部 Agent / OAuth / MCP Apps | `tests/e2e-tests/tests/agent-link/`；`functions/agent-link/**/*.spec.ts`；`tests/unit/` 的 MCP/view/tool 相关契约 |
| 改动的定向抽查（云端手动启动，不进 smoke 与 PR E2E，不计为格子覆盖） | `tests/e2e-tests/spot/` |

## 本轮源码审阅范围

- 逐类盘点第一方 `src/` 的非 spec/story 源文件、`functions/` 产品入口及服务目录；重点追踪所有 9 个 `src/routes` handler、`forgeIndex` 分支、各格式宿主、Vue/React 编辑与查看组件。
- 对照 `manifest.yml`、`scripts/forge-wizard.mjs`、CI staging/release 的生成/裁剪逻辑、`vite.config.mjs` 和 `public/_routes.json`，区分声明、构建、挂载、条件可达与保留实现。
- 审阅外部 OAuth/MCP、MCP Apps、分享与导出、附件/快照、反馈/调查、用量/许可和独立 admin 页面。CI/agent tooling、内部 Handbook、第三方依赖内部与生产开关状态不伪装成客户界面能力。
- 验证本文稳定 ID 唯一、非空关系只引用已登记 Interface，源码链接存在且行号有效。源码矛盾与可达性限制保留在上表，后续以生成产物和实际 UI 证据进一步收敛。

## 维护规则

新增或调整共享概念时先对齐 `GLOSSARY.md` 的定义，再明确用户行为与可达入口，补 Feature/Interface 和精确场景关系；稳定 ID 的分配、短码和关系清单在本文维护，术语表引用同一个 ID 并解释概念区别。修改某个格子时同步更新它的契约、源代码证据、适用条件和测试覆盖；只改变文案/布局也要检查共享宿主的关联能力。移除入口时保留简短退役说明，避免未来从残留组件重新推断“支持”。

### 标题草稿预览的待分类边界（PR #1153）

Lite 的 `src/routes/pageBanner.ts` 调用 `src/features/titleDraft/offer.ts`，由原生 Forge flag 打开 `macroMode: title-draft` 的独立 modal；`src/forgeIndex.ts` 经 `mountTitleDraft.ts` 挂载 `TitleDraftPanel.vue`。这是页面标题草稿的预览／Add 生命周期，不是 inline-viewer、page-editor-preview 或 Create guide。当前矩阵尚无这一 modal 的独立 Interface；不要根据 render、banner 或 title 名称推导现有配对。

该 panel 调用共享 Mermaid renderer，但不修改 renderer；Add 调用既有 addDraft／Confluence 持久化路径，重载仅针对当前 iframe。PR #1153 的新行为是 pending 加载提示、10 秒慢加载恢复入口、迟到成功、失败／空 SVG 提示以及保留曝光归因的重载和渲染遥测。component/modal 单测覆盖这些状态；Storybook、Forge Tunnel 与 CI Staging 的正常／失败／重载实测见 PR 的不可变证据。Staging 慢资源注入未验证。现有 E2E 没有直接断言该标题草稿 modal，完整回归也不补足这个缺口，不应为现有测试添加虚假的 scenario 标签。

此次人工测试范围采用完整已配置 PR 浏览器回归，检查原生 iframe 初始化、渲染、插入／保存、宿主关闭和 analytics 的周边兼容性，配合上述直接 UI 证据；不能用 smoke 或普通 viewer 的一个配对声称覆盖了标题草稿恢复。后续若新增专门 E2E，应先登记准确产品关系并由真实断言建立覆盖。
