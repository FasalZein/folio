---
type: report
style: gulf
title: Lantern Keeper Report
date: 2026-11-13
status: draft
confidentiality: Internal
data: lantern.yaml
---

# Lantern Keeper Report

The keeper lit the lamp on :data[season.lit] nights.

```stat-row
items:
  - value: !data season.nights
    label: Nights lit
  - value: !data season.oil
    label: Litres of oil
```
