---
type: report
style: gulf
title: Access Requests
date: 2026-11-17
status: draft
confidentiality: Internal
---

# How an access request is decided

This tree has too many questions for one page.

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
    q10 -->|yes| q11(Is the ticket linked?)
    q11 -->|no| r11[Stop and log reason 11]
    q11 -->|yes| q12(Is the audit note written?)
    q12 -->|no| r12[Stop and log reason 12]
    q12 -->|yes| q13(Is the risk owner told?)
    q13 -->|no| r13[Stop and log reason 13]
    q13 -->|yes| q14(Is the vendor told?)
    q14 -->|no| r14[Stop and log reason 14]
    q14 -->|yes| q15(Is the backup checked?)
    q15 -->|no| r15[Stop and log reason 15]
    q15 -->|yes| q16(Is the log kept?)
    q16 -->|no| r16[Stop and log reason 16]
    q16 -->|yes| q17(Is the key rotated?)
    q17 -->|no| r17[Stop and log reason 17]
    q17 -->|yes| q18(Is the policy signed?)
    q18 -->|no| r18[Stop and log reason 18]
    q18 -->|yes| q19(Is the export blocked?)
    q19 -->|no| r19[Stop and log reason 19]
    q19 -->|yes| q20(Is the alert set?)
    q20 -->|no| r20[Stop and log reason 20]
    q20 -->|yes| q21(Is the token revoked?)
    q21 -->|no| r21[Stop and log reason 21]
    q21 -->|yes| q22(Is the group cleaned?)
    q22 -->|no| r22[Stop and log reason 22]
    q22 -->|yes| q23(Is the licence freed?)
    q23 -->|no| r23[Stop and log reason 23]
    q23 -->|yes| q24(Is the report sent?)
    q24 -->|no| r24[Stop and log reason 24]
    q24 -->|yes| q25(Is the case closed?)
    q25 -->|no| r25[Stop and log reason 25]
    q25 -->|yes| grant[Grant the access]
```
