---
type: report
style: gulf
title: Access Requests
date: 2026-11-17
status: draft
confidentiality: Internal
---

# How an access request is decided

Each request passes every question below before access is granted.

::::grid{columns="3"}
:::card{span="2"}
```decision-tree
flow: |
  flowchart TD
    start(Access request) --> q1(Is the requester known?)
    q1 -->|no| r1[Stop and log reason 1]
    q1 -->|yes| q2(Is the manager approval in?)
    q2 -->|no| r2[Stop and log reason 2]
    q2 -->|yes| q3(Is the role in the catalogue?)
    q3 -->|no| r3[Stop and log reason 3]
    q3 -->|yes| q4(Does it need admin rights?)
    q4 -->|no| r4[Stop and log reason 4]
    q4 -->|yes| q5(Is MFA set up?)
    q5 -->|no| r5[Stop and log reason 5]
    q5 -->|yes| q6(Is the device managed?)
    q6 -->|no| r6[Stop and log reason 6]
    q6 -->|yes| q7(Is the training done?)
    q7 -->|no| r7[Stop and log reason 7]
    q7 -->|yes| q8(Is the data owner told?)
    q8 -->|no| r8[Stop and log reason 8]
    q8 -->|yes| q9(Is the access time-bound?)
    q9 -->|no| r9[Stop and log reason 9]
    q9 -->|yes| q10(Is the review date set?)
    q10 -->|no| r10[Stop and log reason 10]
    q10 -->|yes| grant[Grant the access]
```
:::

:::card
The access team answers each question in order.
:::
::::
