# Mixpanel 属性命名口径

> 状态：**定稿**。决定日期 2026-12-05，决定人：Conf App 事业部。口径 N1–N8 和 G1–G15 的逐组决定全部采纳。
> 实施：PR #1417（发送代码、`types.ts` 登记、registry 规则 R1–R6）。Mixpanel 里的报表、看板、Lexicon 不在本次改动范围内。
> 来源：PR #1416 列出的 15 组命名重叠。决定后通知 Adaline。

## 1. 口径（适用于所有新属性，以及本文决定要改的旧属性）

| # | 规则 | 正例 | 反例 |
|---|---|---|---|
| N1 | 属性名用 `snake_case`：`^[a-z][a-z0-9]*(_[a-z0-9]+)*$`。`$` 开头的 Mixpanel 自带属性除外。 | `pages_total` | `pagesTotal`, `dryRun` |
| N2 | 布尔值发真布尔 `true`/`false`，不发字符串。名字用 `is_`/`has_`/`had_` 开头，或者是一个能读成是/否的形容词（`recovery_used`）。 | `is_copy: true` | `is_copy: 'true'`, `String(needsWriteback)` |
| N3 | 多于两个取值的状态是**枚举**，不是布尔。不要把 `'true'`/`'false'` 和其他字符串混在同一个属性里。 | `probe_outcome: 'recoverable' \| 'not_recoverable' \| 'probe_failed'` | `recoverable: 'true' \| 'false' \| 'probe_failed'` |
| N4 | 时长、大小带单位后缀，值是 number：`_ms`（默认）、`_s`、`_days`、`_bytes`。名字写"什么的时长"：`<subject>_duration_ms`。 | `editor_open_duration_ms` | `time_spent`（秒，无后缀）, `elapsed_time_ms` |
| N5 | 一个概念一个名字。已有规范名时直接复用，不另起同义名。规范名见第 2 节。 | `macro_type` | `diagram_type`, `diagram_kind` |
| N6 | 同一事件里同一概念出现两次时，用**限定前缀**区分：`<qualifier>_<规范名>`。限定词说明角色或来源。 | `fallback_http_status`, `old_custom_content_id`, `probe_error_message` | `recovered_id`, `probe_error` |
| N7 | 计数用 `_count` 或 `<noun>_total`，值是 number。长度（字符数）用 `<subject>_length`。 | `source_length` | `input_len`, `code_length` 与 `source_length` 并存 |
| N8 | 一个属性只有一种值类型。HTTP 状态码不可得时**省略**属性，不发 `'unknown'`。 | 省略 `http_status` | `http_status: 'unknown'` |

### 规范名表（N5）

| 概念 | 规范名 | 不再新增的同义名 |
|---|---|---|
| 宏/图类型（sequence、mermaid、graph…） | `macro_type` | `diagram_type`, `diagram_kind` |
| 当前宏的 custom content id | `custom_content_id` | `content_id`（遗留重复，见第 3 节 G9）, `selected_document` |
| 当前宏的 macro uuid | `macro_uuid` | — |
| 遗留存储 uuid（不是当前宏的 uuid） | `legacy_uuid` | `uuid` |
| 错误文字 | `error_message`；错误类名 `error_name` | `error`, `detail` |
| HTTP 状态码 | `http_status`（number） | — |
| 时长 | `<subject>_duration_ms` | `time_spent`, `time_to_decision`, `elapsed_time_ms` |
| 源码字符数 | `source_length` | `code_length`, `*_len` |
| 触发方式 | `trigger`；有多个触发概念时 `<subject>_trigger` | `trigger_source` |

## 2. 测量方法与范围

- **代码**：`main` 在 `ac848647e`（#1416 合并后）。发送位置用 grep 和 #1416 之前的 `propertyRegistryBaseline.json` 定位。
- **事件量**：JQL，按 3 段 30 天查询 2026-09-06 到 2026-12-04（90 天）。每个属性按事件名和 `typeof` 分组。"加权"栏是 `sum(1 / sample_rate)`。部分属性所在事件被采样。
- **引用**：Mixpanel app API 只读 GET：1,092 个保存的报表（bookmarks）、74 个看板、10 个自定义属性、自定义事件。MCP：lookup table 0 个，cohort 0 个，Lexicon 元数据。在报表 `params` 中搜索精确属性名（带引号），再逐个打开命中项确认。
- **局限**：
  - 只看得到 service account 能看到的报表。私有报表可能不在其中。
  - 告警、automation、metric 没有逐个检查。
  - "0 个报表引用"是指在这 1,092 个报表里没有，不证明别处没有。
