# DiffViewer 交互设计

设计于 2026-12-12，更新于 2026-12-14。

## 单处撤销

Sequence、Mermaid、PlantUML、Markdown 和 OpenAPI 共用这套交互。在任一栏悬停或键盘聚焦一个连续改动块，整块高亮，右侧首行显示唯一的 Undo。新增会移除整块，删除会补回整块，替换会恢复上次保存的对应行。标题和展示类型可分别撤销。

一次操作只更新本地编辑内容和草稿。仍有改动时留在复核页，底部 Redo 可恢复刚撤销的一处。再次撤销会替换这次恢复机会。最后一处撤销后退出复核，清除草稿，不发布。无法对齐的源码不显示单处撤销。原有批量放弃操作保留确认框。

[四类图](https://www.figma.com/design/2IsxqSnlkHAGnOXE9iL5Q9/Default?node-id=51-131) · [OpenAPI](https://www.figma.com/design/2IsxqSnlkHAGnOXE9iL5Q9/Default?node-id=51-341) · [多行悬停](https://www.figma.com/design/2IsxqSnlkHAGnOXE9iL5Q9/Default?node-id=51-788) · [撤销后](https://www.figma.com/design/2IsxqSnlkHAGnOXE9iL5Q9/Default?node-id=51-642)

## 首版实现范围

共用编辑器支持 Sequence、Mermaid、PlantUML、Markdown 的源码复核。标题下的入口展示相对本次加载版本的净变化，复核时可查看各类型的差异、单独放弃、全部放弃或沿用原发布流程。标题和展示类型在 Document 中单列。四份源码共享文档的发布版本，不提供历次发布浏览。

放弃操作只更新本地编辑内容和草稿。部分放弃后，若仍有标题变化，草稿通过可选的 `keepTitle` 字段保留这项编辑。载入待同步副本或存在副本冲突时，复核页暂时隐藏放弃操作。比较超出时间或大小限制时仍可读两份源码和重试，数量以未知显示。

本次覆盖桌面双栏复核。以下设计中的其他独立宏、图形差异、窄屏单列模式均未纳入首版。

## 用户目标

用户编辑图表时比较谨慎，需要随时知道相对上次保存的版本改了多少，以及将要发布哪些内容。让变化可见、可核对，同时保留直接发布的效率。

## 设计稿

FigmaMCP 文件 **Default → DiffViewer**，总览节点 `1:828`。

| 节点 | 内容 |
| --- | --- |
| `1:840` | 已采用：文档标题下的改动状态副行与完整编辑画布 |
| `33:1165` | 状态行默认与悬停对照，组件集为 `33:1179` |
| `33:1275` → `33:1183` | 交互原型，从编辑器进入源码复核并返回 |
| `38:1360` → `38:1453` | 仅一份 DSL 有改动时，确认放弃并恢复上次保存的版本 |
| `38:2239`、`38:1509` | 05 四份 DSL 计数说明及编辑器示例 |
| `38:1661`、`38:1562`、`38:1758`、`38:1855` | Sequence、Mermaid、PlantUML、Markdown 各自的差异对照 |
| `38:1952`、`38:1970` | 仅放弃 Mermaid 或放弃全部四份源码的确认框 |
| `38:1990`、`38:2039` | 只放弃一份内容后，编辑器仍显示其他类型的改动总数 |
| `1:841` | 源码并排差异复核 |
| `1:842` | 图形差异探索稿：仅保留，可能不实现，不属于交付承诺 |
| `1:843` | 零改动、新建、保存中、失败、属性变化、无法计数 |
| `4:649` | 层级对照：旧菜单式入口与已采用的标题下状态副行 |
| `32:837` | 长代码复核：固定表头与底部操作、左右代码同步滚动 |

设计稿为可编辑原生图层，复用文件内编辑器壳层和按钮实例。普通 UI 延续同文件既有设计的 Inter；源码使用项目已有 Menlo。仓库普通 UI 使用系统 sans 字体，落地时应沿用应用字体栈，不额外引入 Inter。

## 极简视觉基线

以同一文件 **AutoRepair Page 的最新设计**为基线，重点对照 `1:356`（修复预览）、`1:470` / `20:1101`（全屏代码对照）与已有极简按钮。直接沿用已有字体、配色与图标，不另建一套视觉语言。

- 编辑区移除 CODE / PREVIEW、重复语言标签、对应分区标题横线与说明性渲染字幕，代码和预览内容上移 52px。保留必要的左右分隔线和充足画布空间。
- 保留用户已确认的标题下改动状态。AutoRepair 参考顶栏为 40px；DiffViewer 为容纳标题与状态两级信息继续保持已确认的 48px，不额外扩展高度。
- 工具区沿用 AutoRepair 的 Help + Settings 布局；Publish 独立保留。编辑工具栏按钮维持 28px，高密度全屏对照操作区沿用 AutoRepair 的 36px 规格。
- 源码复核采用白底、细分隔线与轻量表头。删除 / 新增行保留浅红 / 浅绿及符号；返回采用无边框文字样式，蓝色只强调主操作。
- 复核页保留精简的变化导航、上下文与底部操作；不增加 Source / Diagram 模式切换、统计徽章或重复保存提示。长代码示例保留固定表头、固定底部操作和同步滚动的设计说明。
- 状态说明页移除彩色状态底块和圆角卡片外框，使用中性色文字和行间细线；保存失败继续使用红色文字表达异常。探索页同样简化外框、模式栏和变化明细背景。

编辑区行级色条仍暂缓，03 图形精确差异标记仅作探索。

## 已采用的信息层级

改动数表达的是文档未保存状态，和工具菜单、主发布动作属于不同信息层级。将它与 AI Chat / Templates / Help 同行且相近强调，会使其被理解为另一个工具菜单。

主稿 `1:840` 沿用对照稿 `4:649` 下方的布局。标题下用 12px 中性灰文字显示 `3 changes · Review`。标题保留原有宽度，顶栏保持 48px，右侧工具和独立的 Publish 按钮位置不变。

状态行的点击区域为 220 × 24px，与上方的标题编辑区分开。默认无下划线。鼠标悬停在行内任意位置时，仅 `Review` 显示下划线，数字与文字保持原位。点击整行直接打开差异复核页。

## 首版暂缓：编辑区行级改动色条

用户已决定暂不实现代码编辑区左侧的蓝色修改条、绿色新增条、红色删除标记。主稿已移除这些标记；首版不接入对应的 CodeMirror gutter 扩展。后续有明确需要时再单独评估，不纳入当前实施范围。

保留标题下的净改动数量、Review 入口，以及差异复核页内用于比较源码的增删高亮。首版通过“知道改了多少 → 主动进入差异页核对”提供保存信心。

## 03 的实现范围

**“03 图形编辑器，先看图再看细节”仅作探索保留，有较大可能最终不实现，不纳入首版或后续版本交付承诺。** 画面中的元素级计数、具体图形差异高亮、变化明细列表及同步平移缩放均为未验证设想，不代表实施计划或排期。保留画面用于讨论；即使最终完全不实现，也不影响其余 DiffViewer 方案交付。

以下涉及图形元素比较的口径仅描述该探索方案成立时的预期行为，不表示该能力一定会实现。没有可靠元素比较能力时继续使用 `Diagram changed`，不显示精确元素数。

## 主流程

1. 在标题下显示相对上次保存版本的净变化数，例如 `3 changes · Review`。只有可靠计算出数量才显示数字。
2. 点击状态行任意位置直接进入差异复核页，无中间摘要浮层或底部状态栏。
3. 源码复核显示 `Last saved` 与 `Your edits`，分开显示前后行号。使用背景颜色、`+ / −` 和文字共同表达差异。导航按钮逐处定位，滚动同步，长内容在容器内滚动。
4. `Back to editing` 或 Escape 返回原编辑位置，保留光标、滚动、编辑器模式及所有未保存内容。查看差异不修改内容。
5. 编辑器和复核页均保留 `Publish`，发布当前全部可保存内容。复核是可选步骤，不强制逐项勾选或增加发布确认。
6. 发布成功通常会关闭编辑器；若继续编辑，则以新保存版本重建基线。失败时保持计数和编辑内容，支持重试。

## 四份源码与一个文档版本

共用编辑器将 Sequence、Mermaid、PlantUML、Markdown 四份源码分别放在 `code`、`mermaidCode`、`plantUmlCode`、`markdownCode`。每次发布把它们随整份文档一起保存。四份改动记录各自对照同一已保存版本中的对应字段，保留各自的差异位置和滚动位置。若要查看历次发布中某一种 DSL 的演变，可按字段比较相邻的文档版本。此稿只展示上次保存至当前编辑的净变化，不提供历次发布的浏览器或四套逐键撤销栈。

| 复核标签 | 示例改动数 | 只放弃本标签后剩余 |
| --- | ---: | ---: |
| Sequence | 1 | 5 |
| Mermaid | 3 | 3 |
| PlantUML | 1 | 5 |
| Markdown | 1 | 5 |

编辑器在一份有改动时沿用 `3 changes · Review`，多份有改动时显示 `6 changes in 4 tabs · Review`。有变化的标签数和改动处数分开统计。每份先单独对比，再加上共享属性的净变化。标题、发布展示类型等文档属性只计一次，另行列出，避免把属性算入每份源码。没有改动的标签贡献零处。

打开复核时优先显示当前有改动的类型，否则定位到首个有变化的类型。复核标签切换仅改变查看对象，不能触发编辑器的类型切换逻辑、生成 Markdown 正文或修改最终展示类型。各标签的差异定位独立，Mermaid 页面中的 `1 / 3` 仅指 Mermaid 的第 1 处。多类型示例使用 `Publish all`，一次保存所有待发布的变化。发布失败保留所有改动，成功后一起重设各自基线。

## 放弃改动的范围

- 仅一份有变化时，在 `Your edits` 固定表头右侧提供 `Discard all changes`。滚动长代码时入口保持可见。编辑器标题下仍只有改动数和 Review，发布按钮保持独立。
- 多份有变化时，入口改为 `Discard changes…`。确认框默认选当前类型，例如 `Mermaid only`，按钮为 `Discard 3 changes`。改选 `All 4 tabs` 后按钮变为 `Discard 6 changes`。选择范围本身不执行恢复。若还有共享属性变更，整份恢复选项使用 `Entire document` 并明确列出将恢复的属性。
- 只恢复一种类型时，仅回退对应字段。保留其他类型的当前内容、共享属性和待保存草稿，立即重算剩余计数。未初始化的 Markdown 和用户有意清空的 Markdown 必须区分。仅整份恢复成功且无其他改动时才显示 `No changes`。
- 仅当当前图表有未发布改动且存在可恢复的保存版本时提供入口。无改动、首次新建或无法确定保存基线时隐藏。发布或恢复进行中禁止重复操作。
- 仅一份有变化时，确认标题显示具体数量，如 `Discard all 3 changes?`。数量未知时使用 `Discard all changes?`。说明中写明将恢复哪张图的上次保存版本，以及未发布的编辑会丢失。
- 初始焦点在 `Keep changes`。选择保留或按 Esc 均回到原复核位置，保留全部编辑并还原焦点。只有明确选择红色确认按钮才执行恢复。关闭复核或返回编辑均不会丢弃内容。
- 整份恢复范围与本次可发布的内容一致，含全部源码、标题、类型和可保存设置。只处理当前文档本次编辑对应的草稿和待写入任务。保留其他文档及其他会话的内容。恢复不触发发布，不改动已保存版本或版本历史。
- 成功后回到编辑器，更新源码、预览及计数。重新打开时不再提示恢复刚放弃的内容。若基线变化或恢复失败，保留编辑和草稿并提示重试，不显示已恢复状态。

## 计数口径

统一总数由可保存内容的净变化构成；复核页明确分列 source blocks、elements、properties，不能把不同单位都暗示为源码行数。显示分组后，总数必须等于各项之和。反复编辑同一区域不累加操作次数。

| 编辑类型 | 数量含义 | 复核内容 |
| --- | --- | --- |
| Sequence / Mermaid / PlantUML | 被未变化内容隔开的连续源码变化块；相邻删除与新增构成一次替换，计一个 edited block | 源码并排；能够渲染时可切到同一图表的前后图 |
| OpenAPI / AsyncAPI | 按用户编辑的 YAML / JSON 源码变化块统计，不声称识别了 API 的业务语义 | 源码；格式错误仍可比较文本 |
| Graph（仅探索，可能不实现） | 候选口径：有稳定身份的图形元素；同一元素的标签、位置、尺寸或样式变化合计一个 edited element；连接线也属于元素 | 探索画面：同步平移缩放的前后图，新增 / 修改 / 删除列表 |
| Embed | 实际保存的 URL 与设置字段，每个不同字段计一个 property | 字段旧值与新值；不比较远端网页的动态内容 |
| 标题、图类型及其他可保存设置 | 与保存基线不同的字段，每个字段计一个 property，并在复核页中单列 | 字段旧值 → 新值 |

图形元素识别仅作探索保留，可能最终不实现。如决定另行开展，需要先验证 Draw.io 的模型、稳定 ID、内容读取和旧预览可用性。无法可靠识别时显示 `Diagram changed`，不把 XML 字节变化换算成元素数量。已有记录不能渲染时，明确标记旧预览不可用，并提供可得到的内容对照。

发布展示类型变化时单列 `Type: Sequence → Mermaid`。每种语言只和自己的旧源码比较。所有随本次发布持久化的源码都要计入，包括当前未打开的标签。复核时切换标签不产生类型变更。

源码可规范化平台换行和编辑器自动补上的最终换行，沿用现有 draft 文本规则；不能一律忽略空格、缩进或格式变化，因为 YAML、DSL 中它们可能有意义。Graph 需排除不影响保存结果的时间戳等易变元数据；具体白名单通过真实保存行为验证。

标题变化应区分用户编辑和打开新图时自动生成标题；后者不单独造成脏状态。标题与设置是否持久化应依据各编辑器真实保存契约确认。

## 基线、状态与布局

- 基线来自本次载入的 Confluence 保存内容；本地逐步计算，不依赖 D1 或后台服务保存图表正文。
- 成功保存前不移动基线。保存中锁定重复发布，仍显示当前计数；失败保留基线、内容与计数。
- 从草稿恢复后仍对比已载入的保存版本；远端版本变化沿用现有冲突处理，不静默替换用户正在核对的基线。
- 相同内容或撤销恢复显示 `No changes`，不额外改变项目现有退出和发布规则。
- 首次创建显示 `New diagram`，提供当前预览，不把全部初始源码称为数百处修改。
- 计算中显示 `Calculating changes…`；比较失败显示 `Changes unavailable` 并提供重试，保留现有可发布能力。
- 图形已变化但无可靠数量时显示 `Diagram changed`；文本 diff 不依赖渲染成功，语法错误仍可核对源码。
- 文档标题与改动状态构成上下两级信息；工具菜单与 Publish 保持原有布局。顶部标题可用宽度与顶栏高度保持不变；窄屏优先将 AI Chat / Templates / Help 辅助操作折叠为图标或菜单，不挤压标题，也不让主操作换行。复核切换为单列统一差异，保留 sticky 导航和发布区域。
- 键盘可进入计数、差异导航、返回及发布；提供可见焦点、可访问名称。计数播报在输入停顿后节流，不逐键播报。
- 单处撤销按复核块操作，编辑器的逐键撤销仍由各自编辑器管理。

## Analytics 先行计划

首版已在 `src/utils/analytics/catalog.ts` 和 `types.ts` 注册源码复核与放弃事件。以下为设计阶段的事件计划，已接入的具体属性以这两个文件为准。

共用属性：`feature_area=diff_viewer`（若目录已有合适分类则复用）、`surface`、`macro_type`、`comparison_status`（exact / changed_only / no_changes / new / unavailable）、`count_unit`（source_blocks / elements / properties / mixed）、`change_count`（仅精确时）、`added_count`、`edited_count`、`removed_count`、`property_count`。

| 事件名（提案） | 触发 | 关键额外属性 |
| --- | --- | --- |
| `diff_review_opened` | 用户点击标题下的文档状态副行，进入完整差异复核 | entry_point=editor_document_status，view_mode=source / diagram / properties |
| `diff_review_navigated` | 用户定位到另一处差异或切换复核标签 | navigation=previous / next / mode_switch / tab_switch，review_type，tab_change_count，change_index，view_mode |
| `diff_review_closed` | 返回编辑、关闭复核或成功放弃改动 | close_source=back / escape / close / discard_all，duration_ms，view_mode |
| `diff_discard_requested` | 打开放弃改动确认框 | entry_point=review_edits_header，view_mode，changed_tab_count |
| `diff_discard_cancelled` | 保留改动并关闭确认框 | close_source=keep_changes / escape |
| `diff_discard_confirmed` | 明确选择放弃改动 | discard_scope=current_type / all，review_type，discard_count（可靠时） |
| `diff_discard_succeeded` | 所选范围已恢复，草稿状态已同步 | discard_scope，duration_ms，remaining_change_count（可靠时） |
| `diff_discard_failed` | 恢复中止并保留编辑 | failure_kind=baseline_changed / restore_failed / draft_update_failed |
| `diff_comparison_failed` | 比较无法完成，一次失败状态转换只发一次 | failure_kind=baseline_unavailable / unsupported_model / computation / preview_unavailable |

复用现有 `macro_save_succeeded` / `macro_save_failed` 表达发布结果；扩展 `diff_reviewed`、`diff_change_count`、`diff_count_unit`，不另外制造重复的保存成功事件。仅计算受此提案影响的编辑会话，避免将未曝光用户归入试验分母。

不采集图表源码、标题、URL、旧值或新值；计数、枚举和时长即可。正文对比留在本地。

## 设计验收与实现前检查

已核对 Figma 导出图、原生图层、文字边界、计数、恢复源码及原型连线。在 Figma 桌面预览中从 Mermaid 复核页打开确认框，看到默认选择 Mermaid 的 3 处改动，切换到全部 4 个标签并确认，结果页显示 `No changes` 和恢复后的源码与图。其他分支已核对连线和画面，未逐一点击。恢复结果为流程终点，未模拟后续编辑和实际发布。

实现时必须再验证：源码连续块与替换计数、撤销归零、标题和类型变化、草稿恢复、Graph 模型去噪、保存成功/失败的基线迁移、各宏独立入口、窄屏以及 Forge iframe 内键盘操作。静态设计检查不能替代实际 UI 测试。

## 代码依据

- `src/model/Diagram/DiagramTypeConfig.ts` 和 `src/model/Diagram/Diagram.ts` 分别定义四种类型的字段映射与共享文档结构。
- `src/forgeIndex.ts` 的发布入口把整份 diagram 传给 `src/model/ContentProvider/Persistence.ts`。更新时 `src/model/ApWrapper2.ts` 将清理后的文档序列化到同一条版本记录中。
- `src/model/store2/ExtendedStore.ts` 在首次切到 Markdown 时可能初始化源码，复核界面应使用独立的查看状态。

- `src/components/Header/Header.vue`：共用标题栏、Publish 入口、draftDiffers / isUnsavedDraft 与草稿恢复。
- `src/components/PublishButton.vue`：Publish 和 Publishing 状态、颜色与焦点样式。
- `src/components/Editor/Editor.vue`：共用 CodeMirror 同步、Menlo 字体栈。
- `src/components/Workspace.vue`：左右分栏及独立标题栏。
- `src/utils/analytics/catalog.ts`：已有 macro_save_succeeded / macro_save_failed，新增事件应在同目录登记。
