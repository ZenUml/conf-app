# 大段粘贴后的自动修复建议

AI Repair 在错误栏里提供修复建议。用户可以先看修复后的图，再检查源码差异，也可以直接应用。只有点击 **Apply fix** 才会修改编辑器中的代码，保存仍需 **Publish**。

## 用户流程

- Sequence、Mermaid、PlantUML 的 CodeMirror 粘贴，以及 OpenAPI 的 Ace 粘贴，都通过真实编辑器粘贴路径提供上下文。正常键入、打开旧错误内容、AI Chat 写回或程序更新不触发自动请求。
- 初始“大段”阈值为粘贴至少 10 行或 500 个字符，集中定义在 `src/features/autoRepair/session.ts`。它是本轮实验起点，后续可根据 `paste_lines` / `paste_chars` 分布调整；UI 不展示该阈值。
- 启用 `ai-repair-enabled` 且 **Auto repair** 已打开时，粘贴产生的错误持续 2 秒（`AI_REPAIR_ARM_DELAY_MS`）才会触发自动请求。每个源码修订最多自动请求一次。未触发自动请求时，持续报错也可手动点击 **AI Repair**。
- **Auto repair** 开关默认关闭：粘贴后不自动请求，代码不会因粘贴发给 AI。用户打开后才自动修复。以前打开过的浏览器（存储值为 `on`）保持开启；读不到存储时按关闭处理。开关位于展开的错误栏中，在手动入口可用、修复中或失败时显示。浏览器记住偏好。关闭后停止当前由粘贴触发的修复，仍可手动修复。重新开启只影响之后的粘贴。
- 生成和校验期间可点 **Cancel** 停止等待。请求、校验、预览和应用都绑定文档对象、文档 ID、类型、源码及修订号。继续编辑、切换文档或类型、关闭编辑器会停止本地轮询并丢弃迟到结果。远端已接收的任务可能继续运行。
- 失败后可点 **Retry** 重试，或点 **Dismiss** 结束本次修复。展开时恢复 **AI Repair** 和原来的 **Auto repair** 设置，最小化时只留错误图标。原文、错误信息和自动修复偏好保持不变，同一次粘贴不会再次自动请求。手动点击 **AI Repair** 会发起一次新修复，后续符合条件的粘贴仍可触发自动修复。

## 预览、检查与应用

1. 候选必须非空、有改动、通过语法校验并成功渲染。错误栏显示 **AI fix ready**，同时自动弹出缩略图。预览独立于主文档，不发出 `diagramLoaded` 或 `updateContent`，也不更改主编辑器的错误状态。
2. 自动弹出的缩略图持续显示，移开鼠标也会保留。按 Esc、点击外部或关闭按钮可收起。之后悬停错误栏的 **Preview** 可临时查看缩略图，从按钮移到小图时保持显示，离开两者后收起。键盘焦点在小图内时也会保留。
3. 点击错误栏的 **Preview**、缩略图或放大按钮直接打开大图，点击 **View changes** 直接查看源码差异。两者共用一个对话框，可用 **Preview** 和 **View changes** 来回切换，复用同一份渲染结果。关闭对话框会保留建议，只有点击 **Dismiss** 才会明确忽略建议。
4. 错误栏和对话框均可点击 **Apply fix**。再次校验候选并核对源码版本后，编辑器写入修复结果，显示 **Fix applied**、修改行提示和 **Undo fix**。点击撤销会恢复原代码。继续编辑、切换文档或类型、保存成功或离开后，专用撤销入口消失。

## Error Bar 与源码 Diff

错误栏默认显示摘要、可识别的行号和简短原因。点击摘要可展开或收起完整错误，错误变化时详情自动收起。最小化后，左下角浮动警告按钮可恢复错误栏。空闲时隐藏手动修复入口、开关和复制按钮，修复中仍显示进度和取消操作，失败时仍可重试或关闭提示，建议就绪后仍可预览、检查、应用或忽略。错误消失后隐藏警告按钮。浏览器记住最小化选择，Mermaid、Sequence、PlantUML 和 OpenAPI 共用这一偏好。

