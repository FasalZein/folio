---
type: report
style: gulf
title: Pilot Requests
date: 2026-11-15
status: draft
confidentiality: Internal
---

# How a pilot request is decided

```decision-tree
flow: |
  flowchart TD
    request(Pilot request) --> roadmap(Fits the roadmap?)
    roadmap -->|yes| budget(Budget this quarter?)
    roadmap -->|no| risk(Low risk?)
    budget -->|yes| pilot[Run a pilot]
    budget -->|no| defer[Plan for next quarter]
    risk -->|yes| trial[Run a trial]
    risk -->|no| backlog[Park in backlog]
```
