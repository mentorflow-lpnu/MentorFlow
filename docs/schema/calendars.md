# `calendars`

← [Schemas](README.md) · [calendar export](../features/04-mentor-panel.md#calendar-export) · code: `services/calendar/`

One calendar subscription link. Created by the mentor panel's **🗓 Calendar export** the first time a role (or "All meetings") is picked; picking it again shows the same link.

**Document ID:** the Discord role ID, or `all` for every meeting.

| Field | Type | Description |
|---|---|---|
| `name` | string | `@student_developer` or `All meetings`; the calendar name in Google Calendar |
| `roleId` | string or `null` | the role; `null` for `all` |
| `guildId` | string or `null` | the server: role names for "Participants", and `@everyone` meetings belong to every role |
| `key` | string | the secret part of the link (24 random characters); **New link** replaces it |
| `createdBy` | string | Discord ID of who opened it first |
| `createdAt`, `updatedAt` | timestamp | first created; last renamed or reset |

```json
{ "name": "@student_developer", "roleId": "1574140510774493337", "guildId": "1574127238893535302",
  "key": "Qm9nZGFuX2NhbGVuZGFy", "createdBy": "1102…", "createdAt": "2026-12-12T21:30:00Z", "updatedAt": "2026-12-12T21:30:00Z" }
```

**Written by:** calendar (`mfCalendarPanel`). **Read by:** calendar (`mfCalendarFeed`, to check the key).

**What the link serves** is computed on every request from `meetings`, `meeting_exceptions` and `settings` — nothing is cached:
- occurrences from 30 days ago to 120 days ahead, recurrences expanded (no `RRULE`), cancelled ones absent, moved ones at the new time;
- a role's calendar has the meetings whose slot mentions that role or `@everyone`; `all` has every active meeting;
- each event: title, 60 minutes from the start, the Zoom link as location, and a description with the meeting description, the Zoom link and the participants as text (role names, display names).
