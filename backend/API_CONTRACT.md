# Backend API Contract & Frontend Handoff (AI60-03)

## Quick Start (Local Dev)

```powershell
cd backend
npm ci
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r worker/requirements.txt
npm run dev
```

- Default URL: `http://localhost:3000`
- Configure Vite proxy so `/api` forwards to `http://localhost:3000` (same-origin cookies work automatically in dev).
- Verify startup: `GET http://localhost:5173/api/health` → `{ "ok": true, "adapter": "firebase", "firebaseReady": true }`
- For offline testing without Firebase: set `DB_ADAPTER=memory` in `.env` or environment.

## Conventions

- All routes are prefixed with `/api`.
- **Auth:** HTTP-only cookies (`ai_sched_access`, `ai_sched_refresh`). Always send `credentials: 'include'` if calling cross-origin. Never put tokens in URLs.
- **IDs:** Always strings (`"NG01"`, `"NT01"`, `"NR01"`, `"1"`, `"30000-1101"`). Never coerce IDs to numbers/decimals.
- **Errors:** Consistent JSON envelope (every response also includes an `X-Request-Id` header for log tracing):
  ```json
  {
    "error": {
      "code": "VERSION_CONFLICT",
      "message": "Thai/human-readable diagnostic message",
      "requestId": "req_a1b2c3d4e5f6",
      "details": {}
    }
  }
  ```
- **Origin Header:** Direct mutation calls (`POST`, `PUT`, `PATCH`, `DELETE`) with an `Origin` header must match `APP_ORIGIN` (comma-separated list supported).

---

## 1. Startup & Auth

| Method & Path | Request Body | Response |
|---|---|---|
| `GET /api/health` | — | `{ ok: true, adapter, firebaseReady, timestamp }` |
| `GET /api/auth/config` | — | `{ passwordAuthEnabled, googleLoginEnabled, googleClientId, emailResetEnabled }` |
| `POST /api/auth/register` | `{ name, email, password }` | `201 { user }` + sets HTTP-only cookies |
| `POST /api/auth/login` | `{ email, password }` | `200 { user }` + sets HTTP-only cookies |
| `POST /api/auth/google` | `{ credential }` (Google ID token) | `200 { user }` + sets HTTP-only cookies |
| `POST /api/auth/refresh` | — (uses refresh cookie) | `200 { user }` + renews access cookie |
| `POST /api/auth/logout` | — | `200 { ok: true }` + clears cookies |
| `GET /api/auth/me` | — (requires auth cookie) | `200 { user }` or `401 UNAUTHORIZED` |
| `POST /api/auth/forgot-password` | `{ email }` | `200 { ok: true, message }` (Brevo email) |
| `POST /api/auth/reset-password` | `{ email, code, newPassword }` | `200 { ok: true, message }` |

---

## 2. Rules Catalog (AI60-03)

`GET /api/rules` returns `{ briefCode: "AI60-03", mandatory: [...H1-H8], optional: [...A-E], rules: [...] }`.

| Code | Rule ID | Meaning |
|---|---|---|
| `A` | `room.type_match` | `practice = 0` → `Theory`; `practice > 0` → `Lab` (except `HR01`, `ACT01`) |
| `B` | `teacher.leader_meeting` | `role = Leader` cannot teach `Tue` period `8` |
| `C` | `class.homeroom` | `HR01` (1 period/group) must be taught by group's `advisor` |
| `D` | `time.activity_lock` | `ACT01` (2 periods/group) locked to `Wed` periods `8–9`, same teacher & room |
| `E` | `block.consecutive_practice` | `practice > 0` (except `ACT01`) scheduled as 1 contiguous block on same day, no lunch crossing, same teacher & room |

*(Mandatory H1–H8 are always enforced, including H5: no merged/shared groups and H7: `room.capacity >= group.student_count`.)*

---

## 3. Datasets (Import, Preview, Cleansing, Validation, CRUD)

Required 7 table types (`type`): `teacher`, `room`, `student_group`, `teach`, `timeslot`, `register`, `subject`.

