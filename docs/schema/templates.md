# `templates`

← [Schemas](README.md) · [feature 4](../features/04-mentor-panel.md)

A preset for creating a meeting. Choosing a template in **Meetings → New** fills the title, description, link, reminders and the participants of every day.

**Document ID:** automatic for templates made with **New**; `daily`, `demo`, `retro`, `planning` for the starter set (**Add starter templates**).

| Field | Type | Required | Description |
|---|---|---|---|
| `name` | string | yes | template name in the menu (Daily) |
| `title` | string \| null | no | meeting title (General Meeting) |
| `description` | string \| null | no | description, agenda |
| `zoomUrl` | string \| null | no | default call link |
| `reminders` | array<integer> \| null | no | minutes before the start; `null` — the default from `settings` |
| `roleIds` | array<string> | yes | default participant roles |
| `userIds` | array<string> | yes | default participant people |
| `updatedAt` | string (ISO time) | yes | last change |

```json
{ "name": "Daily", "title": "General Meeting", "description": "1. What I did yesterday\n2. What I'm doing today\n3. Blockers",
  "zoomUrl": "https://zoom.us/j/1", "reminders": [30, 5], "roleIds": ["<mentor>", "<student-developer>"], "userIds": [], "updatedAt": "2026-12-04T10:00:00.000Z" }
```

**Written by:** mentor panel. **Read by:** mentor panel. A meeting keeps the `templateId` it was created from; changing or deleting a template doesn't change existing meetings.

**Queries:** the whole collection (a few documents).