- **共享项目**：项目 `3373228` 有多个产品写入。`format`、`trigger`、`content_id`、`event_label`、`diagram_type` 这几个名字，其他产品（web-sequence、diagramly.ai、AsyncAPI Connect）也在发。所以只能在 conf-app 的**发送代码**里改名。不要在 Lexicon 层对整个项目做合并或改名。

## 3. 15 组：现状、决定、影响

缩写说明：

- "90 天量"：原始事件数（括号里是加权数）。
- "近 30 天"：2026-11-05 到 12-04 的原始事件数。
- 改名方式有三种：
  - **直接改**：新版本只发新名。
  - **双写**：新旧名都发 N 天，报表迁移后删旧名。
  - **不改**。

### G1 `recovered_from_status` / `fallback_from_status`

| 属性 | 事件 | 发送位置 | 类型 / 例子 | 90 天量 | 报表引用 |
|---|---|---|---|---|---|
| `recovered_from_status` | `attachment_upload_app_fallback_started`, `_succeeded` | `src/model/Attachment.ts:1242`, `:1248` | number, `403` | 213（6,720） | 0 |
| `fallback_from_status` | `attachment_upload_failed` | `src/model/Attachment.ts:1389` | number, `403` | 5,346 | 0 |

同一个概念：触发 app 兜底上传的那次 401/403。值域相同（90 天内只出现 `403`）。
**决定**：统一用 `fallback_from_status`（N6）。**方式**：直接改。**影响**：没有报表引用。`started`/`succeeded`/`failed` 三个事件可以用同一个属性 join。

### G2 `uuid`、`legacy_uuid` / `macro_uuid`

| 属性 | 事件 | 发送位置 | 类型 / 例子 | 90 天量 | 报表引用 |
|---|---|---|---|---|---|
| `uuid` | `legacy_content_property_restored`, `_load_failed`, `_value_unexpected` | `src/utils/legacyContentPropertyTelemetry.ts:16-48` | string uuid | 186（294） | 0 |
| `legacy_uuid` | `legacy_content_property_macro_repaired` | `src/utils/legacyContentPropertyTelemetry.ts:78` | string uuid | 0（事件 90 天未触发） | 0 |
| `macro_uuid` | tracker 自动注入，378 个事件 | `src/utils/analytics/trackAnalyticsEvent.ts:485` | string uuid | 3,140,425 | 7 |

**实测**：同一事件上 `uuid` 和 `macro_uuid` 的值**多数不同**（`legacy_content_property_load_failed` 有 11 个相同、9 个以上不同；`_restored` 全部不同）。`uuid` 是遗留存储 uuid，不是当前宏的 uuid，所以**不能并入 `macro_uuid`**。
**决定**：`uuid` 改为 `legacy_uuid`，与 `_macro_repaired` 一致。**方式**：直接改。**影响**：没有报表引用。

### G3 `diagram_type`、`diagram_kind` / `macro_type`

| 属性 | 事件 | 发送位置 | 类型 / 例子 | 90 天量 | 报表引用 |
|---|---|---|---|---|---|
| `diagram_type` | `attachment_upload_*`、`upload_attachment`、`click`（debug bundle） | `src/model/Attachment.ts:456`, `src/components/Viewer/GenericViewer.vue:2716` | string, `mermaid`/`sequence`/`graph`/`plantuml` | 52,215（297,852） | 1：91344551 "Failures by diagram type"（看板 "Attachment backup health"，0 次查看） |
| `diagram_kind` | `customcontent_orphan_observed`, `_macro_repaired`, `customcontent_fetch_unavailable` | `src/utils/orphanTelemetry.ts:80,93,102,128` | string, `sequence`/`graph`/`openapi`/`embed` | 8,485（30,463） | 0 |
| `macro_type` | 262 个事件 | 多处 | string | 2,461,101 | 84 |

**实测**：
- 这些事件上**没有** `macro_type`。近 30 天带 `diagram_type`/`diagram_kind` 的事件全部缺 `macro_type`。所以改名会补上规范维度，不会产生重复。
- `diagram_type` 也出现在 diagramly.ai 的事件上（`diagram_generated`、`diagram_modified`、`guest_trial_*`）。
- Lexicon 里 `diagram_type` 显示 `merged: true`，合并对象未查明。

**决定**：conf-app 事件改发 `macro_type`。**方式**：双写 30 天（同时发 `macro_type` 和旧名），把报表 91344551 改为按 `macro_type` 分组后，删除旧名。不要在 Lexicon 合并，否则会影响 diagramly.ai。
**其他引用**：Business Context 文本、`docs/analytics/events-catalog.md`、orphan 设计文档提到 `diagram_kind`，需同步修改。