| Method & Path | Request | Response |
|---|---|---|
| `GET /api/datasets/templates` | Optional `?type=room&format=csv` | All 7 CSV templates (headers + sample rows + CSV text) |
| `POST /api/datasets/import` | `{ mode?: "preview" \| "commit", name?, files: [{ type, sourceName?, headers?, rows? \| csvText? }] }` | `mode="preview"`: `200` preview without saving. Default commit: `201 { datasetId, version, valid, counts, blockingCount, warningCount, issues, suggestions, homeroomOptions, summary }` |
| `GET /api/datasets` | — | `{ datasets: [...] }` (owner's active datasets) |
| `GET /api/datasets/:id` | — | Full dataset detail (`tables`, `issues`, `suggestions`, `cleaningLog`, `decisions`, `homeroomOptions`, `summary`) |
| `PUT /api/datasets/:id/tables/:type` | `{ datasetVersion?, columns, rows }` | Updates table, increments `version`, re-validates (`409 VERSION_CONFLICT` if stale) |
| `POST /api/datasets/:id/validate` | — | Re-runs validation and returns latest `version`, `issues`, `suggestions` |
| `POST /api/datasets/:id/suggestions/apply` | `{ datasetVersion, suggestionIds: [...] }` | Applies selected fixes, appends `cleaningLog`, increments `version`, returns updated `issues` & `outstandingCount` |
| `PUT /api/datasets/:id/decisions` | `{ datasetVersion, advisorMap: { "NG01": "NT01" }, shared?: {} }` | Saves advisor overrides (`shared` rejected per AI60-03 H5) |
| `POST /api/datasets/:id/save` | `{ name }` | Marks dataset `saved: true` |
| `DELETE /api/datasets/:id` | — | Soft-deletes from list while retaining snapshots for saved schedules |
| `GET /api/datasets/:id/cleaned/:type` | Optional `?format=csv` | Cleaned table JSON or UTF-8 BOM CSV |
| `GET /api/datasets/:id/cleaning-log` | Optional `?format=csv` | Cleansing log JSON or CSV matching `CLEANSING_LOG_TEMPLATE.csv` |

---

## 4. Async Solve Jobs (OR-Tools CP-SAT)

| Method & Path | Request | Response |
|---|---|---|
| `POST /api/solve-jobs` | Header: `Idempotency-Key: <uuid>`<br>Body: `{ datasetId, datasetVersion, rules: { "room.type_match": true, ... } \| ["A","D"], seed?: 1 }` | `202 { jobId, requestId, status: "queued", queuePosition, queueLength, maxConcurrentSolves, datasetId, datasetVersion, rules, enabledRuleIds, enabledCodes, seed }` |
| `GET /api/solve-jobs/queue/status` | — | `{ runningCount, queuedCount, maxConcurrentSolves }` |
| `GET /api/solve-jobs/:id` | Poll every ~1.5s | `{ jobId, requestId, status: "queued" \| "running" \| "succeeded" \| "failed" \| "cancelled", queuePosition, queueLength, solverStatus, scheduleId, elapsedMs, validationValid, totalViolations, diagnosis, error }` |
| `POST /api/solve-jobs/:id/cancel` | — | Cancels queued or running job and advances the queue |

- **Sequential queue:** Solve jobs run one at a time (`MAX_CONCURRENT_SOLVES=1`) so simultaneous requests queue cleanly instead of overloading server memory. Interrupted jobs after a server restart auto-recover to `failed` (`SERVER_RESTARTED`).

- On `status === "succeeded"`, open `GET /api/schedules/:scheduleId`.
- On `INFEASIBLE` / `UNKNOWN`, read `solverStatus`, `error` (`{ code, message, where, howToFix }`), and `diagnosis[]` (`[{ code, problem, message, where, howToFix }]` — pinpointing exact bottlenecks, conflicting rule A–E, unschedulable `(groupId, subjectId)` blocks, and concrete fix instructions).

---

## 5. Schedules, Validation, Manual Editing & Export

| Method & Path | Request | Response |
|---|---|---|
| `GET /api/schedules` | — | `{ schedules: [...] }` (owner's schedules) |
| `GET /api/schedules/:id` | — | Full schedule: `events`, enriched `rows`, `notices` (Thai explanations of period-10 fit / late slots), `softMetrics`, `validation`, `analytics` (teacher workloads, room utilization, group daily loads), `lookups` (`teachers`, `rooms`, `groups`, `subjects`, `timeslots`) |
| `POST /api/schedules/:id/validate` | Optional `{ rules }` | Independent validator result: `{ valid, totalViolations, expectedPeriods, actualPeriods, rules: [{ id, code, nameTh, enabled, passed, violations, examples }] }` |
| `POST /api/schedules/:id/save` | `{ name }` | Marks schedule `saved: true` |
| `DELETE /api/schedules/:id` | — | Deletes schedule |
| `GET /api/schedules/:id/export?format=csv` | — | Exact AI60-03 5-column `output.csv`: `group_id,timeslot_id,subject_id,teacher_id,room_id` |
| `GET /api/schedules/:id/export?format=report` | — | Full JSON report with metadata, independent validation, and KPI analytics |
| `GET /api/schedules/:id/export?format=html` | Optional `&view=all\|group\|teacher\|room` | Printable self-contained Thai HTML timetable (Group/Teacher/Room grids + validation badge + KPIs, Print → Save as PDF) |
| `POST /api/schedules/:id/available-slots` | `{ blockId, length?, teacherId?, roomId? }` | `{ destinations: [{ day, periods, timeslot_ids, start, end, isCurrent, preferredRoomId, availableRooms, valid }] }` (every offered green destination is verified against `validator.js`) |
| `POST /api/schedules/:id/edit` | `{ action: "move" \| "swap" \| "split" \| "merge" \| "delete", dryRun?, requireValid?, ... }` | `{ applied, dryRun, valid, canUndo, undoDepth, events, rows, validation, analytics, notices }` (`422 SCHEDULE_EDIT_INVALID` if `requireValid: true` and invalid) |
| `POST /api/schedules/:id/undo` | — | Reverts the most recent applied manual edit (up to 10 steps) and re-validates |

### Edit Payload Examples
- **Move:** `{ action: "move", blockId, timeslotIds: ["1","2"], roomId: "NR01", dryRun: false, requireValid: true }`
- **Swap:** `{ action: "swap", blockIdA, blockIdB, roomIdA?, roomIdB?, requireValid: true }`
- **Split:** `{ action: "split", blockId, splitAt: 1, requireValid: true }`
- **Merge:** `{ action: "merge", blockIdA, blockIdB, roomId?, requireValid: true }` (or `blockIds: [...]`; supports P4 → P6 lunch bridge for non-E subjects)
- **Delete:** `{ action: "delete", blockId, dryRun: true, requireValid: false }`

---

## 6. Offline Benchmark (Slides / AI Rubric Evidence)

```powershell
cd backend
npm run benchmark -- <path-to-DATA-folder>
```
Compares OR-Tools CP-SAT vs Greedy Heuristic across Baseline, all 10 `A–E` pairs, and `All (A+B+C+D+E)` with independent validation counts and timing.

---

## 9. Guide Sample Files (`ไฟล์ที่ต้องเตรียม` Modal)

### `GET /api/datasets/templates` (Public)
Returns all 7 table schemas enriched with bilingual guide metadata for the frontend modal:
- `templates[type]`: `{ type, fileName, titleTh, titleEn, descriptionTh, descriptionEn, columns, columnGuides[], sampleRows, rowCount, csv, downloadUrl, sampleDownloadUrl }`
- Single CSV download: `GET /api/datasets/templates?type=teacher&format=csv`

### `GET /api/datasets/samples` (Public)
Returns a **complete, immediately importable & solvable 7-file sample dataset** (passes `H1–H8` + all `A–E` rules with 0 violations):
- JSON pack: `{ name, descriptionTh, descriptionEn, tableTypes, files: [...], templates: { ... } }`
- Single file JSON: `GET /api/datasets/samples?type=student_group`
- Single file UTF-8 BOM CSV download: `GET /api/datasets/samples?type=student_group&format=csv`

---

## 10. Advisor Student-Group Filter & Advisor Exports

### Dataset Advisor Lookups & Filter
- `GET /api/datasets/:id` now includes `advisors` (`[{ teacher_id, advisor_id, teacher_name, advisor_name, role, group_ids, groups }]`) and `groupsWithAdvisor`.
- `GET /api/datasets/:id/groups?advisorId=<id|name>` (alias `?advisor=`) filters student groups by advisor and returns `{ datasetId, version, activeFilter, advisors, groups }`.

### Schedule Advisor Filter & Enriched Rows
- `GET /api/schedules/:id` now enriches:
  - every row in `rows[]` with `advisor_id` and `advisor_name`,
  - `lookups.groups[]` with `advisor_id`, `advisor_name`, `advisor_role`,
  - `lookups.advisors[]` with all advisors and their advised `group_ids` / `groups`.
- Optional query filters: `GET /api/schedules/:id?advisorId=NT01` (alias `?advisor=`) and/or `?groupId=NG01` return filtered `rows` & `events` plus `activeFilter: { advisorId, advisorName, groupId, matchedGroupIds }`.

### Advisor-Aware Exports (`GET /api/schedules/:id/export`)
- `?format=html` shows **`ครูที่ปรึกษา <id> — <name>`** on every student group card, lists advised groups on teacher cards, supports `?view=advisor` (grouped by advisor), and supports `?advisorId=<id>` filtering with an active filter banner.
- `?format=report` includes `advisors[]` (with `group_ids`, `groups`, `totalPeriods`), `groups[]` (with `advisor_name`), `customConstraints`, and `activeFilter`.
- `?format=csv` keeps the strict 5-column AI60-03 header (`group_id,timeslot_id,subject_id,teacher_id,room_id`) by default; optionally accepts `?advisorId=<id>` (filter rows) and `?includeAdvisor=1` (adds `advisor_id,advisor_name` columns).

---

## 11. Custom Manual Constraints

### Supported Types (`GET /api/rules` → `customConstraintTypes`)
1. `teacher_unavailable`: `{ teacherId? , role? ('Leader'|'Teacher'), day ('Mon'..'Fri'), periods?: number[] }`
2. `room_unavailable`: `{ roomId, day, periods?: number[] }`
3. `group_unavailable`: `{ groupId, day, periods?: number[] }`
4. `pin_slot`: `{ subjectId, groupId?, day?, startPeriod?, periods?, teacherId?, roomId? }`
5. `max_periods_per_day`: `{ targetType ('group'|'teacher'), targetId, maxPeriods (0..12), day? }`

### Dataset Constraint CRUD
- `GET /api/datasets/:id/constraints` → `{ datasetId, version, customConstraints, supportedTypes }`
- `POST /api/datasets/:id/constraints` → add constraint (`{ type, label?, enabled?, params, datasetVersion? }`)
- `PUT /api/datasets/:id/constraints/:constraintId` → update or toggle (`{ enabled?, label?, params?, datasetVersion? }`)
- `DELETE /api/datasets/:id/constraints/:constraintId` → delete constraint

### Solving, Validation & Manual Editing
- `POST /api/solve-jobs` automatically uses the dataset's enabled `customConstraints` (or overrides with inline `req.body.customConstraints`).
- CP-SAT (`worker/solve.py`), the independent JS validator (`CUSTOM` rule entry), and drag-and-drop manual editing (`available-slots` + `edit`) all enforce active custom constraints consistently.

---

## 12. Custom Seed (`POST /api/solve-jobs`)

- **Metadata (`GET /api/rules`):** Returns `seedOptions: { defaultSeed: 1, minSeed: 0, maxSeed: 2147483647, supportsRandom: true }`.
- **Fixed custom seed:** Pass `{ datasetId, rules, seed: 42 }` (accepts integer or numeric string `"42"`, range `0..2147483647`). Empty/omitted `seed` defaults safely to `1`.
- **Random seed:** Pass `{ datasetId, rules, seed: "random" }` or `{ seedMode: "random" }`. Backend rolls a 32-bit seed (`1..2147483647`) and returns `{ seed, seedMode: "random" }` on both the solve job and saved schedule so the user can reproduce it later.
- **Validation:** Invalid or out-of-range values (`-1`, `1.5`, `"abc"`, `> 2147483647`) return HTTP `400` with `code: "INVALID_SEED"`.
- **Reproducibility:** Same dataset + same rules + same `seed` produces the exact same schedule; different seeds produce alternative valid `OPTIMAL` layouts. The used `seed` is shown in `GET /api/schedules/:id`, `format=report`, and `format=html`.
