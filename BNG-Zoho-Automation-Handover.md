# BNG Zoho Projects — automation handover

**Portal:** `bngadvisorsprivateltd` · id `60037687374` · Zoho One Enterprise
**Date:** 15 August 2026
**For:** IT / automation
**Status:** analysis complete, one board built, five views outstanding

> Everything below was derived from read-only calls to the Zoho Projects v3 API, except one
> board that was deliberately created (§4). No existing record was modified.

---

## 1. Read this first — five API traps

These cost a day to find. They will silently corrupt any dashboard built without them.

**1. Ten task statuses are open-type, not three.** Filtering on `Open` alone undercounts by 105
tasks. The complete open set:

```
283967000000000185  Open
283967000000013001  In Progress
283967000000521172  Client Review
283967000000013007  On Hold
283967000000013003  In Review
283967000000684509  Working Draft
283967000000684510  Working Review
283967000000013009  Delayed
283967000000684511  Sent to Client
283967000000684514  Info Received
```

Closed-type, exclude: `…000188` Closed · `…584849` Completed · `…013011` Cancelled ·
`…684512` Not To Be Done.

To re-derive this list yourself, run an `is_not` filter against the IDs you know — it returns
the remainder and terminates cleanly with `has_next_page: false`.

**2. Tasks with a null `end_date` pass a `less_than_or_equal` date filter.** They sort first on
`ASC(end_date)` and last on `DESC`. Drop them in post-processing or every overdue count inflates.

**3. Filter macros are not status filters.** `overdue` filters the *date field only*, so it
legitimately returns Completed tasks. `all_open` against `status` returns HTTP 400. Neither is a
bug — but neither replaces explicit status-ID filtering.

**4. `has_next_page` stays `true` past the end of the dated rows.** Page until the de-duplicated
row count stops growing, not until the flag flips.

**5. `project.modified_time` does NOT move when tasks change.** One retainer shows a timestamp
4 seconds after creation with 13 tasks closed since, and sibling projects share bulk stamps to
the second. **Never use it as a staleness or last-activity signal.**

### The working query

```
GET /api/v3/portal/60037687374/tasks
  ?per_page=200                       # 200 is the cap
  &sort_by=DESC(end_date)
  &filter={"criteria":[
      {"field_name":"status","criteria_condition":"is","value":[<the 10 open IDs>]},
      {"field_name":"end_date","criteria_condition":"less_than_or_equal","value":["YYYY-MM-DD"]}
    ],"pattern":"1 AND 2"}
```

`pattern` is mandatory when `criteria` > 1 and must use UPPERCASE `AND`/`OR`.

`get_tasks_by_portal` queries the whole portal **without enumerating the 4,672 projects** — this
is what avoids the enumeration hang that killed earlier attempts.

---

## 2. Portal shape (verified 15 Aug 2026)

| | |
| --- | --- |
| Total tasks, all statuses | 30,000–40,000 |
| Active projects | **4,672** (list ends page 24 of 200/page) |
| Open tasks past due or due today | **2,343** across 355 projects |
| Overdue 90+ days | 701 · 180+ days: 146 · oldest: 478 days |
| Open tasks with **no due date at all** | thousands (floor of 883 counted) |
| Archived / template contamination | **zero** — all 355 matched the active list |

Retainer tasks are pre-created out to **March 2027**, so a raw "open tasks" count is a
five-figure number dominated by future work. Only the past-due slice is actionable.

---

## 3. Two things that will break a naive dashboard

**3.1 Never chart tasks by owner.** 2,060 of the 2,343 overdue tasks name three or more owners.
Sanchit is named on 1,975 of them and is sole owner of **zero**. Per-person counts multiply one
task across every name on it — the top seven names sum to 6,575 against a real backlog of 2,343.

The Zoho Analytics connector ships default reports called *"delayed tasks by owner"* and
*"top/bottom 5 project members."* **Delete or hide them.** They will be wrong and they will look
authoritative.

If a per-person view is ever needed, aggregate on **distinct count of Task ID**, never row count.

**3.2 Do not build an "unassigned tasks" chart.** Zero overdue tasks in Projects are unassigned.
That problem is in Zoho **Connect**, a different product with separate data.

---

## 4. What already exists in the portal

**Project `BN-8031` — "Daily Task Tracker - Overdue Triage"** · 16 open tasks.