Copy error 复制图表类型和完整错误详情，不带 DSL。Copy for AI 复制可直接粘贴给 AI 的 Prompt，包含完整错误和当前完整 DSL；内部 Markdown 围栏不会截断源码。成功仅在被点击按钮上短暂显示 Error copied / Prompt copied，2.5 秒后恢复。失败显示中性提示，不提供红色重试或手动复制界面。剪贴板操作没有发起 AI 请求。

源码 Diff 使用浅色只读双栏，保留行号、增删标记和多变更块定位。打开时定位到第一处改动。即使末尾两处改动共享一个滚动位置，也能逐处切换。表头与底部操作固定，左右代码同步滚动。溢出时右侧显示 40px 变化概览，支持点击、拖动和方向键。短代码隐藏概览。候选在校验前沿用原文件的换行格式和末尾换行习惯，预览、Diff 和采用使用同一份代码。

Mermaid 时序图的解析器可能先删除注释行。遇到 NEWLINE 错误时，如果报错片段和列号能唯一匹配源码行，编辑器标记、错误栏和复制内容会使用该行的原始行号。无法唯一匹配时沿用原来的错误定位。

## Mixpanel 行为反馈

[AI Repair · 修复采纳与用户反馈看板](https://mixpanel.com/project/3373228/view/3879592/app/boards#id=11459130)中的[修复会话去重汇总表](https://mixpanel.com/project/3373228/view/3879592/app/insights#report/94770321)统计过去 30 天的外部生产流量，过滤条件为 `is_internal_client_domain = "false"` 且 `environment_type = "PRODUCTION"`。

| 报表列 | 指标 | 计算方式 |
| --- | --- | --- |
| A | 缩略图展示 | `ai_repair_preview_shown` 的去重会话数 |
| B | 放大预览 | `ai_repair_preview_opened` 的去重会话数 |
| C | 查看差异 | `ai_repair_diff_opened` 的去重会话数 |
| D | 应用修复 | `ai_repair_applied` 的去重会话数 |
| E | 建议就绪 | `ai_repair_suggestion_shown` 的去重会话数 |
| F | 采纳率 | D ÷ E × 100%，E 为 0 时无可计算的采纳率 |

每列在整个窗口内按有值的 `repair_session_id` 独立去重。反复切换视图不会增加同一列的会话数，同一会话可以同时计入 B 和 C。汇总表没有要求事件按顺序发生，也没有限定 D 必须来自窗口内的 E。跨窗口的展示和应用可能分属不同统计期。应用只表示用户采用建议，不能据此判断最终保存或主观满意度。

[采纳路径](https://mixpanel.com/project/3373228/view/3879592/app/insights#report/94770336)按 `repair_review_path` 对比应用与放弃的去重会话数。历史记录的 `(not set)` 不归入 `direct`。[预览提醒](https://mixpanel.com/project/3373228/view/3879592/app/insights#report/94770338)按 `repair_preview_close_reason` 和 `repair_preview_source` 拆分收起次数，同一次修复中反复打开再关闭会分别计数。

### 事件与属性

事件登记在 `src/utils/analytics/catalog.ts` 和 `types.ts`，通过 `trackAnalyticsEvent` 上报。当前编辑器流程包含 `feature_area=ai`、`surface=editor` 和小写 `macro_type`。每次请求（含重试）生成新的 `repair_session_id`，通过 `repair_trigger=manual|paste` 区分手动和粘贴触发。源码修订号仅在当前编辑会话内有效。

| 事件 | 触发 | 关键属性 |
| --- | --- | --- |
| `ai_repair_paste_eligible` | 达到阈值的编辑器粘贴 | `paste_chars`、`paste_lines`、`auto_repair_enabled`、`repair_feature_enabled` |
| `ai_repair_button_shown` | 手动 AI Repair 按钮变为可见 | 图表类型 |
| `ai_repair_requested` | 实际发起修复请求 | `repair_trigger`、`repair_session_id`、模型、重试标识、轮询间隔与超时预算 |
| `ai_repair_succeeded` | 候选校验并完成预览 | 总耗时、轮询次数、后端耗时、尝试次数和模型 |
| `ai_repair_failed` | 请求、轮询、校验或预览失败 | 有限分类的原因/阶段、耗时、可用的后端分类与计数 |
| `ai_repair_failure_dismissed` | 失败后主动点击 Dismiss，每次失败最多一次 | 沿用失败的 `repair_session_id` 和 `repair_trigger`，记录 `error_bar_minimized`、`auto_repair_enabled`、`failure_reason`、可用的 `failure_phase` 和 `repair_dismiss_reason=dismiss_button` |
| `ai_repair_suggestion_shown` | 首次展示可应用的建议 | 修复会话与入口 |
| `ai_repair_preview_shown` | 自动提醒或悬停时展示小图 | `repair_preview_source` 为 `automatic` 或 `hover` |
| `ai_repair_preview_closed` | 收起缩略图或进入大图 | `repair_preview_source`、`repair_preview_close_reason`（`pointer_leave`、`close_button`、`escape`、`outside`、`enlarge`） |
| `ai_repair_preview_opened` | 点击错误栏的 Preview、点击小图放大或从差异切换到大图 | `repair_review_source` 分别为 `bar`、`thumbnail` 或 `switch` |
| `ai_repair_diff_opened` | 从错误栏打开差异或从大图切换到差异 | `repair_review_source` 为 `bar` 或 `switch` |
| `ai_repair_diff_navigated` | 定位源码变更块 | `repair_change_index` 从 1 开始 |
| `ai_repair_applied` | 用户应用且版本检查和校验通过 | `result=applied_as_is`、`repair_review_path` |
| `ai_repair_dismissed` | 建议就绪后点击 Dismiss 放弃该建议 | `repair_dismiss_reason=dismiss_button`、`repair_review_path` |
| `ai_repair_cancelled` | 点击 Cancel、源码或文档变化、切换类型、错误消失、关闭偏好或离开 | `repair_cancel_reason`，其中主动取消为 `user_cancelled`，另记耗时 |
| `ai_repair_undone` | 通过 Undo fix 恢复原代码 | 修复会话与入口 |
| `ai_repair_auto_setting_changed` | 用户切换偏好 | `auto_repair_enabled` |
| `syntax_error_details_opened` | 错误栏默认显示或从最小化恢复，点击摘要展开详情不计入 | `error_details_reason` 为 `default` 或 `restored` |
| `syntax_error_details_minimized` | 用户最小化 | 图表类型 |
| `syntax_error_copied` | 每次复制的终态 | `error_copy_target`（`error` 或 `ai_prompt`）、`error_copy_outcome`（`copied` 或 `failed`）、Prompt 版本 |

`repair_review_path` 记录本次请求在应用或忽略前打开过哪些大图和差异视图。未打开对话框为 `direct`，只看大图为 `preview`，只看差异为 `diff`，两者都看过为 `both`。单看缩略图仍计入 `direct`。关闭对话框后保留已查看的路径。

### 历史数据与分析边界

旧版点击 Preview 重新打开小图时记录的来源为 `manual`，收起原因包括 `timeout` 和 `toggle`。新版的 `hover` 包括点击前鼠标经过按钮的展示。统计主动查看大图请使用 `ai_repair_preview_opened`。

- 旧版弹窗事件缺少 `repair_session_id`，不计入去重汇总。新增缩略图及视图切换埋点前的会话可能已有建议和应用记录。比较 A、B、C 和采纳率时，应核对 `app_version` 或 `app_commit` 的覆盖范围。
- `ai_repair_paste_eligible` 包含随后成功解析的粘贴，没有修复会话 ID。它只能衡量大段粘贴次数。手动入口曝光也无法衡量自动修复请求量。
- 可按 `repair_trigger`、`macro_type` 和 `product_type` 分组，另看请求成功率（成功 / 请求）、忽略率（忽略 / 建议就绪）和撤销率（撤销 / 应用）。缩略图超时收起不代表用户忽略，取消也可能发生在建议就绪之后。
- 上报内容不含 DSL、错误原文、Prompt、源码哈希或后端 job ID。本地验收不向正式项目写测试数据。

相关实现位于 `src/features/autoRepair/`、`src/components/SyntaxErrorBox.vue` 和 `src/components/CodeDiff/`。开发环境的真实操作也会发送事件，统计用户反馈时应排除测试流量。
