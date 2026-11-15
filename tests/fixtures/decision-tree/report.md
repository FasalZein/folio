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
    roadmap -->|no| backlog[Park in backlog]
```

# Who reviews a pilot

```decision-tree
flow: |
  flowchart TD
    pilot(Run the pilot) --> review(Review with sponsors)
    review -->|keep| scale[Plan the roll-out]
    review -->|stop| close[Write the close note]
```