Created deliberately on 15 Aug 2026. One card per client project that is genuinely running but
badly behind. Each carries overdue count, oldest task age, open/closed split and the decision to
be made. All 16 are currently assigned to Akshay Nahar (Zoho refuses to create a task without an
owner) and dated 22 Aug 2026 as a default.

Nothing else in the portal was created, updated or deleted.

---

## 5. Outstanding build — five saved views

**Constraint: Zoho Projects has no create-view API.** This is UI work, ~10 minutes total.
Model them on existing view `283967000005381004` (Kanban, grouped by Status).

Base filter for all five: the 10 open status IDs · `Due Date is not empty` ·
`Due Date on or before today`.

| # | View | Extra filter | Group by |
| --- | --- | --- | --- |
| 1 | CC — All Overdue | none | Status |
| 2 | CC — Statutory Risk | name contains `GSTR`, `GST 3B`, `TDS`, `PF`, `ESIC`, `AOC`, `MGT`, `1099`, `5472`, `ITR` | Due Date |
| 3 | CC — Oct 2025 Cluster | due between 2025-10-01 and 2025-11-30 | Project |
| 4 | CC — No Due Date | `Due Date is empty` (drop the two date lines) | Project |
| 5 | CC — Team A / B / C | Owner is <team members> | Status |

If group-by-due-date is unavailable, create view 1 four times filtered to 0–7 / 8–30 / 31–90 /
90+ days instead.

---

## 6. Zoho Analytics — do this last

**Already licensed.** Zoho One includes Analytics at 5 million rows plus 100,000 per user
licence. The portal's ~35,000 tasks use under 1% of that. No new spend.

**Setup is done from inside Zoho Projects, not Analytics:**
Settings (ADMIN) → **Zoho Analytics** → **Configure** → select projects → select modules
(*Tasks & Milestones is mandatory*) → set interval (**3 hours**) → **Start Sync**.

Requires a Portal Owner or Admin. Creates ~18 tables and 50+ default reports — see §3.1 before
trusting any of them.

Alternative if you want data in immediately: upload `zoho_analytics_tasks.csv` (2,343 rows,
`days_overdue` and `age_bucket` precomputed), `zoho_analytics_task_owners.csv` (7,171 rows, long
format for correct owner analysis) and `zoho_analytics_projects.csv` (355 rows) via
Analytics → Import Data → Files.

**Sequence matters.** Analytics renders whatever the data says. Three data problems (§3.1, the
no-due-date population, and status discipline below) should be addressed before publishing
anything to team leads.

---

## 7. The root cause, for context

Two symptoms, one cause: **Projects is being used as a task repository, not a workflow.**

- Tasks carry 3–4 owners because supervisors are auto-added by convention. Nobody is
  individually accountable, so no per-person view can work.
- The statuses **"Sent to Client"** and **"Info Received"** hold **6 and 4 tasks respectively**
  across the entire portal. In a cross-border compliance practice those should be among the
  most-populated states at any moment.

The second one has a direct consequence: a task 200 days late because a client never sent a
trial balance is **indistinguishable in the data** from one the firm simply did not do.
Exposure and non-exposure look identical. No dashboard can fix that — the information was never
recorded.

Making "Sent to Client" mandatory when awaiting a client costs nothing and is the single change
that makes every future dashboard trustworthy.

---

## 8. Files

In `C:\code\exports\2026-08-15-projects-dashboard\`:

| File | What |
| --- | --- |
| `BNG_COMMAND_CENTER_ZOHO_VIEWS.md` | The five view definitions + three systemic findings |
| `ZOHO_ANALYTICS_BUILD_GUIDE.md` | Verified Analytics setup, chart specs, formula columns |
| `BNG_Overdue_Analytics_Import.xlsx` | Summary / Tasks / Task_Owners / Projects / Triage_16 |
| `zoho_analytics_*.csv` | Import-ready tables (2,343 / 7,171 / 355 rows) |
| `../AUDIT_INDEX_2026-08-15_projects-dashboard.md` | Full audit trail and method |

---

## 9. Note on contents

This document names client entities and identifies tasks that may represent unmet statutory
filing obligations (GST, TDS, PF/ESIC, AOC-4, MGT-7). Treat it as internal and confidential.
