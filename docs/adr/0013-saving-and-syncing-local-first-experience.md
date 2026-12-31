# ADR-0013 保存与同步：本地优先体验（local-first experience）

**状态：** 已接受（2026-12-05，主人确认）
**范围：** 用户发起的所有写入（保存图表、编辑 API 规范、查看器内重命名、Embed 选择等），以及后台写入（PNG 备份、Magic writeback 等）。现在落地的是"保存图表"（Diagram 编辑器、Graph 编辑器），分阶段落地：发布 2 是 PR #1418（已合并 `84afd5083`，静默重试 + 一行中性文字），发布 3 是本节第 5 节的其余机制（PR #1434 实现，受功能开关 `local-first-sync-enabled` 控制，见 5.8）；其他界面按第 6 节排期跟进。
**依赖：** [ADR-0012](0012-content-document-belongs-to-a-page.md)（内容文档属于一个页面；同页重复在编辑前拦截）。
**设计：** [Figma Conf App，画板 03.08 · Save failure（node `812:592`）](https://www.figma.com/design/xyLOTL0IvXNszqFCKCdAp0/Conf-App?node-id=812-592)；截图见 5.7，流程动画见 [save-sync-flow.gif](0013-assets/save-sync-flow.gif)。

## 1. 为什么需要这份决定

保存失败时，编辑器一直在报错：toast 让用户"再试一次"，或者猜一个原因（"If the page is an unpublished draft, publish it first"）。生产数据里，`save_failed_diagnosed` 中 `probe_status=page_unreachable` 的诊断，2026-08-25 到 2026-12-04 共 231 条。根因调查分出两类：一类是 Confluence 短时间内拒绝某个用户的权限（整个租户或整个 fleet 同时失败，几分钟后自己恢复）；另一类是单个用户 × 单个页面的孤立失败，原因未找到。两类里用户都没有做错什么，草稿页面也能正常保存，所以 toast 里说的原因是错的；用户在一分钟内点 Publish 十几次也解决不了。

结论是：用户的操作不应该等 Confluence 确认。同步是系统的责任，在后台完成。本 ADR 把这个原则和"保存图表"的机制定下来，并列出其他界面的已知缺口。

名称：**本地优先体验（local-first experience）**。乐观 UI（optimistic UI）只是实现它的一种技术，不是原则本身。

## 2. 现状（as-built，main `a4c6c1fa9`，均有代码出处）

| # | 事实 | 出处 |
|---|---|---|
| B1 | 本地草稿存在 `localStorage`，键为 `zenuml.draft.<cloudId>.<scope>`；写入失败时什么也不做 | `src/utils/draftStore.ts:90-102`（注释 "localStorage full / disabled — silently skip"，`:100`） |
| B2 | 草稿超过 30 天，在读取时直接删除，不论它是否是唯一的副本 | `draftStore.ts:27`（`DRAFT_MAX_AGE_MS`），`:112-114` |
| B3 | 打开编辑器时，草稿不比已保存版本新（只比较时间）就删除；不记录草稿基于哪个版本 | `src/components/Header/Header.vue:427-437`；`src/components/react/Header.tsx:136-140`；`src/components/DrawIoExtension/ForgeGraphEditor.vue:186` |
| B4 | 新建宏的草稿键按页面区分：`new:<kind>:page:<pageId>`；上下文里没有页面时退回到全站共用的 `new:<kind>` | `draftStore.ts:165-176`（`newDraftScope`） |
| B5 | 缺标题时 Publish 不可用：Diagram 编辑器提示 "Add a diagram title to publish"；OpenAPI 编辑器 `disabled={!title}`。Graph 编辑器在保存前调用 `ensureTitle` 自动命名 | `Header.vue:201`；`react/Header.tsx:376`；`DrawIoExtension.vue:120-121`，`ForgeGraphEditor.vue:386` |
| B6 | 创建失败后跑一次探测（`save_failed_diagnosed`）。页面不可达时提示 "…If the page is an unpublished draft, publish it first, then try again."；页面可读但没有创建权限时提示 "…you don't have the "Add attachments" permission… Ask a space admin to grant it — retrying will not help." | `src/model/saveFailureDiagnosis.ts:105-112` |
| B7 | PNG 备份生成失败时弹 toast "Diagram backup could not be saved — try re-saving."，看到的可能是读者 | `src/model/Attachment.ts:521-525` |
| B8 | 同页重复的宏在查看器的 Edit 按钮处拦截，模态框不打开（Forge 查看器模态框里没有 `view.submit`，无法回写宏配置）。Confluence 页面编辑器里的 Edit 不经过这道拦截，也拦不住 | `src/utils/guardEditClick.ts:45-60`，`src/model/editDupGate.ts:62-67` |
| B9 | 旧内容没有完整加载时拒绝保存（`LegacyLoadBlockedSaveError`），避免覆盖真实数据 | `src/model/ContentProvider/Persistence.ts:25`，`src/forgeIndex.ts:1404-1423` |
| B10 | Embed 选中的目标已被删除时拒绝："This diagram can't be embedded — …" | `src/forge-embed-editor.ts:93` |
| B11 | AsyncAPI Studio 保存失败时显示错误面板，5 秒后消失；Retry 把 `initialSpec` 写回 Studio 的 `document` 缓冲；AsyncAPI 没有接入 draftStore | `src/components/Editor/AsyncApiEditor/AsyncApiStudioEditor.tsx:208-211, 217-227, 244` |
| B12 | OpenAPI 编辑器保存失败时弹诊断 toast，编辑器保持打开，由用户重试 | `src/forge-swagger-editor.ts:210-222` |
| B13 | 查看器内重命名失败时清空输入（`renameDraft = ''`），再弹 "Couldn't rename the diagram. Try again, or open the editor." | `src/components/Viewer/GenericViewer.vue:2263, 2274` |
| B14 | 恢复草稿横幅："Unsaved changes from {time}. Choose Not now to keep them for next time."，按钮 Restore / Discard / Not now | `src/utils/restoreDraftBanner.ts:81` |
| B15 | 内容校验类拒绝：内联编辑 `name_exists`（"A participant with that name already exists."）、`empty` | `src/features/mermaidInlineEdit/ui/copy.ts:6-8` |

### 2.1 现状录屏（真实产品，staging，用请求覆盖强制失败）

![Before：真实产品，full-stg，用请求覆盖强制失败](0013-assets/before-save-failure-forced-404.gif)

在 full-stg 上用 robot 账号、真实页面和真实编辑器录制，main `dae5de236`（含 #1432）。用 Playwright 覆盖请求，返回生产签名（HTTP 404，`{"errors":[{"status":404,"code":"NOT_FOUND","title":"Not Found"}]}`）：只拦创建 POST 时，每次 Publish 都弹 "Failed to save. Please try again."，编辑器保持打开，作者只能一遍遍点；页面探测 GET 也返回 404 时，toast 变成 "…If the page is an unpublished draft, publish it first, then try again."（B6 的第一种提示）。覆盖方法和脚本见 [forced-failure-recording.md](0013-assets/forced-failure-recording.md)，实现 PR 的 "after" 录屏复用同一个覆盖。MP4：[before-save-failure-forced-404.mp4](0013-assets/before-save-failure-forced-404.mp4)。

| 发布前 | 只拦创建：通用 toast | 创建和探测都 404：toast 说出原因 |
|---|---|---|
| ![](0013-assets/before-1-editor-before-publish.png) | ![](0013-assets/before-2-create-404-generic-toast.png) | ![](0013-assets/before-3-create-and-probe-404-toast.png) |

## 3. 原则（主人确认）

**P1. 用户的操作立即生效，不被拒绝。** 同步到 Confluence 是系统的责任，在后台完成。没同步时，状态安静地放在对象上（图标 + tooltip）：不打断，不说原因。

**P2. 操作名称表达意图，不表达结果。** 编辑器按钮仍叫 "Publish"：用户的意图是发布；同步没成功，它仍然是一次发布。结果只由同步状态表达。

**P3. 只有用户的工作可能丢失时（连本地副本都保不住），才算错误，才可以打断用户。** 其他情况都是"未同步"。

**P4. 其他人只看到最后一次同步成功的内容，永远看不到任何人的未同步状态。** 这与 Confluence 的 "unpublished changes" 标记只对参与编辑者可见一致。

**P5. 未同步的本地副本不会因过期被删除。** 只在同步成功或用户明确丢弃时删除。30 天过期只适用于普通的未发布草稿，且它不是唯一的副本。

**P6. 每一次同步状态变化都发事件。** 事件名由 division 决定，然后通知 Adaline。

**P7. 适用于所有用户发起的写入；后台写入也绝不打断用户。** 现在先落地"保存图表"；其他界面按第 6 节跟进。

## 4. 例外（不违反原则）

**E1. 只有管理员能修的原因，才说出来。** 探测证明了原因（页面可读，但用户没有 "Add attachments"/创建权限，即 B6 的第二种提示）时，状态为 **Failed**，tooltip 写出原因和谁能修（"ask a space admin"）；新建图表还写明只有作者看得到，以及补权限后要在同一个浏览器打开页面（本地副本只在这个浏览器里，文案见 5.6）。其他原因一律不说，包括 `page_unreachable`：B6 的第一种提示是错的（草稿页面能保存，权限短时失效时发布页面也没用），按 P1 不再显示。

**E2. 拒绝无效或危险的写入是允许的，前提是保住本地副本。** 包括：
- 同页重复的宏：在查看器自己的 Edit 按钮处、模态框打开之前拦截（B8，`editDupGate.ts`）。Confluence 页面编辑器里的 Edit 不拦，也拦不住。
- `LegacyLoadBlockedSaveError`（B9）。
- Embed 目标已删除（B10）。
- 内容校验：内联编辑的 `name_exists`/`empty`（B15）、AI Repair。

**E3. 商业门槛是商业决定，原则不覆盖。** 付费墙、`block_edit`、`block_create`、许可证提示（`UpgradePrompt.vue`、`LicenseNoticeStrip.vue`、`FullscreenRecoveryGate.vue`）保持原样。唯一要求：被拦住的作者的本地副本不能被删除（P5）。

## 5. 保存图表的机制（决定；发布 2 已合并于 #1418，发布 3 尚未实现）

本节是决定。5.0 是已合并的发布 2 的真实录屏；5.1 的重试部分已在发布 2 落地，其余（一定提交宏、draftKey、后台同步、状态图标）属于发布 3，尚未实现。合并 #1418 之前的行为见第 2 节。

![After，发布 3（设计动画，尚未实现）：由 Figma 03.08 画板生成，不是产品录屏](0013-assets/save-sync-flow.gif)

上图是 **After，发布 3（设计，尚未实现）** 的设计动画：作者点 Publish，"Publishing…"，对话框关闭，宏在页面上带 cloud-arrow-up 图标，悬停显示 "Not synced yet…"；之后再看页面时旋转的 "Syncing…"，同步后图标消失；最后是其他人看到的同一个宏：同步前什么也没有，同步后正常显示。机制尚未实现，这不是产品录屏。MP4 版本：[save-sync-flow.mp4](0013-assets/save-sync-flow.mp4)。

### 5.0 After，发布 2（真实，PR 构建，用请求覆盖强制失败）

PR #1418 的 PR 构建，robot 测试账号，真实编辑器；宿主页的 `fetch` 对 `POST/PUT /wiki/api/v2/custom-content` 和页面探测 GET 返回生产签名 404（方法见 #1418 证据 README，提交 `385ce17`）。字幕显示真实耗时和播放速度。

**全部重试失败：** 约 15 s 的 "Publishing…"，然后一行中性文字，编辑器保持打开；再点 Publish 重复一轮，最多一行。MP4：[release2-after-fail.mp4](0013-assets/release2-after-fail.mp4)。

![After，发布 2：重试全部失败](0013-assets/release2-after-fail.gif)

**短暂失败：** 前两次请求 404，第二次重试在 Publish 后约 10 s 到达 Confluence，静默保存，编辑器关闭，没有任何提示。MP4：[release2-after-transient.mp4](0013-assets/release2-after-transient.mp4)。

![After，发布 2：第二次重试成功](0013-assets/release2-after-transient.gif)

| 重试中（Publishing…） | 放弃后的一行文字 | Graph 编辑器，放弃后 |
|---|---|---|
| ![](0013-assets/release2-after-transient-publishing-1440.png) | ![](0013-assets/release2-after-line-1440.png) | ![](0013-assets/release2-after-graph-new-1440.png) |

下面 5.1–5.7 是**发布 3（设计，尚未实现）**。

### 5.1 Publish 的顺序

```
用户点 Publish（按钮显示 "Publishing…"）
  │
  ├─ 1. 写内容（create / update custom content），失败时静默重试 3 次（间隔 2、4、8 s，连同请求约 15 s）
  ├─ 2. 写本地副本（同步写入），读回确认
  ├─ 3. 提交宏配置（view.submit）           ← 无论第 1 步是否成功，都提交并关闭
  └─ view.submit 之后不再做任何事
```

- 重试期间只显示正常的 "Publishing…"，不显示失败。重试窗口约 15 s（间隔 2、4、8 s）；更长的中断交给发布 3 的后台同步。
- 重试用完后仍然提交宏并关闭编辑器：发布之后，宏一定在页面上（发布 3 的目标）。
- **发布 2（PR #1418，已合并 `84afd5083`）的过渡行为：** 重试用完后编辑器**保持打开**，草稿写入本地并读回确认，显示一行中性文字 "Couldn't sync to Confluence right now. Your changes are kept in this browser."，Publish 可再点。发布 3 落地（view.submit 一定提交、后台同步、状态图标）之前一直如此。真实录屏见 5.0。
- 只有第 2 步失败（本地副本保不住）时，才按 P3 打断用户。

### 5.2 draftKey

- 每个宏生成一个 draftKey，存在宏配置里；每次 create 时也写进内容 body。
- 宏配置里有 draftKey、但还没有内容 id 时，宏带"未同步"标记。

### 5.3 作者的浏览器：后台同步

- 打开页面时，作者的浏览器用本地副本在后台同步（按 draftKey create 或 update）。
- 每个图表、每个浏览器最多 5 分钟一次；没有放弃次数上限。
- 失败编辑已有图表时规则相同：后台 PUT 到同一个内容。

### 5.4 其他人

- 带标记、没有 id 的宏：只在**宿主页面**的 custom content 子项里按 draftKey 查找（与 ADR-0012 D1 和孤儿恢复一致，不跨页面查找）。
- 找到：正常渲染。找不到：什么也不显示（P4）。
- 失败编辑已有图表时：其他人看到最后一次同步的版本，没有图标。

### 5.5 绑定与重复

- 任何人在页面编辑器里打开这个宏，都会把内容 id 写回宏配置并清掉标记（Bound）。
- create 之前先按 draftKey 查找。如果已经有两份，用最新的；多余的交给现有的孤儿清理。

### 5.6 作者看到的状态（Figma 03.08）

| 状态 | 图标 | tooltip |
|---|---|---|
| Syncing | 旋转的 sync 图标（360° / 1 s 循环） | "Syncing…" |
| Not synced yet（新建） | ADS cloud-arrow-up（`color/icon/danger`） | "Not synced yet" / "Only you can see this diagram. It is saved in this browser. Will retry later." |
| Not synced yet（编辑已有图表） | 同上，显示最后一次同步的版本 | "Not synced yet" / "Your latest changes are saved in this browser. Will retry later." |
| Synced | 图标消失 | — |

| Failed（新建，E1） | 同 Not synced yet | "Not synced" / "Only you can see this diagram. Ask a space admin for the \"Add attachments\" permission, then open this page again in this browser." |
| Failed（编辑已有图表，E1） | 同上 | "Not synced" / "You don't have the \"Add attachments\" permission in this space. Ask a space admin." |

tooltip 只说状态，不给操作指示；例外是 Failed（E1）。新建图表没有同步时，其他人什么也看不到（5.4），所以新建的两条 tooltip 写明只有作者看得到。只有本地副本的操作是 create 时才这样写：编辑失败时其他人仍看到最后同步的版本。下面 5.7 的设计截图早于这次文案修改。

### 5.7 设计截图：After，发布 3（设计，尚未实现；Figma 03.08，1x）

来源：[Figma 画板 812:592](https://www.figma.com/design/xyLOTL0IvXNszqFCKCdAp0/Conf-App?node-id=812-592)。图中页面和图表都是示例内容。

| 状态 | 截图 |
|---|---|
| 作者在编辑器点 Publish："Publishing…"，静默重试后提交并关闭 | ![S1](0013-assets/S1-editor-publishing.png) |
| 作者再看页面，后台同步中：旋转图标，"Syncing…" | ![S2](0013-assets/S2-author-syncing.png) |
| 作者，同步失败：cloud-arrow-up 图标，"Not synced yet / This diagram is saved in this browser. Will retry later." | ![S3](0013-assets/S3-author-sync-failed.png) |
| 作者，已同步：图标消失 | ![S4](0013-assets/S4-author-synced.png) |
| 其他人，同步前：什么也不显示 | ![S5](0013-assets/S5-others-not-synced-nothing-visible.png) |
| 其他人，同步后（按 draftKey 在宿主页面找到）：正常显示，没有图标 | ![S6](0013-assets/S6-others-synced-by-draftKey.png) |
| 编辑已有图表失败，作者：显示最后同步的版本加图标，"Not synced yet / Your latest changes are saved in this browser. Will retry later." | ![编辑失败，作者](0013-assets/E1-failed-edit-author.png) |
| 编辑已有图表失败，其他人：最后同步的版本，没有图标 | ![编辑失败，其他人](0013-assets/E2-failed-edit-others.png) |
| 状态图标的选定方案（D）和同步中图标 | ![状态图标](0013-assets/status-icon-decided-D.png) |

### 5.8 发布 3 的实现决定（PR #1434 及其审查，事业部 2026-12-05）

下面的决定补充或修改 5.1–5.6。与前文不一致时以本节为准。

**功能开关与上线顺序。** 发布 3 受 Forge 功能开关 `local-first-sync-enabled` 控制，缺省关闭（开关不存在也算关闭）。关闭时行为等于发布 2：失败后编辑器保持打开，显示中性一行或诊断提示，不提交宏，不写本地副本，新宏的创建请求和宏配置里也不写 `draftKey`（已经带 `draftKey` 的宏保留它）。开关只管"产生新的带标记宏、新的本地副本和新的 `draftKey`"：
- 不在开关后面（任何构建都带）：按 draftKey 查找、找到就渲染、没找到就不显示的读取代码；编辑器打开带标记宏时按 draftKey 加载内容；已存在的本地副本的后台同步。这样已经提交的东西不会被搁浅，旧路径也不会把带标记的宏当成新图表。
- 上线顺序：先发布读取代码（本 PR，开关关闭）到所有变体（Diagramly → Lite → Full），等这个版本覆盖生产流量之后，再按 Diagramly → Lite → Full 打开开关。开发和预发布环境可以用 `localStorage['zenuml.localFirstSync'] = 'on'` 覆盖（生产环境忽略）。

**失败的分类（5.1 的第 3 步）。** 静默重试之后：
| 失败 | 结果 |
|---|---|
| 裸 404 且页面不可达、409、429、5xx、网络失败、超时、未知 | 提交宏并关闭，状态"未同步"，后台继续同步 |
| 探测证明缺少 "Add attachments"/创建权限（E1） | 也提交宏并关闭，状态 **Failed**，tooltip 写原因和"Ask a space admin"，文案按新建/编辑区分见 5.6（不再保持编辑器打开） |
| 其他 4xx（400、403、413、422、"容器不存在" 的 404） | 拒绝（E2）：不提交，编辑器保持打开，显示 Refused 提示（5.9 R1），草稿已证明写入。后台同步遇到这类回答时状态为 **Refused**，不再自动重试 |
| 发布 Publish 时按 draftKey 查找失败 | 不盲目创建：提交宏（带原 draftKey），保留本地副本，由后台同步解决（找到相同 = 已同步；找到不同 = 冲突；没找到 = 创建）。Publish 从不被拒绝 |

**查找。** 每次创建之前（包括第一次）都先在宿主页按 draftKey 查找；相同内容直接复用，不同内容不覆盖。查找分页，读到上限仍没有结论算"失败"，不算"没找到"。其他人只有在查找完成且没找到时才什么都看不到；查找失败时显示加载失败状态，记录事件，一分钟后重试（每个会话最多 3 次）。后台同步在同一浏览器的多个 iframe 之间加锁（Web Locks，没有时用 localStorage 锁）。重复内容的清理另开 issue #1440（5.5 所说的"现有孤儿清理"并不存在）。

**冲突。** 冲突是独立状态，不是"Will retry later"（与 E1 一样是允许的例外，因为只有作者能解决）。tooltip 和恢复横幅的文案见 5.9（C1、C2）。发布 3 之前的草稿没有基线版本，比已保存版本旧时也按冲突提供，从不静默套用。提供副本时从不覆盖作者正在输入的草稿；Restore 不清除副本，下一次 Publish 成功才清除；Discard 清除。

**后台写回。** 后台同步在每次写回或清除之前重新读本地副本；若在请求期间副本被更新（之后又一次失败的 Publish），就不动它，记为 `superseded`，下次再同步。

**导出与备份图片。** 未绑定的宏：查看器的备份 PNG 以按 draftKey 找到的内容 id 命名；PDF/Word 导出在宿主页按 draftKey 查找内容 id，用它的 PNG。

**仍然保留的主人决定（2026-12-05）。** 绑定在下一次从页面编辑器 Publish 时完成，不在打开时（打开时 `view.submit` 会关闭编辑器）。byline 编辑器没有宏可以提交，保留中性一行（缺口）。复制来的或只有旧 uuid 的宏不会被改写成带标记的宏（会让其他人看到的内容消失），保留中性一行。

**事件。** 每次状态变化都有事件：`diagram_sync_deferred`、`diagram_sync_started`、`diagram_sync_succeeded`（含 `sync_outcome: published` 和 `found_existing`）、`diagram_sync_failed`（含 `failure_reason: permanent_4xx | commit_failed | crashed`）、`diagram_sync_conflict_detected`、`diagram_sync_conflict_resolved`、`diagram_sync_superseded`、`diagram_draft_key_bound`、`diagram_draft_key_lookup_failed`、`local_copy_write_failed`。

### 5.9 少见失败的文案：Figma 03.09 的四种状态（主人决定，2026-12-06）

来源：[Figma 03.09](https://www.figma.com/design/xyLOTL0IvXNszqFCKCdAp0/Conf-App?node-id=823-1181)。主人选择按画板的四种状态实现，不合并成"冲突单独、其余一句笼统提示"的两种。编辑器里的提示（C2、R1、P3a、P3b）只在 `local-first-sync-enabled` 打开时出现；关闭时行为等于发布 2（中性一行或诊断提示，没有 P3 提示，没有冲突横幅）。tooltip（C1、R2）属于读取代码，只出现在开关打开期间产生的本地副本上（开关再关掉后这些副本照常同步，见 5.8）。与 5.8 不一致时以本节为准。

| 状态 | 出现的位置 | 文案 | 按钮 |
|---|---|---|---|
| C1 冲突，作者看页面 | 图标 tooltip | "Newer version on Confluence" / "Someone published this diagram after your change. Open it to keep yours or theirs." | — |
| C2 冲突，打开编辑器 | 左下角提示（ADS warning section message，替换原黄色横幅） | 标题 "A newer version was published"；"Someone published this diagram after your changes from {时间}. Your changes are kept in this browser."；"\"Use my changes\" puts them in the editor; Publish then replaces the newer version. \"Keep published\" deletes your changes from this browser." | Use my changes（= Restore）/ Keep published（= Discard）/ Not now |
| R1 Publish 被拒绝（E2） | 编辑器顶部提示，持续到作者操作 | 标题 "Confluence didn't accept this version"；"It isn't saved to Confluence. Your changes are kept in this browser, and this editor stays open."；"Publishing the same version again will not help. Change the diagram and publish, or copy your code and send us feedback so we can see what Confluence refused." | Copy code / Send feedback / Keep editing |
| R2 后台同步被拒绝 | 图标 tooltip | "Not synced" / "Confluence didn't accept this version. Open the diagram to copy your changes or send feedback." | — |
| P3a Publish 失败且本地副本保不住 | 编辑器顶部提示，持续到作者操作（原为 15 秒 toast） | 标题 "Not saved anywhere yet"；"Your changes didn't reach Confluence, and this browser can't keep a copy (its storage is full or blocked)."；"Keep this editor open and publish again, or copy your code so you don't lose it. Closing the editor now loses your changes." | Publish again / Copy code / Keep editing |
| P3b 输入时草稿写不进去（每个编辑器会话一次） | 编辑器顶部提示（原为 10 秒 toast） | 标题 "This browser isn't keeping a backup"；"Its storage is full or blocked, so your changes exist only in this editor until you publish."；"Publish to save them to Confluence. If you close the editor first, your changes are lost." | Publish / Copy code / Dismiss |

实现规则：

- R1 只有在草稿已证明写入时才说 "Your changes are kept in this browser"；写不进去时显示 P3a。
- "Copy code" 只在代码编辑器出现（画板标注 "code editors only"）；Graph 编辑器没有代码面板，不显示。"Send feedback" 只在装了反馈入口的编辑器出现，打开同一个反馈对话框。
- 复制的或旧格式宏、byline 编辑器仍用发布 2 的中性一行（画板没有覆盖这两种情况）。
- R2 与 Figma 不同（事业部 2026-12-06）：画板写 "publish it again"，但 R1 已说明重发同一版本无用，所以 R2 改为指向复制和反馈，与 R1 一致。
- C2 的时间用共享的 `relativeTime`（"5 mins ago"），画板写 "5 minutes ago"；不为此改共享工具（事业部 2026-12-06）。
- 代码：`src/utils/saveFailureNotice.ts`（R1、P3a、P3b），`src/utils/restoreDraftBanner.ts`（C2），`src/model/sync/syncStatus.ts`（C1、R2）。

## 6. 已知缺口与排期

"核实"列：**码** = 在 main `a4c6c1fa9` 上读了代码；**推** = 由代码推断，没有在运行中复现，修之前要先复现。

| # | 缺口 | 原则 | 排期 | 核实 |
|---|---|---|---|---|
| G1 | 本地存储写入失败时不提示（B1）。这是 P3 唯一允许打断的情况 | P3 | 与 #1418 一起 | 码 |
| G2 | 未同步的副本会因 30 天过期被删除（B2）；草稿不记录基线版本，别人后来发布了新版本时草稿被删除（B3），应改为标记冲突 | P5 | 与 #1418 一起 | 过期删除：码；"别人在中间发布"导致删除：推 |
| G3 | 缺标题时不能 Publish（B5）。改为像 Graph 编辑器一样自动命名 | P1 | 与 #1418 一起 | 码 |
| G4 | 去掉 PNG 备份 toast（B7），改为后台重试 | P1、P4 | 与 #1418 一起 | 码；实际谁看到这条 toast：推 |
| G5 | AsyncAPI 编辑器保存失败：错误面板替换 Studio，Retry 可能覆盖修改，没有本地草稿（B11）。套用同样的机制 | P1、P3、P5 | 下一步，单独工作 | 代码路径：码；修改丢失：推，未复现 |
| G6 | OpenAPI 编辑器保存失败（B12）。套用同样的机制 | P1、P2 | 下一步，单独工作 | 码 |
| G7 | 查看器内重命名失败时清空输入的标题（B13） | P1、P3 | 下一步，单独工作 | 码 |
| G8 | 用自动载入草稿取代 Restore / Discard / Not now 横幅（B14）。前提是草稿已记录基线版本（G2），否则会把旧草稿盖到别人的新版本上 | P1、P4 | 目标，未排期 | 码 |
| G9 | 如果查看器能读到每个实例的键（Forge `localId`），用它取代同页重复的 Edit 拦截（B8） | P1 | 目标，未排期 | 推（查看器能否读到 `localId` 未验证） |

### 6.1 全功能审查的新发现（未排期，由主人定优先级）

逐项审查了 `IMPACT-MAP.md` 的 F01–F77（F29 缺号），只读代码。下面只列上表 G1–G9 没有覆盖的发现，按原则分组；同一条发现只放在最主要的原则下。行号已对到 main `a4c6c1fa9`。"核实"含义同上。

**P1 操作立即生效、不说原因、状态安静地放在对象上**

| Feature | 发现 | 出处 | 核实 |
|---|---|---|---|
| F03 | 内容已写入 Confluence、但 `view.submit`/`close` 失败时，只释放 Publish 按钮，没有任何状态（#1418 不涵盖这条路径） | `src/forgeIndex.ts:1612-1616`；`src/forge-swagger-editor.ts:286-290`；`src/forge-embed-editor.ts:150-153` | 码 |
| F31 | Embed 的 Publish 失败后只调用 `stopSaving()`，没有提示；选中的 id 不合法时直接关闭编辑器 | `src/components/DocumentList/DocumentList.vue:207-210`；`forge-embed-editor.ts:67-76` | 码 |
| F17 | AI Chat 返回后用整段结果替换缓冲，作者等待期间敲的字被覆盖；失败时把原始报错显示给作者 | `src/components/AIChat/AIChatPanel.vue:960, 986` | 覆盖：码；能否撤销：推 |
| F15 | "Switch to Mermaid/PlantUML" 直接覆盖目标标签里原有的源码 | `src/components/ForeignDialectHint.vue:123-131` | 码 |
| F48 | 归档先等写入完成；失败时 `window.alert` 弹出原始错误 | `src/components/AsyncApiDashboard/AsyncApiDashboard.vue:745` | 码 |
| F49 | 放置失败（`conflict`、`failed`）不自动重试，要作者 "Reload and try again" | `src/utils/byline/placeDiagram.ts:52-54` | 码 |
| F47 | 创建后重读列表失败时标题写 "Couldn't check what you saved"，让作者怀疑没存上；byline 打不开编辑器时只写控制台 | `src/components/Byline/BylineDiagrams.vue:104-105, 1125` | 码 |
| F57 | 编辑/创建申请门：查询失败时放行，申请提交失败时仍拦住作者（"We could not save your request. Please try again."），两种失败处理不一致。门本身属 E3，不动 | `src/components/FullscreenRecovery/FullscreenRecoveryGate.vue:216`；`src/utils/paywall/fullscreenRecoveryGate.ts:56-58` | 码 |
| F67 | Agent `create_diagram` 放置时遇到页面版本冲突就放弃，并尝试删除已存好的正文（缺 scope，删不掉，留下孤儿） | `functions/agent-link/oauth/headlessTools.ts:1126-1155` | 码 |
| F39 | PDF/Word 导出的占位文字说出原因并要读者去做事；`upload_denied` 只是 401/403，达不到 E1 的证明标准 | `src/export.js:522, 588-592`；`src/model/Attachment.ts:1370` | 码 |
| F41 | 恢复副本上的大写 "READ-ONLY" 标签和 "…it may have been deleted…" 文案过重（拒绝本身属 E2，保留） | `src/components/Viewer/GenericViewer.vue:56, 987` | 码 |
| F38 | 剪贴板权限被拒时显示 "couldn't capture the diagram"，原因说错 | `src/components/ExportModal/ExportModal.vue:440-442` | 码 |
| F54 | 付费横幅 "before it affects your team" 没说影响什么，作者可能以为内容会出事（门属 E3，只涉及文案） | `src/components/UpgradePrompt/PaywallWarningBanner.vue:15, 19` | 码 |

**P2 名称表达意图，结果只由状态表达（假成功）**

| Feature | 发现 | 出处 | 核实 |
|---|---|---|---|
| F50 / F02 | "Edit diagram" 保存失败时仍进入完成页，显示 "Your diagram is ready"，"Copy diagram link" 没有作用；"Use this diagram" 失败时标题写 "Couldn't load a diagram"，只有 Close，预览消失 | `src/components/Byline/BylineActivationDialog.vue:35, 45, 179, 205-210` | 码 |
| F01 | Dashboard 关闭弹窗后不论结果都显示 "Your document has been saved…"，取消或失败时也显示 | `AsyncApiDashboard.vue:68`（触发点 `:583`、`:638`） | 码 |

**P3 只有可能丢工作时才打断；不引导作者做会丢东西的动作**

| Feature | 发现 | 出处 | 核实 |
|---|---|---|---|
| F59 | 反馈文字没有本地副本；按 Esc、Cancel 或 X，或提交失败后关闭，最多 10000 字直接丢失 | `src/features/feedback/FeedbackDialog.vue:9, 13, 117`；`src/features/feedback/feedbackSession.ts:149` | 码 |
| F42 | 加载失败文案建议 "remove and recreate this macro"，可能让作者删掉还能恢复的引用 | `GenericViewer.vue:363` | 文案：码；是否真的不可恢复：推 |
| F70 | 查看器菜单里的 `Versions` 只在控制台打印历史，作者担心丢稿时走到死路 | `GenericViewer.vue:2631` | 码 |
| F13 | "All changes will be lost!" / "Discard Changes" 对话框目前到不了；如果重新接上会违反 P3 | `src/utils/modalService.ts:66` | 码 |
| F35 | 导出标注没有落盘，刷新后丢失且不提示（不是 Confluence 写入，在原则范围外，可选） | `src/components/ExportModal/`（无 storage 调用） | 无 storage：码；丢失场景：推 |

**P4 其他人只看到已同步的内容**

| Feature | 发现 | 出处 | 核实 |
|---|---|---|---|
| F49 | "…is saved on this page but isn't placed on it." 横幅对所有打开页面的人显示，作者没做完的状态被读者看到 | `src/components/Byline/UnplacedDiagramsBanner.vue:19-25, 160` | 码 |
| F24 | 图上直接改参与者时立即写 Confluence，不走 Publish，也不经过付费门：`canUserEdit()` 写死返回 `true`；失败时没有状态也没有事件（P6）；副本或新图每改一次都新建一份没人引用的 custom content；在 Embed 里会不会写到另一页的源内容未验证 | `src/components/Sequence.vue:149, 193`；`forgeIndex.ts:1688-1694`；`src/model/ApWrapper2.ts:1597-1600`；`src/model/ContentProvider/Persistence.ts:64-66` | 代码路径：码；真实 UI 能否触发、Embed 写入：推 |

**P5 未同步的本地副本不因过期被删除**

| Feature | 发现 | 出处 | 核实 |
|---|---|---|---|
| F11 | 页面上的查看器不读草稿，对象上没有"本地有未同步改动"的状态（也是 P1 的核心缺口） | `draftStore` 只被编辑器、`restoreDraftBanner.ts` 和 `DocumentList` 引用 | 码 |
| F19 | AsyncAPI Studio 所有文档共用一个 `localStorage['document']`，挂载时用 `initialSpec` 覆盖；没发布就关闭的改动，下次打开任何 AsyncAPI 文档时被冲掉（G5 的一部分，补充具体机制） | `AsyncApiStudioEditor.tsx:166, 227` | 码 |
| F57 × E3 | 处于 `block_edit`/`block_create` 的作者进不了编辑器，看不到恢复横幅，而草稿在 `loadDraft` 时按 30 天删除；G2 落地时这类作者要一并覆盖 | `draftStore.ts:112-114` | 码 |

## 7. 后果

- 好处：保存失败不再打断用户，也不再给出错误的原因；作者的工作至少保留在本地；其他人看到的内容始终一致。
- 代价：未同步的本地副本会占用更多 `localStorage`（G2）；作者换浏览器时看不到本地副本，同步要等作者回到原浏览器；状态从"一次性的 toast"变成"持续的对象状态"，需要更多事件（P6）来观察。
- 未决：Sync pending 与 Not synced yet 在界面上是否区分，在 Figma 03.08 中还没有设计。Failed（E1）的 tooltip 文案见 5.8；Conflict、Refused 和两种 P3 打断的文案见 5.9（Figma 03.09）。
