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
    roadmap -- the end of intake --> End[Run to the end]
    roadmap -->|no| END[Park in backlog]
```
