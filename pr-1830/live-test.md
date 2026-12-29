# 实测清单：用 Full 应用做一次真实转换（PR 1830）

执行者：有内部测试站登录会话的 Ai 会话。只用合成内容，只动自己新建的页面。

## 为什么要等合并

| 环境 | 能否在合并前测 | 依据 |
|---|---|---|
| full-stg | 否。Full 测试版只由 CI 从 `main` 部署 | `main-staging-validation.yml` |
| whimet4（可从分支部署 Full） | 否。它是 DEVELOPMENT 环境，测试后端只收 STAGING，领取任务会得到 403 | `functions/metrics-cache/snapshot/common.ts`，`wrangler-stg.toml` |
| 生产内部站 | 要等 Full 正式发布 | 发布顺序规则 |

因此：合并后，在 full-stg 测。

## 前置状态

1. PR 已合并，`main` 的 `staging-full` 部署成功，部署的提交包含本 PR。记下提交和版本标签。
2. full-stg 上同时装有 Full（测试版）和 Lite。没有 Lite 就停下，报告协调者；不要为此安装应用。
3. 两个测试账号：A 建图，B 改图。只有一个账号时，第 5 步仍可测，但看不出“创建者”和“最后编辑者”的区别，要写明。
4. 能写测试库 `conf-zenuml-stg`。`tools/lite2full/enqueue.py` 固定写生产库，**这里不能用**。

## 步骤

| # | 做什么 | 看什么 | 通过标准 |
|---|---|---|---|
| 1 | A 新建页面 P1，标题带 `pr1830`。用 Lite 插入四个宏：Sequence、Mermaid、Graph、OpenAPI，发布 | 四张图都显示 | 作者行是 A |
| 2 | B 在 Lite 里改 P1 的 Mermaid 图并发布 | 作者行 | Created by A · Last updated by B |
| 3 | 编辑 P1：在最后一个宏后按一次回车，不打字，关闭编辑器，不发布 | 页面有未发布草稿 | 草稿末尾只多一个空段 |
| 4 | A 新建 P2，放一个 Lite Mermaid 图并发布；再编辑，加一句话，关闭，不发布。新建 P3，用 Full 的 Embed 宏，先留空 | 记下 P1、P2 的页面 id 和版本号 | P2 草稿里有那句话 |
| 5 | 排队试跑（下方 SQL，`dryRun` 为 1，页面填 P1、P2），等下一个整点触发 | `statsJson`、`pageResults` | P1 `pagesSucceeded`，P2 `pagesSkippedUnpublishedEdits`，`macrosConverted` 为 4；两页版本号都没变 |
| 6 | 换新 id 再排一次，`dryRun` 为 0 | 同上，再看两页 | P1 版本加 1；P2 版本、正文和草稿都没变 |
| 7 | 打开 P1 | 四个宏都是 Full，图形和原来一样 | 作者行是 A，不是应用名；Mermaid 的最后编辑者是 B；日期是 Lite 原图的日期 |
| 8 | 四张图逐一打开 Fullscreen | 作者行 | 与第 7 步相同 |
| 9 | 在 P3 的 Embed 宏里选 P1 的 Mermaid 图，发布 | 作者行 | 与第 7 步相同 |
| 10 | B 在 Full 里改 P1 的四张图，各自 Publish，刷新页面 | 新内容和作者行 | Created by A · Last updated by B，日期是今天 |
| 11 | Mermaid 图：More → Version history → 恢复版本 1 | 图形回到旧内容 | 创建者仍是 A。历史里第 1 版的作者显示应用名，这是已知情况 |
| 12 | 在 Confluence 复制 P1，打开副本 | 作者行 | 仍是 A |

每步截图。第 7 至 11 步再读一次该图的 custom content，确认正文的 `liteSource` 有 `authorId`、`createdAt`、`versionAuthorId`、`versionCreatedAt`。

第 10 步若作者行已更新而 Mermaid 图形仍是旧的，再刷新一次。这是 `main` 上原有的问题（见 issue 1599），不算本 PR 失败，但要记录。

排队 SQL（`cloudId` 取自 `https://full-stg.atlassian.net/_edge/tenant_info`，`id` 用新的 uuid）：

```bash
npx wrangler d1 execute conf-zenuml-stg --remote --config wrangler-stg.toml --json --command \
  "INSERT INTO ConversionJob (id, cloudId, pageIds, dryRun, requestSource, status)
   VALUES ('<uuid>', '<cloudId>', '[\"<P1>\",\"<P2>\"]', 1, 'internal-test:pr1830', 'queued')"

npx wrangler d1 execute conf-zenuml-stg --remote --config wrangler-stg.toml --json --command \
  "SELECT status, statsJson, failureStage, pageResults FROM ConversionJob WHERE id = '<uuid>'"
```

## 算通过

第 5 至 12 步全部符合。以下任一情况算失败，停下并保留现场：P2 有任何变化；P1 显示应用名；编辑或恢复后创建者变了；图形为空或内容不同。

超过两个整点仍是 `queued`：先核对 `cloudId` 和 Full 的部署，不要改生产库。

## 清理

1. 仍在 `queued` 或 `claimed` 的自建任务：把 `status` 改成 `cancelled`，只按自己的 `id` 更新。
2. 把自己建的 P1、P2、P3 和 P1 的副本移到回收站。先核对标题带 `pr1830`，创建者是测试账号。
3. 已完成的任务行保留作记录。
