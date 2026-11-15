---
type: deck
style: gulf
title: Clinic Triage
date: 2026-11-15
status: draft
confidentiality: Internal
---

::slide{layout="statement"}

:::statement
```decision-tree
flow: |
  flowchart LR
    visit(Walk-in visit at the front desk) --> urgent(Chest pain, breathing trouble or heavy bleeding?)
    urgent -->|Yes| doctor[Doctor now, before any other visit in the queue]
    urgent -->|No| recent(Seen here in the last 30 days?)
    recent -->|Yes| nurse[Nurse review today]
    recent -->|No| slot(Booked slot free within 7 days?)
    slot -->|Yes| keep[Keep the booked slot]
    slot -->|No| call[Telehealth call within 2 hours]
```
:::
