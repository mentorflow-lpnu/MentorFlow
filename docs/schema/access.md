# `access`

← [Schemas](README.md) · [feature 4](../features/04-mentor-panel.md)

People the mentor allowed to open the panel. The mentor role (`MENTOR_ROLE_ID`), the owner (`USER_ID`) and server administrators always have access and are not stored here.

**Document ID:** the person's Discord ID, so a person is added once and removing is a delete.

| Field | Type | Required | Description |
|---|---|---|---|
| `userId` | string | yes | Discord ID |
| `name` | string | yes | name when added (nickname, display name or username) |
| `addedBy` | string | yes | Discord ID of who added |
| `addedAt` | string (ISO time) | yes | when added |

```json
{ "userId": "111", "name": "Olena", "addedBy": "<mentor>", "addedAt": "2026-12-04T10:00:00.000Z" }
```

**Written by:** mentor panel (Access). **Read by:** mentor panel, on every action of anyone without the mentor role.

**Queries:** `get access/<userId>`; the whole collection on the Access screen.
