# `events`

← [Schemas](README.md) · read by: [analytics](analytics.md)

An append-only log of what the bot did. Every part writes its events here; the analytics part turns them into dashboard numbers. A failed write never breaks the main flow (`services/common/src/events.js` swallows errors).

**Document ID:** automatic.

## Common fields

| Field | Type | Required | Description |
|---|---|---|---|
| `type` | string | yes | the event type, `snake_case`, see below |
| `source` | string | yes | the writing part: `pr-review`, `reminders`, `mentor-panel`, `feedback`, `calendar` |
| `at` | timestamp | yes | when it happened (the part's `ctx.now`) |
| …data | — | — | type-specific fields at the top level |

Write with `logEvent(fs, source, type, data, now)`.

## Types

| `type` | `source` | Data | Used by analytics for |
|---|---|---|---|
| `pr_published` | pr-review | `cardId`, `pr` (URL), `author` (GitHub login), `roleIds` | PRs per day, review wait start, author activity |
| `pr_unlinked` | pr-review | `taskUrl`, `taskTitle` | PRs per day (`prUnlinked`) |
| `pr_state_changed` | pr-review | `cardId`, `from`, `to` (`WAITING`, `APPROVED`, `CHANGES_REQUESTED`, `MERGED`, `CLOSED`, `MISSING`) | review wait end, merged / closed per day |
| `pr_resent` | pr-review | `cardId`, `by` (Discord ID) | PRs per day (`prResent`) |
| `reminder_sent` | reminders | `occurrenceId`, `meetingId`, `minutes` | — (the reminder count comes from `meeting_occurrences`) |
| `absence_marked` | reminders | `occurrenceId`, `meetingId`, `userId` | — (absences come from `absences`) |
| `meeting_started` | reminders | `occurrenceId`, `meetingId`, `absent` | — (meetings come from `meeting_occurrences`) |
| `feedback_received` | feedback | `feedbackId`, `sprint`, `role`, `average`, `negative`, `anonymous` | — (responses come from `feedback`) |
| `feedback_rejected` | feedback | `errors` (why the response was not saved) | — |
| `feedback_card_failed` | feedback | `feedbackId`, `error` (no Mentor feedback channel or a Discord error) | — |
| `feedback_form_sent` | feedback | `sprint`, `by` (`schedule` or `panel`) | — |
| `calendar_link_opened` | calendar | `calendarId` (role ID or `all`), `by` | — |
| `calendar_link_reset` | calendar | `calendarId`, `by` (New link: the old link stops working) | — |

New parts add their types to this table before writing them. Analytics ignores unknown types, so adding a type never breaks the dashboard.

```json
{ "type": "pr_state_changed", "source": "pr-review", "at": "2026-11-23T11:00:00Z",
  "cardId": "mentorflow-lpnu__mentorflow__issue-17", "from": "WAITING", "to": "APPROVED" }
```

**Queries:** `at >= <date>` (analytics, a single-field index that Firestore creates automatically).

**Retention:** kept. At the team's volume (tens of events a week) the free tier is not a concern; the analytics part reads only the last 12 weeks plus 2 weeks of buffer.
