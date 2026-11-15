---
type: report
style: gulf
title: "Shorter waits at every clinic, :mark[with more visits seen]"
date: November 2026
status: Final
version: "1.0"
confidentiality: Internal
---

```cover
label: Annual review 2026
meta: Network board report · November 2026
items:
  - label: Visits
    value: "48,200"
    caption: in 2026, up 12%
  - label: Median wait
    value: 19 min
    caption: down from 27 min
  - label: Clinics
    value: "6"
    caption: two opened this year
```

:label[Triage]

## How a walk-in visit :mark[finds the right room]

Since March, every walk-in visit passes the same three questions at the front desk. The questions take under a minute and need no clinical training. They send urgent cases to a doctor at once and keep the doctor's list free of visits that a nurse or a call can close.

Before March, each clinic used its own rules. Two clinics sent every walk-in to a doctor; the median wait there was 43 minutes. With the shared questions, the same two clinics now see walk-ins in 22 minutes.

### The three front-desk questions

```decision-tree
flow: |
  flowchart TD
    visit(Walk-in visit) --> urgent(Chest pain, breathing trouble or bleeding?)
    urgent -->|Yes| doctor[Doctor now]
    urgent -->|No| recent(Seen here in the last 30 days?)
    recent -->|Yes| nurse[Nurse review today]
    recent -->|No| booked(Booked slot free within 7 days?)
    booked -->|Yes| keep[Keep the booked slot]
    booked -->|No| call[Telehealth call within 2 hours]
```

A nurse checks every "No" path once a week. In 2026 the checks moved 38 visits to a doctor, all within the same day.

:label[Visits]

## Where the 48,200 visits :mark[came from]

```stat-row
items:
  - label: Visits in 2026
    value: "48,200"
    caption: up 12% on 2025
    fill: panel
    lead: true
  - label: Median wait
    value: 19 min
    caption: down from 27 min
    fill: tile
    lead: true
```

```stat-row
items:
  - label: Seen within a day
    value: 92%
    caption: of walk-ins
  - label: Evening slots
    value: "1,340"
    caption: added since May
  - label: Doctors on rota
    value: "23"
    caption: three more than 2025
```

::::grid{columns="2"}
:::card
```ranked-bar-list
takeaway: Visits by reason
total: "48,200"
total-caption: visits in total
rows:
  - label: Chronic care
    value: 14,900
  - label: Minor injury
    value: 9,800
  - label: Child health
    value: 8,300
  - label: Vaccination
    value: 6,700
  - label: Mental health
    value: 4,900
  - label: Other
    value: 3,600
```
:::

:::card
```nested-arcs
takeaway: Follow-up calls are furthest behind, with six weeks left.
unit: "%"
arcs:
  - label: Vaccination
    value: 86
  - label: Screening
    value: 64
  - label: Follow-up calls
    value: 41
    takeaway: true
```
:::
::::
