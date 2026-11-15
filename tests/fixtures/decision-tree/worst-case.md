---
type: report
style: gulf
title: Clinic Triage
date: 2026-11-15
status: draft
confidentiality: Internal
---

# Long node text and a long line label in a question chain

```decision-tree
flow: |
  flowchart TD
    visit(Walk-in visit at the front desk) --> urgent(Chest pain, breathing trouble or heavy bleeding?)
    urgent -->|Yes, or the visitor says it is urgent| doctor[Doctor now, before any other visit in the queue]
    urgent -->|No| recent(Seen here in the last 30 days?)
    recent -->|Yes| nurse[Nurse review today]
    recent -->|No| slot(Booked slot free within 7 days?)
    slot -->|Yes| keep[Keep the booked slot]
    slot -->|No| call[Telehealth call within 2 hours]
```

# A wide tree that is not a chain

```decision-tree
flow: |
  flowchart LR
    request(Pilot request) --> roadmap(Fits the roadmap?)
    roadmap -->|yes| budget(Budget this quarter?)
    roadmap -->|no| risk(Low risk for patients and staff?)
    budget -->|yes| pilot[Run a four-week pilot with two clinics]
    budget -->|no| defer[Plan for next quarter]
    risk -->|yes| trial[Run a trial]
    risk -->|no| backlog[Park in backlog]
```
