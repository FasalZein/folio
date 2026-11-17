---
type: deck
style: gulf
title: Pilot Requests
date: 2026-11-17
status: draft
confidentiality: Internal
---

::slide{layout="tile-grid"}

:::title
Pilots in 2026
:::

:::tiles
```stat-row
items:
  - label: Pilots run
    value: "12"
  - label: Pilots kept
    value: "7"
```
:::

::slide{layout="statement"}

:::statement
Pilots start only with a budget.
:::

:::body
```decision-tree
flow: |
  flowchart LR
    request(Pilot request) --> roadmap(Fits the roadmap?)
    roadmap -->|yes| pilot[Run a pilot]
```
:::
