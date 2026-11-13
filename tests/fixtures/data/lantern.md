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

The keeper lit the lamp on :data[season.nights] nights.

```stat-row
items:
  - value: !data season.nights
    label: Nights lit
    caption: !data season.change
  - value: !data season.wick-checks
    label: Wick checks on time
  - value: !data season.shutters
    label: Shutters replaced
```