**代码读取方（删除 `diagram_type` 之前必须先改）**：`functions/utils/analytics.ts` 的 `detectDiagramType()` 读 `payload.diagram_type`（读不到时回退到 `event_category`），结果写入 D1 聚合。在 2027-01-05 删除 `diagram_type` 之前，先让它优先读 `macro_type`，否则 D1 里的图类型会退回到 `event_category` 推断。

**截止检查**：`propertyNamingBaseline.json` 里这两条 G3 条目带 `expires: 2027-01-05`。过了这一天，如果双写还在，`tests/unit/analyticsPropertyNaming.spec.ts` 会失败。

### G4 `error`、`detail`、`probe_error` / `error_message`

| 属性 | 事件 | 发送位置 | 类型 / 例子 | 90 天量 | 报表引用 |
|---|---|---|---|---|---|
| `error` | `ai_aide_render_error`, `get_started_route_error` | `src/routes/aiAide.ts:26`, `src/routes/getStarted.ts:31` | string | 0（事件 90 天未触发） | 0 |
| `detail` | `create_custom_content_no_id`, `update_custom_content_no_id`, `save_existence_check_failed`；agent-link 后端 | `src/model/ApWrapper2.ts:428`, `:1431`; `functions/agent-link/oauth/headlessMcp.ts:245`, `functions/agent-link/renderMcp.ts:221` | string | 409 | 0 |
| `probe_error` | `customcontent_orphan_observed` | `src/utils/orphanTelemetry.ts:110` | string | 573（3,966） | 0 |
| `error_message` | 8 个事件（主要是 `attachment_upload_failed`） | 多处 | string | 14,341 | 0 |

**决定**：
- `error` 改为 `error_message`。
- `ApWrapper2` 的 `detail` 改为 `error_message`。
- agent-link 的 `detail` 跟随 `reason`，是原因的补充说明，改为 `reason_detail`。
- `probe_error` 改为 `probe_error_message`（N6）。

**方式**：全部直接改。**影响**：没有报表引用。

### G5 `elapsed_time_ms` / `duration_ms`、`save_duration_ms`

| 属性 | 事件 | 发送位置 | 类型 | 90 天量 | 报表引用 |
|---|---|---|---|---|---|
| `elapsed_time_ms` | `create_macro_exit`, `edit_macro_exit` | `src/forgeIndex.ts:1642`, `src/forge-swagger-editor.ts:312` | number | 0（事件 90 天未触发） | 0 |
| `duration_ms` | 36 个事件 | 多处 | number | 1,536,526 | 24 |
| `save_duration_ms` | `macro_create_succeeded`, `macro_save_succeeded`, `viewer_rename_*` | `src/model/ContentProvider/Persistence.ts:123,133`, `GenericViewer.vue:2266,2278` | number | 62,569 | 1：93345641 |

`elapsed_time_ms` 的含义是编辑器打开时长，`macro_edit_cancelled` 上已有同义的 `editor_open_duration_ms`。
**决定**：随遗留的 exit 事件一起删除（发送它的 exit 代码在生产中无法触发，见第 7 节）。编辑器打开时长已由 `macro_edit_cancelled` / `macro_create_cancelled` 的 `editor_open_duration_ms` 记录。`duration_ms` 和 `save_duration_ms` **不改**。

### G6 `time_spent`、`time_to_decision`（秒，无单位）

| 属性 | 事件 | 发送位置 | 类型 / 例子 | 90 天量 | 报表引用 |
|---|---|---|---|---|---|
| `time_spent` | `upgrade_modal_dismissed` | `src/components/UpgradePrompt/useUpgradeTracking.ts:31` | number 秒，`2`、`6` | 2，近 30 天 0 | 0 |
| `time_to_decision` | `advocacy_message_copied`, `advocacy_draft_preview_clicked`, `extension_request_clicked`（弹窗路径） | 同文件 `:42,54,66` | number 秒 | 0 | 0 |

升级弹窗已退役：`upgrade_modal_shown` 90 天 51 次，近 30 天 0 次。`advocacy_message_copied` 90 天 1,061 次，全部来自 byline 路径，不带 `time_to_decision`。
**决定**：改为 `modal_open_duration_ms`，单位改为毫秒（N4）。如果弹窗代码删除，就随代码一起删掉。**方式**：直接改。**影响**：没有报表引用。`docs/analytics/events-catalog.md` 需要同步修改。

### G7 `code_length`、`initial_code_length`、`current_code_length` / `source_length`、`input_len`、`output_len`

