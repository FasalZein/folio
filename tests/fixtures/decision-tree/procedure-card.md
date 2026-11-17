---
type: report
style: gulf
title: Account Procedures
date: 2026-11-17
status: draft
confidentiality: Internal
---

# Accounts

Each account procedure sits in one card with its label, heading, opening text and tree.

:::card
Procedure 2 of 5

### Password and MFA reset

MFA is a second sign-in check, for example approval in an app. Start this procedure before every password reset or change to a sign-in method, and keep the evidence of each check.

```decision-tree
flow: |
  flowchart TD
    P0[Receive reset request] --> P1[Start Teams video call with camera]
    P1 --> P2(Identity agrees with trusted records?)
    P2 -->|No| PX[Refuse reset and report suspicion]
    P2 -->|Yes| P3(MFA re-registration?)
    P3 -->|No| P4[Reset password]
    P3 -->|Yes| P5[Contact line manager through second channel]
    P5 --> P6(Independent confirmation received?)
    P6 -->|No| PX
    P6 -->|Yes| P7[Reset authentication registration]
    P4 --> P8[Send acknowledgement and keep evidence]
    P7 --> P8
```
:::
