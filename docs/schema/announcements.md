# `announcements`

← [Schemas](README.md) · [feature 4](../features/04-mentor-panel.md)

An announcement the mentor sent from the panel. One document per sent message.

**Document ID:** automatic.

| Field | Type | Required | Description |
|---|---|---|---|
| `channelId` | string | yes | where it was posted |
| `messageId` | string \| null | yes | the Discord message |
| `roleIds` | array<string> | yes | mentioned roles |
| `userIds` | array<string> | yes | mentioned people |
| `everyone` | string \| null | yes | `everyone`, `here` or `null` |
| `text` | string | yes | the text without mentions (up to 1800 characters) |
| `sentBy` | string | yes | Discord ID of the sender |
| `sentAt` | string (ISO time) | yes | when it was sent |

```json
{ "channelId": "<general>", "messageId": "1314…", "roleIds": ["<student-developer>"], "userIds": [], "everyone": null,
  "text": "Demo tomorrow at 12:00", "sentBy": "<mentor>", "sentAt": "2026-12-04T10:00:00.000Z" }
```

**Written by:** mentor panel. **Read by:** analytics (optional).

**Queries:** none yet.
