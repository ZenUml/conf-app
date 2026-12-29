# Auto-title after the Mermaid sample is replaced: live, v2026.12.282342 (01dee5f)

Full and Lite, internal test site, unpublished drafts that were discarded afterwards. Synthetic code, real title service, desktop 1440x900. Debug bar on both: `01dee5f`.

Steps A: insert a new diagram, switch to Mermaid, wait for the title, select all, type the code below, wait 10 s.
Steps B: new diagram, switch to Mermaid, wait for the sample title, type "My own title", replace the code, wait 10 s.

```mermaid
flowchart LR
  Seed[Plant seeds] --> Water[Water the garden]
  Water --> Sprout{Sprouted?}
  Sprout -->|yes| Harvest[Harvest tomatoes]
  Sprout -->|no| Water
```

| Step | Full | Lite |
|---|---|---|
| Sample title | Request Approval and Execution Process | Request Approval and Execution Workflow |
| After replacing the code | Tomato Growth Process | Tomato Growing Process |
| Typed title, code replaced | My own title; no title request | My own title; no title request |

Screenshots: `{full,lite}-1-sample`, `-2-replaced`, `-3-typed`, `-4-typed-after-replace`.

Not checked: publishing, Sequence, PlantUML, Markdown, Diagramly, a second edit after the replacement, publishing before the new title arrives, a title typed before the sample title appears.