| 属性 | 事件 | 发送位置 | 90 天量 | 报表引用 |
|---|---|---|---|---|
| `code_length` | `create/edit_macro_exit` | `src/forgeIndex.ts:1643`, `src/forge-swagger-editor.ts:313` | 0 | 0 |
| `initial_code_length`, `current_code_length` | `before_create/edit_macro_exit` | `src/components/Header/Header.vue:209-210` | 0 | 0 |
| `source_length` | `markdown_render_*` | `src/components/Markdown.vue:61` | 6,786 | 0 |
| `input_len`, `output_len` | `agent_link_mcp_tool_called`, `agent_link_diagram_updated`, `agent_link_page_updated` | `functions/agent-link/updateDiagramGuard.ts:140-165` | 50 / 68 | 0 |

值都是 number，含义是字符数。
**决定**：
- `code_length`、`initial_code_length`、`current_code_length` 随死代码删除（发送它们的 exit 代码无法触发，见第 7 节）。以后需要时用 `source_length`、`initial_source_length`、`current_source_length`。
- `input_len` 改为 `input_source_length`，`output_len` 改为 `output_source_length`。

**方式**：直接改。**影响**：没有报表引用。

### G8 `format` / `download_format`

| 属性 | 事件 | 发送位置 | 类型 / 例子 | 90 天量 | 报表引用 |
|---|---|---|---|---|---|
| `format` | `macro_export_*`, `png_export_state_*` | `src/export.js:212` | string，Confluence 渲染上下文：`other`/`email`/`pdf`/`feed` | 101,223（2,204,871） | 3：conf-app 1 个（92699216，看板 "Confluence Page Export (macro_export_*)"）；web-sequence 2 个（93882572、93882576，事件 `diagram_downloaded`，值 png/svg） |
| `download_format` | `agent_link_app_view_action_used` | `src/mcp-app-view.ts:1102`, `functions/agent-link/viewEvent.ts:117` | string, `svg` | 6 | 0 |

两个概念不同。conf-app 的 `format` 是 Confluence 请求渲染时的 format，不是下载格式。
**决定**：**不改**。在 `types.ts` 注释和 events-catalog 中写清含义。新代码如需"下载格式"，用 `download_format`。如果以后要消除歧义，可以双写 `confluence_render_format`，迁移报表 92699216 后删除旧名。web-sequence 的 2 个报表不受影响，因为改动只在 conf-app 代码里。

### G9 `new_/old_/selected_custom_content_id`、`recovered_id`、`selected_document` / `custom_content_id`、`content_id`

| 属性 | 事件 | 发送位置 | 90 天量 | 报表引用 |
|---|---|---|---|---|
| `new_custom_content_id` | `customcontent_orphan_macro_repaired`, `view_submit_failed`, `legacy_content_property_macro_repaired` | `src/utils/orphanTelemetry.ts`, `src/forgeIndex.ts:1626`, `src/forge-graph-editor.ts`, `src/forge-swagger-editor.ts`, `src/utils/legacyContentPropertyTelemetry.ts:79` | 133 | 0 |
| `old_custom_content_id` | `customcontent_orphan_macro_repaired` | `src/utils/orphanTelemetry.ts:130` | 132 | 0 |
| `selected_custom_content_id` | embed 编辑器选择 | `src/forge-embed-editor.ts:71,87`（`String()`），`:153`（原值） | 5 | 0 |
| `recovered_id` | `customcontent_orphan_observed`, `legacy_custom_content_by_uuid_restored` | `src/utils/orphanTelemetry.ts:108`；graph/embed/openapi/sequence 的 restored 路径，共 6 处 | 858（2,280） | 0 |
| `selected_document` | `document_list`（退出） | `src/components/DocumentList/DocumentList.vue:194` | 0 | 0 |
| `custom_content_id` | 245 个事件（自动注入） | `src/utils/analytics/trackAnalyticsEvent.ts:557,649` | 2,393,408 | 179 |
| `content_id` | 244 个事件 | `trackAnalyticsEvent.ts:648`（`content_id ?? custom_content_id`）；AsyncAPI Connect 事件 | 2,230,023 | 3 |

**实测**：
- conf-app 前端事件上，`content_id` 与 `custom_content_id` 几乎总是相等（例：`macro_viewed` 239,948 个全部相等）。
- 不相等的只有 `png_export_state_*` 和 `snapshot_*` 的少数事件。
- AsyncAPI Connect 事件（`Page View`、`Confluence Macro Used`…）只有 `content_id`，含义不同。

