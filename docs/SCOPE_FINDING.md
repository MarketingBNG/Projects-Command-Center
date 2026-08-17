# Scope finding — the board is not showing the firm

**Date:** 2026-08-15
**Status:** measured. Needs one decision from Akshay before any further building.

---

## What was measured, and how much of it

Stated with the denominator, per rule 3:

| Probe | Scope | Result |
|---|---|---|
| v3 paging honest? | 5 pages × 200 | **1,000 distinct ids, zero overlap — paging is real** |
| v1 portal-level `/tasks/` | — | **Does not exist (HTTP 400).** My earlier ≥24,000 came from v3 unfiltered |
| Portal task sweep | **14,000 of ~24,000 tasks (58%)**, page order unknown | 774 open · 1,807 distinct projects |
| Roster vs portal | complete, not a sample | **17 dashboard roster vs 94 portal users** |

The first three are samples and should be read as such. **The last one is complete**
and is the finding that matters.

---

## Finding 1 — the busiest people are not on the board

Of the eight people carrying the most open tasks, **eight out of eight exist in the
Zoho portal and none are on the dashboard roster**:

| Person | Open tasks (in sample) | In portal | On dashboard |
|---|---|---|---|
| Sanchit Mehrotra | 335 | yes | **no** |
| Mohit Kachhawa | 215 | yes | **no** |
| Manish Rajwani | 154 | yes | **no** |
| Yash Arora | 143 | yes | **no** |
| Manisha Sachani | 140 | yes | **no** |
| Moseen Ali | 67 | yes | **no** |
| Devesh Bhargava | 56 | yes | **no** |
| Nidhi Kalani | 50 | yes | **no** |

**78 of 94 portal users are not on the dashboard roster.**

In the 14,000 tasks scanned, only **14 open tasks** were owned by a roster member.

---

## Finding 2 — project scope is narrow, but it is the smaller problem

The board sweeps **99 projects**. The scan found **1,807 distinct projects**, of which
**227 have at least one open task**. So the seeded list — frozen at the original
import — covers a fraction of live project activity.

But widening the projects alone changes almost nothing, because the roster filter
would still exclude the people who own the work. **Project scope is downstream of the
roster decision.**

---

## What this explains

The recurring complaint — *"No tasks today"* under every name — was never a rendering
bug, a cache bug, or a due-date problem. Those were all real and are fixed. Underneath
them, the board is scoped to 17 people who hold very little of the open task load,
inside 99 projects out of 1,807 seen.

It also reframes **Gone Quiet**: it surfaces stalled work *inside the 99 projects*.
Genuinely neglected client work is disproportionately likely to sit in the projects
the board never looks at — so the view designed to find neglected work is currently
least able to find it.

---

## The decision (only Akshay can make it)

The roster was set deliberately: on 15 Aug the instruction was *"realign and take the
relevant team members tasks and projects only"*, giving the CFO 3 / Digital Marketing
/ Automation structure. **That is a coherent design — it just answers a narrower
question than the one now being asked of it.**

Two honest options:

**A. Leadership board (what exists).** Covers the 17-person structure. Correct as
built, but it can never answer *"what is my firm working on"* — because most of the
firm is not on it, by design. Fix project scope only.

**B. Practice board.** Covers everyone in the portal who holds open work, grouped by
team. Answers the firm-wide question. Requires deciding where ~78 more people sit in
the team structure, and the visibility rules then matter far more — a member must
still see only their own work.

There is a middle path: keep the 17-person roster as the **permission model** (who
logs in, who sees whom) while widening the **task scope** so partners and controllers
see all firm work, with team leaders still scoped to their own people.

---

## Do not do this

**Do not widen the browser's project sweep to fix it.** 227+ projects at one call each,
per load, against a 100-request/2-minute endpoint limit, would throttle the dashboard
continuously. Any widening must be a cron-side sweep serving the browser from cache —
and the v3 portal-level task endpoint makes that cheap: ~50 paged calls returns every
task with its project, status and owners attached, replacing the per-project scan
entirely. That is B7, arriving as a correctness fix rather than an optimisation.

---

## Sequence once the decision is made

1. Decide A, B, or the middle path.
2. Move the sweep to v3 portal-level tasks on cron; cache in `ZOHO_KV`.
3. Derive the project set from the data instead of `SEED_PROJECT_IDS`; refresh nightly.
4. Only then observe for three days — on a board that shows the intended scope.
