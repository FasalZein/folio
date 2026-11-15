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
    roadmap -->|no| backlog[Park in backlog]
    roadmap -->|yes| review
    subgraph review [Steering group]
      budget(Budget this quarter?)
    end
```
