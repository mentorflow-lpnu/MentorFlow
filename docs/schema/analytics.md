# `analytics_*`

← [Schemas](README.md) · code: `services/analytics/` · dashboard: [guides/grafana.md](../guides/grafana.md)

Pre-aggregated numbers for the Grafana dashboards. The `mfAnalyticsRefresh` workflow recomputes them every hour from `events`, `meeting_occurrences`, `absences` and `pr_cards`, and the [feedback collections](#feedback) from `feedback`. Nobody else writes these collections; they can be deleted at any time and are rebuilt on the next run.

**Why pre-aggregate:** Grafana reads Firestore through the FireQL plugin, which has no `GROUP BY`, `COUNT` or time macros. n8n computes the numbers, Grafana only plots them.

**Rules for every collection** (the plugin builds typed columns and fails otherwise):
- every document of a collection has the same fields;
- numbers are integers (minutes, percent 0–100, counts), never `null`; the feedback averages are always stored as doubles, even when whole (4.0), because the plugin fails on a column that mixes the two;
- days and weeks are counted in `settings.meetings.timezone` (Europe/Kyiv).

**Writes:** a document is rewritten only when its content changed, and documents that are no longer produced (older than the window, a PR that left the queue) are deleted.

## Definitions

| Metric | How it is counted |
|---|---|
| review wait | from `pr_published` to the first `pr_state_changed` into `APPROVED`, `CHANGES_REQUESTED` or `MERGED`. A Resend keeps the original start; a re-publish starts a new wait. After a re-publish GitHub still reports the old `CHANGES_REQUESTED` until a new review, so that first change is skipped |
| expected (meeting) | the meeting's people + server members having one of its roles (`@everyone` = all members), from the Discord member list at refresh time; bots excluded. Without the Server Members Intent: the people the bot saw (pressed OK or left a status) |
| absent | "I can't attend today" statuses (`absences`) |
| present | expected − absent |
| attendance | present ÷ expected, percent |
| activity score | 3 × PRs published + 2 × PRs merged + meetings attended |

The bot keeps no member database, so a GitHub author and a Discord member are different rows in `analytics_people`.

## `analytics_summary/current`

One document for the KPI row.

| Field | Type | Description |
|---|---|---|
| `updatedAt` | timestamp | last refresh |
| `waitingNow` | integer | active PR cards in `WAITING` |
| `waitingOverdue` | integer | of them, published at least `settings.pr.resendAfterHours` ago |
| `prPublished7d`, `prMerged7d` | integer | the last 7 days including today |
| `reviewsCount7d`, `reviewWaitAvgMin7d` | integer | reviews and average review wait, minutes |
| `meetingsHeld7d`, `attendancePct7d` | integer | held meetings and attendance, percent |
| `activePeople7d` | integer | PR authors + members present at a meeting |

## `analytics_daily/<YYYY-MM-DD>`

The last 35 days including today, one document per day, also for days without activity.

| Field | Type | Description |
|---|---|---|
| `date` | string | `YYYY-MM-DD` |
| `day` | timestamp | midnight of that day in the team time zone; the time axis |
| `prPublished`, `prResent`, `prUnlinked` | integer | PR review events of the day |
| `prApproved`, `prChangesRequested`, `prMerged`, `prClosed` | integer | state changes into that state |
| `reviewsCount` | integer | first reviews finished that day |
| `reviewWaitAvgMin`, `reviewWaitMaxMin` | integer | their wait, minutes; `0` when `reviewsCount` is 0 |
| `meetingsHeld` | integer | meetings that started that day |
| `expected`, `present`, `absent`, `attendancePct` | integer | summed over those meetings |

```json
{ "date": "2026-11-23", "day": "2026-11-22T22:00:00Z", "prPublished": 1, "prResent": 0, "prUnlinked": 0,
  "prApproved": 1, "prChangesRequested": 0, "prMerged": 1, "prClosed": 0, "reviewsCount": 1,
  "reviewWaitAvgMin": 180, "reviewWaitMaxMin": 180, "meetingsHeld": 1, "expected": 2, "present": 1, "absent": 1, "attendancePct": 50 }
```

## `analytics_weekly/<Monday YYYY-MM-DD>`

The last 12 weeks including the current one. The same fields as `analytics_daily`, with `week` (string, Monday) and `weekStart` (timestamp) instead of `date` and `day`, plus `activePeople` (integer).

## `analytics_meetings/<occurrenceId>`

Every meeting that started in the last 35 days.

| Field | Type | Description |
|---|---|---|
| `meetingId`, `title`, `date` | string | from `meeting_occurrences` |
| `startsAt` | timestamp | the actual start |
| `expected`, `present`, `absent`, `attendancePct` | integer | see definitions |
| `remindersSent` | integer | posted reminder cards |

## `analytics_people/<kind>_<key>`

The current week (Monday to now). `kind` is `github` (key = login) or `discord` (key = user ID).

| Field | Type | Description |
|---|---|---|
| `week` | string | Monday of the current week |
| `kind`, `key`, `person` | string | `person` is the login or the server nickname |
| `prsPublished`, `prsMerged`, `prsApproved`, `changesRequested` | integer | PR work (GitHub rows) |
| `meetingsPresent`, `meetingsAbsent` | integer | meetings (Discord rows) |
| `activityScore` | integer | see definitions |

## `analytics_queue/<cardId>`

PR cards waiting for a review right now.

| Field | Type | Description |
|---|---|---|
| `title`, `url`, `author`, `task` | string | from `pr_cards` |
| `publishedAt` | timestamp | last publish |
| `waitingHours` | integer | hours since `publishedAt` |
| `resendCount` | integer | |
| `overdue` | boolean | Resend is available |

## Feedback

For the **MentorFlow · Feedback** dashboard. Built from every document in [`feedback`](feedback.md) that has all seven ratings (code: `services/analytics/src/feedback-aggregate.js`). Averages are 1–5 with two decimals; NPS is % of 9–10 minus % of 0–6 among the people who answered it (−100…100).

| Collection | One document per | Fields |
|---|---|---|
| `analytics_feedback_summary/current` | — | `responses`, `anonymousPct`, `average`, `nps`, `npsAnswers`, `negative`, `difficultyEasy`, `difficultyOk`, `difficultyHard`, `lastResponseAt`, `updatedAt` |
| `analytics_feedback_criteria/<key>` | criterion (`processes` … `overall`) | `position` (form order), `criterion` (label), `average`, `n1`…`n5` (how many gave 1…5) |
| `analytics_feedback_sprints/<sprint>` | sprint (its end date) | `sprint`, `day` (timestamp of the end date, for the trend), `responses`, `average`, `nps`, `negative`, the seven criterion averages |
| `analytics_feedback_roles/<role>` | role | `role`, `responses`, `average`, the seven criterion averages |
| `analytics_feedback_negative/<feedbackId>` | negative response, newest 50 | `submittedAt`, `sprint`, `role`, `name` ("anonymous" when empty), `average`, `reasons`, `improveProject`, `improveProcesses`, `comment` |
| `analytics_feedback_answers/<feedbackId>` | response with any open answer, newest 50 | `submittedAt`, `sprint`, `role`, `name`, `liked`, `improveProject`, `improveProcesses`, `ideas`, `comment` |
| `analytics_feedback_contacts/<feedbackId>` | response that agreed to be contacted, newest 50 | `submittedAt`, `name`, `role`, `consent`, `contact` |

**Written by:** analytics (`mfAnalyticsRefresh`). **Read by:** Grafana.

**Queries:** whole collections, ordered by one field — no composite indexes.