**决定**：
- `recovered_id` 改为 `recovered_custom_content_id`。
- `selected_document` 随死代码删除（`DocumentList.vue` 的 `exit` 没有绑定）。以后需要时用 `selected_custom_content_id`。
- `selected_custom_content_id` 统一为 string。
- `new_`/`old_` 前缀符合 N6，**不改**。
- `content_id` **不改**：报表在用，AsyncAPI Connect 也在用。不再给 conf-app 新事件增加 `content_id` 的用途。

**方式**：直接改。**影响**：改名的属性都没有报表引用。

### G10 `is_copy`、`writeback_required`、`recoverable`（字符串布尔）

| 属性 | 事件 | 发送位置 | 类型 / 值 | 90 天量 | 报表引用 |
|---|---|---|---|---|---|
| `is_copy` | `legacy_custom_content_by_uuid_restored` | `src/forgeIndex.ts:822`, `src/forge-graph-viewer.ts:127`, `src/forge-graph-editor.ts:357`, `src/forge-embed-viewer.ts:132`, `src/forge-embed-editor.ts:225`, `src/utils/documentOpening/targets/openApiTarget.ts:41` | `'true'`/`'false'` | 0（事件 90 天未触发；Lexicon 中无此属性） | 0 |
| `writeback_required` | `view_submit_failed` | `src/forgeIndex.ts:1627`, `src/forge-graph-editor.ts:197`, `src/forge-swagger-editor.ts:296`（`String(bool)`） | `'false'` | 1 | 0 |
| `recoverable` | `customcontent_orphan_observed` | `src/utils/orphanTelemetry.ts:94,104` | **枚举**：`false` 3,960、`probe_skipped_no_probe_result` 2,947、`true` 871、`probe_failed` 573 | 8,351（30,203） | 1：90507891（看板 "Orphan macros"，过滤 `recoverable = "false"`） |

**决定**：
- `is_copy` 改为真布尔，直接改。
- `writeback_required` 改为真布尔，直接改。
- `recoverable` 不是布尔（N3），**不改名、不改类型**，在 `types.ts` 注释和 events-catalog 中注明它是枚举。如果要规范化，就新增枚举 `probe_outcome`，双写 30 天，报表 90507891 改为用新枚举过滤后，删除 `recoverable`。

**注意**：Mixpanel 对同一属性名的字符串和布尔值分别计值。字符串改成布尔后，旧报表里 `= "true"` 的过滤会对新数据失效。只有不被报表引用的属性才能直接改类型，前两个属性满足这个条件。

### G11 `fallback_http_status`、`fallback_error_name` / `http_status`、`error_name`

| 属性 | 事件 | 发送位置 | 类型 / 例子 | 90 天量 | 报表引用 |
|---|---|---|---|---|---|
| `fallback_http_status` | `macro_export_failed`, `_succeeded`, `_placeholder_shown` | `src/export.js:302` | number, `200` 7,831、`404` 49、`503` 1 | 7,881（156,050） | 0 |
| `fallback_error_name` | `macro_export_failed` | `src/export.js:303` | string, `NEEDS_AUTHENTICATION_ERR` | 49 | 0 |
| `http_status` | 16 个事件 | 多处 | number；**另有 string `'unknown'` 178 次**（`save_failed`） | 65,546 | 0 |
| `error_name` | `attachment_upload_failed` 等 | 多处 | string | 13,787 | 1：90378084 |

`fallback_*` 描述的是 asUser 兜底请求的结果，与主请求不是同一次调用。这正是 N6 的合法限定前缀。
**决定**：`fallback_*` **不改**。另外修复 `http_status` 的类型分裂（N8）：`src/forgeIndex.ts:1439`、`src/forge-graph-editor.ts:108`、`src/forge-swagger-editor.ts:216`、`src/model/ApWrapper2.ts:459` 不再发 `'unknown'`，状态码不可得时省略该属性。这一项已在 PR #1417 修复，由 `httpStatusProp()`（`src/utils/analytics/legacyErrorProps.ts`）统一处理。

### G12 `oauth_client_name` / `mcp_client_name`

| 属性 | 事件 | 发送位置 | 例子 | 90 天量 | 报表引用 |
|---|---|---|---|---|---|
| `oauth_client_name` | `agent_link_mcp_tool_called`, `agent_link_app_view_requested` | `functions/agent-link/oauth/headlessMcp.ts:237,521` | `Claude Code (zenuml)`、`Codex` | 1,627 | 0 |
| `mcp_client_name` | `agent_link_mcp_initialized` | `functions/agent-link/oauth/headlessMcp.ts:186`, `functions/agent-link/renderMcp.ts:193` | `claude-code`、`opencode` | 11,168 | 1：93309574（看板 "Agent Link — MCP Tool Usage"，154 次查看） |

