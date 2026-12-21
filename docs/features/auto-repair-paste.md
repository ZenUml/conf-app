# 大段粘贴后的自动修复建议

2026-12-13。实现保留现有编辑器和渲染器的外观；不包含 DiffViewer 的「03 图形编辑器，先看图再看细节」、图形差异或图上编辑。

## 用户流程

- Sequence、Mermaid、PlantUML 的 CodeMirror 粘贴，以及 OpenAPI 的 Ace 粘贴，都通过真实编辑器粘贴路径提供上下文。正常键入、打开旧错误内容、AI Chat 写回或程序更新不触发自动请求。
- 初始“大段”阈值为粘贴至少 10 行或 500 个字符，集中定义在 `src/features/autoRepair/session.ts`。它是本轮实验起点，后续可根据 `paste_lines` / `paste_chars` 分布调整；UI 不展示该阈值。
- 自动偏好默认开启，沿用 `ai-repair-enabled` Forge flag 和 `AI_REPAIR_ARM_DELAY_MS` 持续错误等待。每个源码修订最多自动请求一次；失败和忽略不循环请求，仍可手动 AI Repair。
- 后台仅生成候选。候选必须非空、有变化、语法通过且预览成功，才显示 Suggested fix。用户点击 Apply fix 或 Diff 中的 Apply Code 后才写回；Publish 仍是原来的保存操作。
- 候选预览使用现有渲染引擎和视口，独立于主文档，不发出 `diagramLoaded` / `updateContent`，不更改主编辑器的错误状态。
- 请求、校验、预览和采用都绑定文档对象、文档 ID、类型、源码及修订号。继续编辑、切换类型、载入其他文档或关闭编辑器会停止本地轮询并丢弃迟到结果。不会声称远端已接受的任务也被取消。
- 采用后显示中性底部提示和 Undo repair。后续编辑、类型/文档切换、撤销、发布成功或离开会结束专用撤销机会；编辑器原有撤销历史继续保留。
- Help 旁的 Editor settings 提供 Auto-repair pasted code 开关，偏好保存在当前浏览器。关闭自动后仍可手动修复。重新开启只影响接下来的粘贴，之前粘贴的代码不会被补发。

## Error Bar 与源码 Diff

Error Bar 首次默认展开。点击最小化后，红色警告按钮浮在左下角、代码面板收缩按钮下方，不占用底栏高度。错误消失时按钮隐藏，下一次报错时只显示浮动按钮。当前浏览器会记住最小化选择，直到用户主动点开。Mermaid、Sequence、PlantUML 和 OpenAPI 共用这一偏好。

Copy error 复制图表类型和完整错误详情，不带 DSL。Copy for AI 复制可直接粘贴给 AI 的 Prompt，包含完整错误和当前完整 DSL；内部 Markdown 围栏不会截断源码。成功仅在被点击按钮上短暂显示 Error copied / Prompt copied，2.5 秒后恢复。失败显示中性提示，不提供红色重试或手动复制界面。剪贴板操作没有发起 AI 请求。

源码 Diff 使用浅色只读双栏，保留行号、增删标记和多变更块定位。打开时定位到第一处改动。即使末尾两处改动共享一个滚动位置，也能逐处切换。表头与底部操作固定，左右代码同步滚动。溢出时右侧显示 40px 变化概览，支持点击、拖动和方向键。短代码隐藏概览。候选在校验前沿用原文件的换行格式和末尾换行习惯，预览、Diff 和采用使用同一份代码。

Mermaid 时序图的解析器可能先删除注释行。遇到 NEWLINE 错误时，如果报错片段和列号能唯一匹配源码行，编辑器标记、错误栏和复制内容会使用该行的原始行号。无法唯一匹配时沿用原来的错误定位。

## Mixpanel 行为反馈

新增事件先登记在 `src/utils/analytics/catalog.ts` 与 `types.ts`，沿用应用现有的 `trackAnalyticsEvent`，不直接初始化另一份 Mixpanel。所有事件包含 `feature_area=ai`、`surface=editor` 和小写 `macro_type`；请求及其后续行为由客户端随机 `repair_session_id` 关联，配合 `repair_trigger=manual|paste` 区分入口。源码修订号只在当前编辑会话内有效。

| 事件 | 触发 | 关键属性 |
| --- | --- | --- |
| `ai_repair_paste_eligible` | 达到阈值的编辑器粘贴 | `paste_chars`、`paste_lines`、`auto_repair_enabled`、`repair_feature_enabled` |
| `ai_repair_requested` | 实际发起修复请求 | `repair_trigger`、`repair_session_id`、模型、重试标识、轮询间隔与超时预算 |
| `ai_repair_succeeded` | 候选校验并完成预览 | 总耗时、轮询次数、后端耗时、尝试次数和模型 |
| `ai_repair_failed` | 请求、轮询、校验或预览失败 | 有限分类的原因/阶段、耗时、可用的后端分类与计数 |
| `ai_repair_suggestion_shown` | 首次展示可采用建议 | 修复会话与入口 |
| `ai_repair_applied` | 版本保护与校验通过，用户采用 | `result=applied_as_is`、修复会话与入口 |
| `ai_repair_dismissed` | 用户主动忽略建议 | `repair_dismiss_reason=dismiss_button` |
| `ai_repair_cancelled` | 输入/类型/文档变化、关闭偏好或离开 | 有限 `repair_cancel_reason`、耗时 |
| `ai_repair_diff_opened` / `ai_repair_diff_navigated` | 主动查看源码差异/定位变化 | 修复会话、变化索引 |
| `ai_repair_undone` | 专用 Undo repair 成功恢复 | 修复会话与入口 |
| `ai_repair_auto_setting_changed` | 用户切换偏好 | `auto_repair_enabled` |
| `syntax_error_details_opened` | 默认打开或主动恢复 | `error_details_reason=default|restored` |
| `syntax_error_details_minimized` | 用户最小化 | 图表类型 |
| `syntax_error_copied` | 每次复制的终态 | `error_copy_target=error|ai_prompt`、`error_copy_outcome=copied|failed`、Prompt 版本 |

建议发布后按 `repair_trigger`、图表类型和产品版本分别观察：

1. 请求成功率与耗时：`succeeded / requested`，同时观察失败分类和取消原因。
2. 建议采用率：以去重的 `repair_session_id` 计算 `applied / suggestion_shown`。
3. 忽略率、查看差异率和采用后的撤销率，作为建议是否有帮助的行为信号；它们不等同于用户主观满意度。
4. 关闭自动的用户比例、最小化/恢复和 Copy for AI 的使用与失败比例。

`paste_eligible` 是大段粘贴曝光，包含随后成功解析的粘贴，不能把它直接当成报错数。历史版本未带 `repair_session_id` 的 AI Repair 事件不能直接并入新漏斗。新增事件不包含 DSL、错误原文、Prompt、源码哈希或后端 job ID；本地验收不向正式项目写测试数据。

相关实现位于 `src/features/autoRepair/`、`src/components/SyntaxErrorBox.vue` 和 `src/components/CodeDiff/`。开发环境的真实操作也会发送事件，统计用户反馈时应排除测试流量。
