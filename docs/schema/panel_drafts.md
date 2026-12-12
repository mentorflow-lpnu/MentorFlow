# `panel_drafts`

← [Schemas](README.md) · [feature 4](../features/04-mentor-panel.md)

Internal state of the mentor panel: what a person has typed in an unfinished wizard. Every Discord click is a separate n8n execution, so the wizard keeps its state here between steps. Other parts don't read it.

**Document ID:** the person's Discord ID — one unfinished wizard per person. Starting a new wizard replaces it; **Save**, **Send** or **Discard** deletes it.

| Field | Type | Description |
|---|---|---|
| `kind` | string | `meeting`, `meeting-new` (a template picked, the type not yet), `announcement` |
| `updatedAt` | string (ISO time) | last step |
| … | | the wizard's fields |

**`kind: meeting`** — the fields of a future `meetings` document (`type`, `title`, `description`, `zoomUrl`, `reminders`, `channelId`, `startDate`, `endDate`, `everyWeeks`, `templateId`, `slots`) plus `mode` (`new` / `edit`), `meetingId` (when editing), `dayIndex` (the day being set up), `defaultRoleIds` / `defaultUserIds` (from the template, for new days), `notes` (problems shown to the mentor: names not found, a wrong time).

**`kind: announcement`** — `channelId`, `roleIds`, `userIds`, `everyone` (`""`, `everyone`, `here`), `text`.

**Written and read by:** mentor panel only.