来源不同：一个是 DCR 注册时填写的名称，一个是客户端 `clientInfo` 自报的名称。值域也不同。
**决定**：**不改**。两个名字都带来源限定，符合 N6。

### G13 `trigger_source` / `trigger`、`checkout_trigger`

| 属性 | 事件 | 发送位置 | 例子 | 90 天量 | 报表引用 |
|---|---|---|---|---|---|
| `trigger_source` | `upgrade_modal_shown` | `src/components/UpgradePrompt/useUpgradeTracking.ts:20` | `header_badge` | 51，近 30 天 0 | 0 |
| `trigger` | `editor_starter_shown`（conf-app）；diagramly.ai 的 `home_page_time_spent`、`generate_gated`、`drawio_xml_copy` | 多处 | `auto_first_open`, `manual` | 16,958 | 0 |
| `checkout_trigger` | `bundle_checkout_continued` | `functions/service/bundleCheckout.ts:261` | `auto`, `button` | 7 | 0 |

代码注释说 `trigger_source` "被保存的查询引用"。在 1,092 个可见报表里没有找到，但这不能证明别处没有。
**决定**：`trigger_source` 随退役的弹窗一起**删除**，`action_type` 已经覆盖它的用途。删除时同步修改 `tests/unit/UpgradePrompt.spec.ts` 和 `.claude/skills/paywall/SKILL.md` 的说明。`trigger`、`checkout_trigger` **不改**。

### G14 转换统计 camelCase（`pagesTotal`…、`dryRun` 与 `convert_dry_run`）

| 属性 | 事件 | 发送位置 | 90 天量 | 报表引用 |
|---|---|---|---|---|
| `pagesTotal`, `pagesSucceeded`, `pagesFailed`, `macrosConverted`, `macrosSkippedEmbed`, `macrosSkippedAsyncApi`, `macrosSkippedUnknownKey`, `macrosSkippedBodyMissing`, `dryRun` | `macro_convert_job_completed`（`...merged` 平铺） | `functions/conversion/service.ts:370-374`（键来自 `sanitizeStats` `:415-428`，`mergeStats` 是 baseline 里的 dynamic 项） | 0（事件 90 天未触发；Lexicon 中无这些属性） | 0 |
| `convert_dry_run` | `macro_convert_job_claimed` | `functions/conversion/service.ts:169` | 0 | 0 |

D1 的 `ConversionJob.statsJson` 也用这些 camelCase 键。那是持久化数据，按 `docs/analytics/reference.md` "两个存储，两种约定"，**不动**。
**决定**：只在发送时做映射：`pagesTotal` 映射为 `convert_pages_total`，`macrosSkippedEmbed` 映射为 `convert_macros_skipped_embed`，以此类推；`dryRun` 映射为 `convert_dry_run`（与 claimed 事件同名）。**方式**：直接改。**影响**：没有数据，也没有报表。改完后 baseline 的 dynamic 项可以从 6 降到 5。

### G15 `event_category`、`event_label`（遗留 GA 风格信封）

| 属性 | 事件 | 发送位置 | 90 天量 | 报表引用 |
|---|---|---|---|---|
| `event_category` | 所有遗留 `trackEvent()` 事件（65 个） | `src/utils/window.ts:125`, `functions/forge-upload-attachment.ts` | 263,277（879,741） | 1：90374378 |
| `event_label` | 同上（84 个），另有 web-sequence | `src/utils/window.ts:126`, `functions/forge-upload-attachment.ts:250`；`functions/utils/analytics.ts:101,369,405` 读它写 D1 | 290,371（906,835） | 13，分布在 5 个看板（Orphan macros、Load Failed — Contact Support、CSAT Score、Attachment backup health、Viewer header） |

Business Context 也写明"orphan id 在 `event_label`"。`event_label` 的 number/boolean 值全部来自 web-sequence（`fetch_items`、`items_imported`、`preference_updated`、`diagram_save_failed`），conf-app 只发 string。
**决定**：**不改**。新代码用 `trackAnalyticsEvent()` 和具名属性，不再往 `event_label` 里塞语义。

## 4. 汇总：决定与影响

