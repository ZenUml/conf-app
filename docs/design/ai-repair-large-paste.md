# AI Repair：大段粘贴后的自动修复建议

日期：2026-12-12；更新：2026-12-13。状态：Figma 静态设计与任务 worktree 中的本地实现已完成；尚未提交或发布。

位置：当前客户端已核对的 [Default Figma 文件](https://www.figma.com/design/2IsxqSnlkHAGnOXE9iL5Q9/Default?node-id=1-356) → `AutoRepair` 页面（`1:231`）。

## 设计决定

大段代码粘贴后，如果出现持续的语法错误，自动在后台准备修复。有效候选就绪时，在原有预览区展示建议图形、简短摘要及操作；左侧继续保留原文，错误信息沿用 Error Bar。Error Bar 默认展开，右上角提供最小化按钮；用户主动最小化后，可通过左下角红色错误按钮恢复。用户可以点击 `Apply fix`，或先点击 `View changes` 查看代码差异。

自动执行的是修复请求与候选校验；用户采用前不覆盖原文。采用后更新代码和图形，提供 `Undo repair`，最终仍通过已有 `Publish` 保存。图形示例使用 Mermaid；示例的粘贴行数和修复结果均为设计数据。

2026-12-13 更新：采用修复只通过现有流程写回 DSL 并更新预览，编辑器沿用现有外观。第 03 态移除专用的绿色行高亮、Syntax corrected on line 7 与代码区内 Publish when you’re ready 说明；修复反馈和专用 Undo repair 集中在底部提示条，编辑器中不新增修复专属 UI。

新增稿复用本文件既有 `Editor / Shared shell` 的本地副本。最终回读发现原组件的提示条与布局曾被连带改变，已按开始时读取的内容、位置与尺寸恢复并复核；原页面的两个示例继续使用原组件。UI 沿用参考稿 Inter，代码使用 Menlo；实施时沿用产品现有系统字体。

## 当前极简约定（2026-12-13）

- 以现有 Header、CodeMirror、图形预览和 Error Bar 为基础，只增加自动修复流程所必需的状态与操作。工具栏按现有实现保持 40px；不引入面板标题栏、源码专属高亮、粘贴行数、原文保留提示或重复的预览区错误空态。编辑器既有语法样式、错误提示和编辑行为继续沿用。
- 准备中仅在原有 Error Bar 内显示 Preparing a fix…。就绪时在普通图形预览上增加 Suggested fix、单行修改摘要、View changes、Dismiss 和 Apply fix；复用原有预览图层，移除单独的缩略图卡片、验证徽章、重阴影和多层边框。采用前仍不覆盖原文。
- 采用后直接回到普通编辑与预览样式；底部仅保留 40px 中性反馈条 Fix applied / 1 line updated / Undo repair，不再使用整条绿色成功底色。反馈在继续编辑、切换类型、撤销、发布成功或离开时结束；查看结果期间保留撤销机会。
- Error Bar 保持既有双行结构。栏内警告是状态标识；复制和最小化改为轻量操作，保留原点击区域、成功反馈与可访问名称。最小化后的红色恢复按钮继续保留。复制失败仍仅显示中性轻提示，无手动复制入口。
- Help 旁的设置菜单仅保留 Auto-repair pasted code 开关与一句说明；浏览器本地偏好与手动 AI Repair 的规则不变，不在编辑器内常驻说明。第 05/06、07/08 状态分别共享正常/最小化外观，偏好差异不制造额外界面。
- Code Diff 在既有 DiffViewer 02 上继续简化：去掉模式切换、重复统计和说明，保留左右对照、变化定位和底部操作；长代码沿用现有 AI Repair 的同步滚动与右侧变化概览。极简按钮使用独立组件 `28:1065`、`28:1067`，共享按钮 `1:527`、`1:530` 保持原样，避免影响其他页面。预览源为既有 `1:264` 图层；Figma 候选副本为 `28:1025`、`28:1045`。这些是静态图层，候选渲染和版本保护仍需后续实现。

极简尝试前已通过 Figma Save Local Copy 保存完整可编辑备份：`Default-backup-2026-12-13.fig`。以下 Figma 节记录设计过程；本地实现与验收见下一节。

## 本地实现与验收（2026-12-13）

已按用户后续授权在原任务 worktree 实现大段粘贴自动准备修复、版本保护、候选预览、用户采用与撤销、Help 旁设置、Error Bar 最小化与复制，以及极简只读源码 Diff。明确不实现「03 图形编辑器，先看图再看细节」；未加入图形差异、图上编辑或发布前强制复核流程。

运行时说明、事件名称、触发条件和统计口径见 [auto-repair-paste.md](../features/auto-repair-paste.md)。Figma 本身仍为静态稿；不将运行时代码的本地验收表述为 Figma 原型验收。

- 167 项相关回归测试通过，覆盖版本变化、迟到结果、超时、采用前校验、撤销、复制、编辑器及两种外壳接入；分析事件 tracker 另外 149 项测试通过。
- `pnpm typecheck:ratchet` 通过：没有文件超过仓库类型错误基线。完整类型检查仍有仓库既有错误，未更新基线来放宽限制。补充 Vuex 4 的类型解析路径，并修正由准确类型解析暴露的三个测试夹具注解。
- `pnpm build:diagramly` 通过；未部署。目标文件 lint 无错误，仍有非阻断风格警告。
- Playwright CLI 在本任务独立 Chrome 会话、1440×900 桌面视口验收 Mermaid：真实 CodeMirror 粘贴路径 → 自动准备 → 候选预览 → Copy for AI → 最小化/恢复 → 长代码 Diff → 点击与连续拖动概览 → 采用 → 撤销。左右纵向值均为 700、横向均为 180；连续拖动后左右纵向值均为 3473。
- OpenAPI 桌面视口验收 Ace 粘贴、独立预览、采用前保留原文、采用后写回，以及关闭自动后不请求但手动仍可用。复制失败为中性轻提示，2.5 秒后消失，无 Retry copy 或手动复制入口。
- 浏览器验收使用固定候选服务响应与 Mixpanel SDK 传输 stub，实际执行生产事件入口并捕获完整漏斗及复制/最小化事件。检查新增事件未包含测试 DSL、Prompt 或后端 job ID；没有向正式 Mixpanel 写测试数据。真实模型调用与线上事件入库未在本轮验证。
- 验收图与回执在 `.tmp/auto-repair-implementation/`：`ready.png`、`diff-long.png`、`applied.png`、`openapi-ready.png`、`ui-results-final.log`、`openapi-results.log`、`preferences-copy-results.log`。

相邻 PR #983 调整轮询服务、#1182 替换 OpenAPI 外壳，本轮未引入它们的重构；保留现有服务接口，OpenAPI 通过小型 Vue/React 桥接接入新设置与建议区域。后续合并外壳重构时应保留这些接入点。

## 状态

| 状态 | 节点 | 行为 |
| --- | --- | --- |
| 01 自动准备 | `1:299` | 错误栏默认展开，右上角可最小化；处理状态仅在 Error Bar 显示 |
| 02 修复建议 | `1:356` | 沿用原有图形预览，补充 Suggested fix、单行摘要、Apply fix、View changes、Dismiss |
| 03 已采用 | `1:413` | 更新代码与图形，编辑器保持现有外观；底部提供 Fix applied / Undo repair；尚未 Publish |
| 04 查看差异 | `1:470` | 统一采用精简后的 DiffViewer 02：浅色左右对照，多处变化时定位，AI 场景使用 Apply Code |
| 05 普通错误 | `1:676` | 忽略、撤销或后台失败后的相同可见终态；原文与手动 AI Repair 保留 |
| 06 自动关闭 | `1:744` | 当前浏览器不自动请求；保留手动 AI Repair 与重新开启入口 |
| 07 错误栏最小化 | `8:709` | 用户主动最小化后的状态；左下角保留红色错误按钮供恢复 |
| 08 自动关闭后的最小化 | `8:776` | 自动偏好仍关闭；用户可恢复错误栏，找到手动 AI Repair |
| 09 设置入口示意 | `28:724` | 顶部 Help 旁的齿轮菜单展开，统一开启或关闭 Auto-repair pasted code |
| 10 复制交互说明 | `28:898` | Copy error / Copy for AI 的悬停提示、独立成功反馈、复制不可用时的轻提示及实际剪贴板内容 |

第 05 步共享可见终态，不表示三个原因在分析事件里合并。原型总览分组为 `1:827`；页面下方另放可复用的按钮、预览图形和编辑器组件。

## Code Diff 统一与精简（更新于 2026-12-13）

第 04 步以 Default → DiffViewer 的「02 逐处核对源码差异」（源节点 `1:841`）作为统一视觉版本，替换上一版深色 AI Repair 对照弹窗。本轮进一步精简源稿与 AI Repair 派生稿，保留浅色双栏、行号、红绿差异、蓝色当前变化标记和必要的变化定位。图形预览继续保留在第 02 步完成提醒中。

- 查看改动使用与来源相同的 1400 × 760 复核页布局，标题仍为 Review changes；原第 04 步节点 `1:470` 保留。
- AI 场景的比较基线是当前待修复原文，左右分别标为 Original code / Repaired code；移除重复的 Before repair / Not applied。上下文归为 Order processing · Mermaid · AI Repair。
- 移除单独的变更总数、增删改统计、版本号、重复说明和外框。DiffViewer 多处变化时仅用 1 / 3 与前后箭头定位；AI 示例仅修复第 7 行缺少的冒号，只有一处时隐藏定位控件。变更计数仍以净变化的连续块为单位，计数语义未改变。
- 移除 Source / Diagram 模式切换。独立的图形差异探索稿 `1:842` 继续保留，并维持“可能不实现”的范围说明。
- 底部保留 Back to editing；主操作为 Apply Code，表示采用本次修复，不将图表发布到 Confluence。关闭或返回不写入候选。
- 本轮复核页沿用只读对照结构，不增加旧深色界面的逐行复选框或编辑区；长代码保留现有 AI Repair 的滚动模式，见下一节。运行时 `AIRepair.vue` 未修改。
- View changes 使用已经生成的候选，不因查看差异重新发起 AI 请求。源版本守卫和应用前校验继续生效。
- 派生的统一版 Figma 组件为 `20:1101`，AutoRepair 第 04 步使用实例 `20:1102`。本轮同时更新 DiffViewer 源稿 `1:841` 与该派生组件；源稿仍非派生组件的实例，两页尚未自动联动。共享按钮主组件 `1:527`、`1:530` 不变，本轮仅覆盖对应实例的标签、尺寸与外观。

后续功能实施应复用同一 Code Diff 渲染器，并通过基线、候选、上下文及主操作配置区分「未发布改动」与「AI 修复」。本轮为 Figma 视觉统一和静态稿，未实施运行时代码重构。

### 长代码的滚动方式

- 标题、上下文、左右列标题及底部操作固定，只有代码区滚动；左右代码同步纵向与横向滚动。
- 溢出时，右侧保留现有 AI Repair 的 40px 变化概览：红绿标记表示全篇变更位置，半透明滑块表示当前可见范围。运行时沿用点击定位与拖动滚动；短代码没有溢出时隐藏概览。
- 本轮源码依据为 `src/components/AIRepair.vue` 的 `leftScrollRef` / `rightScrollRef`、`syncScroll`、`minimapRef` 与 `handleDragStart`：代码中已同步 `scrollTop` 和 `scrollLeft`，右侧概览使用 `w-10`。这是既有组件的源码证据，不代表本轮对新稿执行了浏览器交互测试。
- 新增长代码静态示意 `32:837`，位于 DiffViewer 页面右侧；内含复核页 `32:840`、右侧概览 `32:953`、代码视口 `32:850` / `32:883`。以 500 行文档中第 121–139 行和第 3 / 8 处变化为示例；仅绘制当前片段，未搭建可滚动原型。
- 原稿维持 Menlo。云端编辑环境无法加载 Menlo，新增长代码示意单独使用可用的 JetBrains Mono Regular，已向用户说明；实施继续沿用产品现有等宽字体。
- 已导出并目视检查精简源码稿、长代码稿与 AI Repair 派生稿：列标题与页脚独立于裁剪代码视口，末行裁剪表达溢出，右侧概览不遮挡代码。图片位于 `.tmp/auto-repair-design/diff-minimal-20261213/` 的 `source-short.png`、`source-long.png`、`ai-repair-review.png`。原生滚动与双栏同步交互仍为设计约定，未在静态 Figma 中验收。

## 底栏简化（2026-12-12）

按用户反馈移除显示 `Mermaid / Unpublished changes` 的白色状态栏。错误栏默认展开，72px 错误区直接贴底；用户可主动最小化。已采用时，40px 中性修复结果条直接贴底。1400 × 760 示例中，展开的错误栏从 y=688 开始，修复结果条从 y=720 开始，底边均为 760。

DiffViewer 也引用同一个编辑器组件，因此只在 AutoRepair 六个实例中关闭状态栏可见性，没有删除共享组件里的原始图层。复核确认 DiffViewer 和另一页的原编辑器组件与本次修改前一致。已导出并检查完成提醒与六状态总览。

同时移除六个状态标题栏中常驻的 `Auto repair on/off`。自动修复偏好不再夹在图表标题与类型切换之间。2026-12-13 更新：移除预览区底部的 Turn on/off 链接，统一从顶部 Help 旁的设置入口操作。

## 设置入口与现有编辑器布局（2026-12-13）

- 经核对 `Workspace.vue` 与 `Editor.vue`，现有代码没有 CODE / Mermaid、PREVIEW / Mermaid 这一行面板标题栏；已从 AutoRepair 编辑器组件和八个关联示例中删除，并将代码、预览及高亮位置相应上移。
- 在已有顶部工具栏的 Help 右侧、Publish 分隔线左侧新增 32 × 32px 设置入口，使用项目现有 Heroicons Cog6Tooth 图标。此项为设计新增入口，尚未实现到代码。
- 展开 Editor settings 后，以固定标签 Auto-repair pasted code 和开关表达偏好；开启与关闭使用同一位置。代码面板或 Error Bar 收起后，顶部入口仍然可见。
- 菜单仅显示开关与 Suggest fixes after pasting code. 说明，不重复展示保证性卡片或常驻技术说明；偏好仍保存在当前浏览器，关闭自动后仍可手动 AI Repair。实施时需为图标按钮提供 Editor settings 的可访问名称、tooltip 和键盘展开/关闭行为，并在相应帮助中说明偏好范围。
- 第 09 张示意位于 `28:724`，设置按钮源节点为 `28:862`，展开菜单为 `28:850`；为可编辑静态稿。DiffViewer 的源码差异标题栏保留。

## Error Bar 默认展开与最小化（2026-12-12）

- 有语法错误时，Error Bar 默认展开，直接显示错误详情；可手动修复的状态同时显示 AI Repair。
- 右上角增加独立的 28 × 28px 最小化按钮，使用现有 Heroicons MinusIcon 的减号图形；栏内左侧的红色图标用于标识语法错误。
- 用户点击最小化后，Error Bar 隐藏且不再占用底部高度；左下角保留 28 × 28px 红色错误按钮，点击后恢复错误栏。
- 最小化时收缩按钮在上、红色错误按钮在下，左边距 8px、间距 8px。代码面板收缩按钮独立保留；错误标识和恢复按钮沿用同一警告图标。
- 1400 × 760 示例中，默认展开的 Error Bar 位于 y=688、高 72px，最小化按钮在栏内 x=1364、y=4；最小化后左下角收缩按钮 y=688、错误按钮 y=724。
- 最小化只改变错误栏的可见性，不取消后台 AI Repair、不改变自动修复偏好，也不影响修复就绪卡。默认展开避免将手动修复入口藏在未解释的图标后。
- 用户主动最小化后，在当前编辑会话内保持选择；继续输入、错误内容变化或 AI 修复状态变化不强制重新展开。重新进入编辑器或加载另一图表时恢复默认展开。
- 无错误时隐藏 Error Bar 和红色错误按钮；代码面板收缩按钮继续保留。代码面板收起时，最小化错误栏的恢复入口也应保留。
- 实施时最小化按钮提供 Minimize error bar 的 tooltip 和可访问名称；红色恢复按钮提供 Show error details，设置正确的 `aria-expanded`。操作不抢走代码输入焦点。
- 事件计划区分默认展示和主动操作：`syntax_error_details_opened` 使用 display_reason=default|restored；`syntax_error_details_minimized` 只在用户点击最小化时触发。实施前注册并复核同义事件，不记录错误原文。

编辑器中的第 01/02/05/06 步展示错误栏默认展开；第 07/08 步展示主动最小化后的状态。第 04 步是独立的统一版 Code Diff 复核页，不重复叠加编辑器错误栏。合计八个状态。原型连线接口仍不可用（`Failed to update reactions: undefined`），不将静态稿宣称为可点击原型。

## Error Bar 的 Copy error / Copy for AI（2026-12-13）

在错误栏右侧、最小化按钮之前增加两个独立操作。正常展开的第 01/02/05/06 步显示；第 07/08 步最小化后随错误栏一起隐藏，恢复错误栏后可用。

| 操作 | 复制内容 |
| --- | --- |
| Copy error | 图表类型、错误位置和完整错误详情，纯文本，不包含 DSL |
| Copy for AI | 可直接粘贴给 AI 的完整修复 Prompt：修复要求、图表类型、完整错误详情，以及与该错误对应的完整报错 DSL；不是修复候选或已保存的旧版本 |

- 两项都只写入本地剪贴板，不自动请求 AI、不修改编辑器代码；Copy for AI 不应计为 ai_repair_requested。
- Copy for AI 包含全部 DSL，不只复制当前可见的代码行或错误附近片段。错误与 DSL 必须对应同一源版本；输入导致版本暂时不同步时，等待最新校验后再允许复制 AI 上下文。
- 复制成功后，仅被点击的按钮短暂显示 Error copied / Prompt copied，使用绿色反馈；随后恢复默认文案。按钮固定宽度、焦点位置不变，复制结果通过 status 宣告。复制不可用时，仅显示中性灰色轻提示 Couldn’t copy. Please try again.，两个按钮继续使用原文案与默认样式，不切换为红色或 Retry copy。
- 按用户决定，复制失败不增加查看 Prompt 弹窗、手动复制入口或其他恢复流程。原按钮仍可正常再次操作；不显示虚假的成功状态。
- Tooltip 分别为 Copy diagram type, error location and details、Copy a repair prompt with the error and full DSL；同时支持悬停与键盘聚焦，保留完整可访问名称。窄视口应调整操作布局，不挤掉 AI Repair 或最小化入口。
- 1400px 示例中，Copy error 位于 x=1076、宽 128px，Copy for AI 位于 x=1212、宽 144px；均高 28px，按钮之间及与右侧最小化按钮相隔 8px。宽度覆盖成功/失败文案，避免反馈时跳动。
- 第 10 张 `28:898` 展示两种 tooltip、两个独立成功状态、中性复制轻提示和两种实际剪贴板内容。Copy error 可复用组件为 `20:1188`，Copy for AI 为 `20:1193`，已同步到 AutoRepair 全部关联错误栏。
- 新事件计划为 syntax_error_copy_requested、syntax_error_copy_completed，属性包含 copy_target=error|ai_context、payload_format=diagnostics|repair_prompt、prompt_template_version=v1（AI Prompt）、macro_type、outcome=copied|clipboard_failed、code_length 等枚举或数值。仅记录主动操作与结果，不新增逐次展示曝光事件，不记录错误文本或 DSL 正文。实施前先注册 catalog/types。

Copy for AI 的文本示例（实际复制时使用当前完整内容）：

````text
Please fix the syntax errors in this Mermaid diagram.
Preserve its meaning, participants, and message order.
Make only the changes needed to resolve the reported errors.
Return the complete corrected DSL, followed by a short explanation.

Diagram type: Mermaid

Error details:
Parse error on line 7: expected ':' after Database.

Source code (the complete code that produced this error):
```mermaid
sequenceDiagram
    participant User
    participant API
    participant Database

    User->>API: Place order
    API->>Database Save order
    Database-->>API: Order saved
    API-->>User: Order confirmed

    Note over User,Database: Order processing
```
````

本轮只更新 Figma、复制内容约定和分析事件计划，未实现或验证浏览器剪贴板行为。

## 触发与一致性

- 触发需要真实 paste 事件、大段阈值、支持的宏类型、现有 AI Repair flag 和持续错误。大段阈值待数据校准，不在本轮定死。
- 稳定等待复用 `AI_REPAIR_ARM_DELAY_MS`，不另复制时长。普通逐字输入、打开已有错误内容不属于这次新增自动触发范围。
- 每个宏类型和源版本最多自动请求一次。Dismiss 仅忽略本次，不关闭后续自动修复；关闭自动单独保存当前浏览器的偏好，并恢复手动入口。
- 候选需非空、有实际变化、通过对应类型的语法及预览检查，且仍对应当前源版本，才展示提醒。
- 继续输入、切换类型、载入其它内容或离开时，取消或忽略旧请求与候选。采用瞬间再次检查版本，禁止旧结果覆盖新输入。
- 后台失败、超时、无变化或候选无效时，保留普通错误和手动入口，不循环自动重试。
- 撤销只恢复本次采用前的快照。后续编辑后撤下专用 Undo，避免覆盖新输入；编辑器自己的撤销历史继续工作。
- 建议区域不抢焦点；实施时用 polite live region 宣告。差异界面由用户主动打开，关闭后焦点返回入口。窄视口在原有预览区内纵向排列，不能覆盖代码。
- Confluence 仍是图表内容的持久来源。临时候选和撤销快照不依赖 D1，也不增加后端图表正文存储。

## 现有代码依据

- `src/components/SyntaxErrorBox.vue`：当前受支持类型、Forge flag、持续错误等待及手动入口。点击才打开 `AIRepair`。
- `src/components/AIRepair.vue`：当前请求生命周期、错误处理、代码差异与应用逻辑。
- `src/components/Editor/diagramPaste.ts`：Sequence/Mermaid 的 `input.paste` 检测，能提供粘贴文本及前后版本；不能据此假设 OpenAPI/PlantUML 也已具备同一适配。
- `src/components/aiRepairArming.ts`：持续错误等待的唯一时长配置。
- `src/utils/analytics/catalog.ts`、`types.ts`：当前 AI Repair 生命周期事件及隐私约束。

## 实施前的分析事件计划

本轮没有修改功能或埋点代码，也没有提交。实施前先在 catalog/types 注册新增事件和属性，再写功能；是否提交由用户另行授权。

公共属性：`feature_area=ai`、`surface`、`macro_type`、`repair_trigger=large_paste_auto|manual`、`auto_repair_enabled`。行数及长度可以记录，禁止记录代码正文、错误原文、prompt、job id 或客户信息。

| 事件 | 触发 | 主要属性 |
| --- | --- | --- |
| `ai_repair_requested`（复用） | 实际发起请求前 | repair_trigger、paste_line_count、既有性能字段 |
| `ai_repair_succeeded`（复用） | 候选生成并通过校验 | repair_trigger、duration_ms、changed_line_count |
| `ai_repair_failed`（复用） | 请求或候选校验失败 | repair_trigger、封闭失败原因及阶段 |
| `ai_repair_suggestion_shown`（新增） | 有效提醒卡实际出现，每候选一次 | repair_trigger、changed_line_count |
| `ai_repair_changes_viewed`（新增） | 用户打开代码差异 | repair_trigger、surface=modal |
| `ai_repair_applied`（复用） | 当前候选成功写入编辑器 | repair_trigger、既有应用字段 |
| `ai_repair_dismissed`（复用） | 用户忽略当前候选 | repair_trigger、dismiss_reason |
| `ai_repair_auto_disabled`（新增） | 成功保存关闭偏好 | preference_scope=browser |
| `ai_repair_auto_enabled`（新增） | 用户重新开启并保存偏好 | preference_scope=browser |
| `ai_repair_invalidated`（新增） | 当前源变化使请求或候选失效 | repair_trigger、封闭失效原因 |
| `ai_repair_reverted`（新增） | Undo 成功恢复原文 | repair_trigger、outcome |

自动通知曝光不能冒充 `ai_repair_button_shown`；该事件继续表示手动按钮实际可见。自动请求需要独立触发属性，避免混入现有手动点击转化率。

## 验收及限制

- 已导出八状态总览、默认展开、主动最小化和完成卡片并目视检查；代码、图形和操作区域可辨，无相互覆盖。默认错误栏显示最小化按钮；最小化后收缩按钮在上、红色错误按钮在下。已采用状态无错误栏和红色警告。
- 已回读图层：含原生文本、组件实例和矢量；完整 UI 没有使用截图或 IMAGE 填充。UI 字体为 Inter，代码字体为 Menlo。
- 原生 prototype 连线 **SKIPPED**：`reaction_update` 返回 `UNKNOWN_ERROR: Failed to update reactions: undefined`；回读 `reaction_list` 没有连线。没有将原型声明为可点击，也没有执行点击验收。
- 本轮未实现真实 AI 请求、粘贴阈值、版本守卫、浏览器偏好、响应式或键盘/读屏功能；上述内容是实施约定，不是已验证的运行时行为。
- 本地导出：`.tmp/auto-repair-design/` 下的 `preparing-fix.png`、`fix-ready.png`、`error-details-expanded.png`、`error-bar-minimized.png`、`existing-code-diff.png` 和 `overview.png`（git-ignored）。未 commit、push、合并或发布。

开发 worktree：`/Users/fengruixiang/.codex/worktrees/auto-repair-design/conf-app`，分支 `codex/auto-repair-design`，起点 `8a35aaceba3cffbaac7b4603f533211c146889a2`（最新 origin/main）。
