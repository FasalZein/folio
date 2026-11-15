---
type: deck
style: gulf
title: Pilot Requests
date: 2026-11-15
status: draft
confidentiality: Internal
---

::slide{layout="statement"}

:::statement
```decision-tree
flow: |
  flowchart LR
    request(Pilot request) --> roadmap(Fits the roadmap?)
    roadmap -->|yes| budget(Budget this quarter?)
    roadmap -->|no| backlog[Park in backlog]
    budget -->|yes| pilot[Run a four-week pilot]
    budget -->|no| defer[Plan for next quarter]
```
:::

:::body
```decision-tree
flow: |
  flowchart LR
    request(Pilot request) --> roadmap(Fits the roadmap?)
    roadmap -->|yes| pilot[Run a pilot]
```
:::