| 组 | 决定 | 方式 | 受影响报表 | 90 天量（决定前） |
|---|---|---|---|---|
| G1 | `recovered_from_status` 改为 `fallback_from_status` | 直接改 | 0 | 213 |
| G2 | `uuid` 改为 `legacy_uuid`（**不**并入 `macro_uuid`） | 直接改 | 0 | 186 |
| G3 | `diagram_type`、`diagram_kind` 改为 `macro_type` | 双写 30 天，迁移 1 个报表后删旧名 | 1（91344551） | 60,700 |
| G4 | `error`、`detail` 改为 `error_message`；agent-link `detail` 改为 `reason_detail`；`probe_error` 改为 `probe_error_message` | 直接改 | 0 | 982 |
| G5 | `elapsed_time_ms` 随死代码删除 | 删除 | 0 | 0 |
| G6 | `time_spent`、`time_to_decision` 改为 `modal_open_duration_ms`（弹窗仍由 PaywallGate 挂载，不删） | 直接改 | 0 | 2 |
| G7 | `*code_length` 随死代码删除；`*_len` 改为 `*_source_length` | 删除 / 直接改 | 0 | 118 |
| G8 | `format` | 不改（写清含义） | — | — |
| G9 | `recovered_id` 改为 `recovered_custom_content_id`；`selected_document` 随死代码删除；`selected_custom_content_id` 统一为 string；`content_id` 不改 | 直接改 / 删除 | 0 | 858 |
| G10 | `is_copy`、`writeback_required` 改为真布尔；`recoverable` 不改（枚举） | 直接改 | 0 | 1 |
| G11 | `fallback_*` 不改；`http_status: 'unknown'` 改为省略 | 直接改（PR #1417） | 0 | 178（string） |
| G12 | 不改 | — | — | — |
| G13 | `trigger_source` 删除 | 直接改 | 0（代码注释说有，未找到） | 51 |
| G14 | 发送时映射为 `convert_*` snake_case | 直接改 | 0 | 0 |
| G15 | 不改 | — | — | — |

直接改的组都没有受影响的报表，所以不需要历史迁移。直接改的含义是：改名发布之后，新数据只有新名，旧数据只有旧名。90 天量都很小（G1–G2、G4–G7、G9–G10、G13–G14 合计约 2,400 个事件）。跨发布日期查询时，按旧名和新名各查一次再相加。

### 历史报表迁移办法（用于双写组 G3，以及以后的同类改名）

1. 发布双写版本：同时发新名和旧名。记录发布日期。
2. 发布日期之后的数据：报表直接改为用新名。用 Update-Dashboard 原地修改单元格，bookmark id 不变。
3. 跨越发布日期的数据：建一个自定义属性，值为 `ifelse(defined(新名), 新名, 旧名)`。**未验证**：Mixpanel 自定义属性公式是否支持这种写法，需要先在 UI 里试。
4. 双写满 30 天、报表全部迁移后，删除旧名。
5. Lexicon 的 "merge properties" 是项目级操作，会影响共享项目里的其他产品。**未验证**它是否按事件生效。不建议使用。`diagram_type` 已有一个 `merged: true` 标记，合并到哪个属性未查明；迁移报表 91344551 前需要在 Lexicon UI 里看清楚。

## 5. registry 检查的机械规则

R1–R6 已实现：`tests/unit/analyticsPropertyNaming.spec.ts`，规则代码在 `tests/unit/analytics-property-registry/naming.ts`，baseline 和例外在 `src/utils/analytics/propertyNamingBaseline.json`。R7、R8 决定不做。

下表"决定前违规"是 2026-12-05 对 `types.ts` 中 `AnalyticsProperties` 646 个成员的统计；"PR #1417 后"是本 PR 改名之后剩下的。

| 规则 | 检查对象 | 实现 | 决定前违规 | 处理 |
|---|---|---|---|---|
| R1 名字匹配 N1 的 snake_case 正则 | `types.ts` 成员名和 scan 的 `uses` | 已实现 | 9（G14 的 camelCase 键） | PR #1417 后 0 |
| R2 `is_`/`has_`/`had_` 开头的属性，声明类型必须是 `boolean` | `types.ts` 声明 | 已实现 | 1（`is_copy: 'true' \| 'false'`） | PR #1417 后 0 |
| R3 `_ms`/`_s`/`_count`/`_bytes`/`_length`/`_total` 结尾的属性，声明类型必须是 `number`（`is_`/`has_` 开头的除外） | `types.ts` 声明 | 已实现 | 0 | 0 |
| R4 名字含 `duration`/`elapsed`/`time_spent`/`time_to_`/`latency`/`wait` 时，必须以 `_ms`/`_s`/`_days` 结尾 | `types.ts` 成员名 | 已实现 | 2（`time_spent`, `time_to_decision`） | PR #1417 后 0 |
| R5 声明类型里不得出现字面量 `'true'`/`'false'` | `types.ts` 声明 | 已实现 | 3（`is_copy`, `writeback_required`, `recoverable`） | PR #1417 后只剩 `recoverable`，列为永久例外 |
| R6 弃用名单（第 1 节同义名）不得出现在新的发送位置 | scan 的 `uses`（名字和文件） | 已实现 | 18 个名字 | PR #1417 后剩 3 处（G3 双写：`diagram_type` 2 个文件、`diagram_kind` 1 个文件），在只许减少的 baseline 中，2027-01-05 删除 |
| R7 发送值不得是 `String(<bool>)` 或 `cond ? 'true' : 'false'` | 属性值表达式 | 不做 | 9 处（G10） | PR #1417 已改完这 9 处 |
| R8 同一属性名在各发送位置的值类型一致（如 `http_status` 不发 `'unknown'`） | 值表达式类型 | 不做 | 4 处（G11） | PR #1417 已改完这 4 处 |

