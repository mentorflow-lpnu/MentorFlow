# Data schemas (Firestore)

← [Overview](../overview.md) · [Tasks](../tasks/README.md)

The contracts between the parts of the project. Each collection is described by its owning part in `docs/schema/<collection>.md`; the other parts only read data by that schema. Only the owner changes a schema, and only after warning its readers.

| Collection | Owning part | Read by | File | Status |
|---|---|---|---|---|
| `pr_cards` | PR review | analytics | [pr_cards.md](pr_cards.md) | described |
| `absences` | reminders | analytics | [absences.md](absences.md) | described |
| `meeting_occurrences` | reminders | analytics | [meeting_occurrences.md](meeting_occurrences.md) | described |
| `meetings` | mentor panel | reminders, calendar | [meetings.md](meetings.md) | described |
| `meeting_exceptions` | mentor panel | reminders, calendar | [meeting_exceptions.md](meeting_exceptions.md) | described |
| `templates` | mentor panel | — | [templates.md](templates.md) | described |
| `announcements` | mentor panel | analytics | [announcements.md](announcements.md) | described |
| `settings` | mentor panel | all | [settings.md](settings.md) | described |
| `access` | mentor panel | — | [access.md](access.md) | described |
| `panel_drafts` | mentor panel | — (internal) | [panel_drafts.md](panel_drafts.md) | described |
| `calendars` | calendar | — (internal) | [calendars.md](calendars.md) | described |
| `feedback`, `feedback_mailings` | feedback | analytics, mentor panel (mailings) | [feedback.md](feedback.md) | described |
| `events` | analytics | all parts write | [events.md](events.md) | described |
| `analytics_*` | analytics | Grafana | [analytics.md](analytics.md) | described |

## What a collection description contains

- the purpose of the collection;
- the document ID and how it is built;
- fields: name, type, required, example;
- an example document in JSON;
- who writes and who reads;
- indexes, if queries need them.

## Events written by PR review, reminders, the mentor panel, feedback and calendar

The full description is in [events.md](events.md). Documents have the form `{ type, source, at, ...data }`, where `source` is `pr-review`, `reminders`, `mentor-panel`, `feedback` or `calendar`. Every `mentor-panel` event also has `by` — the Discord ID of who did it.

| `type` | Data |
|---|---|
| `pr_published` | `cardId`, `pr`, `author`, `roleIds` |
| `pr_unlinked` | `taskUrl`, `taskTitle` |
| `pr_state_changed` | `cardId`, `from`, `to` |
| `pr_resent` | `cardId`, `by` |
| `reminder_sent` | `occurrenceId`, `meetingId`, `minutes` |
| `absence_marked` | `occurrenceId`, `meetingId`, `userId` |
| `meeting_started` | `occurrenceId`, `meetingId`, `absent` |
| `meeting_created` | `meetingId`, `meetingType` |
| `meeting_updated` | `meetingId`, `meetingType` |
| `meeting_moved` | `meetingId`, `date`, `newDate`, `newTime` |
| `meeting_cancelled` | `meetingId`, `date` (one meeting) |
| `meeting_series_cancelled` | `meetingId` |
| `announcement_sent` | `announcementId`, `channelId`, `roleIds`, `userCount`, `everyone` |
| `settings_changed` | `section`, `fields` |
| `access_granted` | `userId` |
| `access_revoked` | `userId` |
| `feedback_received` | `feedbackId`, `sprint`, `role`, `average`, `negative`, `anonymous` |
| `feedback_rejected` | `errors` |
| `feedback_card_failed` | `feedbackId`, `error` |
| `feedback_form_sent` | `sprint`, `by` |
| `calendar_link_opened` | `calendarId`, `by` |
| `calendar_link_reset` | `calendarId`, `by` |