baseline 规模：3 个允许项（`NAMING_BASELINE_LIMIT = 3`），1 个例外（R5 `recoverable`）。baseline 只许减少：违规消失时测试要求删除该项并降低上限。

## 6. 决定记录（2026-12-05，Conf App 事业部）

1. 口径 N1–N8 采纳。
2. G1–G15 逐组决定按第 3、4 节采纳。G3 双写 30 天。G8、G12、G15 和 `content_id`、`recoverable` 不改。
3. R1–R6 加入 registry 检查；R7、R8 不做。

## 7. 实施（PR #1417）

| 组 | 代码改动 |
|---|---|
| G1 | `src/model/Attachment.ts`：fallback started/succeeded 改发 `fallback_from_status` |
| G2 | `src/utils/legacyContentPropertyTelemetry.ts`：3 个事件的 `uuid` 改为 `legacy_uuid` |
| G3 | `macro_type` 与旧名双写：`src/model/Attachment.ts`（upload context）、`src/services/debugBundle.ts`（`debugBundleDownloadedProps`）、`src/utils/orphanTelemetry.ts`（`diagramKindProps`）。旧名处标 `TODO(property-naming G3)`，删除日期 2027-01-05。这个日期假设 2026-12-06 发布；双写期从最后一个变体（Full）上线生产的日期起算 30 天，发布日期变了就顺延，并同时更新代码里的 TODO 和 baseline 的 reason |
| G4 | `src/routes/aiAide.ts`、`src/routes/getStarted.ts`、`src/model/ApWrapper2.ts` 改发 `error_message`；`functions/agent-link/oauth/headlessMcp.ts`、`functions/agent-link/renderMcp.ts` 改发 `reason_detail`；`src/utils/orphanTelemetry.ts` 改发 `probe_error_message` |
| G5、G7（`*code_length`）、G9（`selected_document`） | 删除死代码：`Header.vue` 和 `DocumentList.vue` 的 `exit` 方法（模板里没有绑定），`forgeIndex.ts` 与 `ForgeEmbedEditor.vue` 的 `'exit'` 监听器（没有发送者），`forge-swagger-editor.ts` 与 `forge-embed-editor.ts` 的 `exit()`（React `Header` 不使用 `exit` 属性）。随之停发 `create_macro_exit`、`edit_macro_exit`、`*_exit_cancelled`、`before_*_macro_exit`、`document_list`。关闭时的结果仍由 `macro_create_cancelled` / `macro_edit_cancelled` 记录 |
| G6 | `src/components/UpgradePrompt/useUpgradeTracking.ts`：`modal_open_duration_ms`（毫秒） |
| G7（`*_len`） | `functions/agent-link/oauth/headlessMcp.ts` 的两个 Mixpanel 事件改发 `input_source_length`、`output_source_length`。MCP 错误数据里的 `input_len`/`output_len` 是对客户端的接口，不是 Mixpanel 属性，不改 |
| G9 | 6 个 `legacy_custom_content_by_uuid_restored` 发送点合并为 `reportLegacyCustomContentByUuidRestored()`，发 `recovered_custom_content_id`；`orphanTelemetry.ts` 同名改动；`selected_custom_content_id` 统一为 string |
| G10 | `is_copy`（同一 helper）和 `writeback_required`（`viewSubmitFailedProps()`）发真布尔 |
| G11 | `httpStatusProp()`：`save_failed`（3 个编辑器）和 `update_custom_content_error` 取不到状态码时省略 `http_status` |
| G13 | `upgrade_modal_shown` 不再发 `trigger_source` |
| G14 | `functions/conversion/service.ts` 的 `conversionStatsProps()`：发送时映射为 `convert_*`；D1 `statsJson` 不变。registry baseline 的 dynamic 项从 6 降到 5 |
