# Mentor panel

← [Guides](README.md) · spec: [feature 4](../features/04-mentor-panel.md) · code: `services/mentor-panel/`

The mentor's guide to every screen of `/mentor`, and how to switch the panel on.

## Switching it on

1. Import and publish the `mfMentorPanel` workflow like the others ([development guide](development.md#importing-into-n8n)). The router already sends `menu:` actions and `/mentor` to it.
2. In `.env`: `MENTOR_ROLE_ID` (the mentor role), `DISCORD_GUILD_ID` (the server), and optionally `GENERAL_CHANNEL_ID`, `MENTOR_PANEL_CHANNEL_ID`. n8n must be restarted after changing `.env`.
3. Developer Portal → the application → **Bot** → turn on **Server Members Intent** (needed to find people typed by name).
4. Register the command and pin the panel:

   ```bash
   npm run mentor:setup                                    # registers /mentor on DISCORD_GUILD_ID
   npm run mentor:setup -- --panel <mentor-panel channel ID>   # also posts and pins "Open panel"
   ```

   The bot needs **Send Messages**, **Embed Links** and **Pin Messages** (or **Manage Messages**) in that channel.

## Who can open it

The mentor role, the owner (`USER_ID`), server administrators and the people added in **Access**. Everyone else gets "No access" in a message only they see. The check runs on every click, so removing someone works immediately.

## How it looks

`/mentor` in any channel, or **Open panel** in `mentor-panel`, opens the menu as a message **only you see**. Every button changes this same message; **◀ Back** returns one screen up, **🏠 Menu** to the start. Typing goes through forms (Discord modals): at most 5 fields each, so a long setup goes step by step.

An unfinished wizard is kept for you: **Meetings → Continue the unsaved meeting** brings it back, even after closing the menu. If a step says "Nothing to continue", the wizard was saved or discarded in another window — start again.

## 📅 Meetings

| Button | What it does |
|---|---|
| **Upcoming** | meetings in the next 7 days with participants; moved ones are marked _(moved)_, cancelled ones are crossed out. Times are shown in your own time zone |
| **New** | a new meeting (below) |
| **Edit** | pick a meeting → **One meeting** (move it or change its link) or **Whole series** |
| **Cancel** | pick a meeting → **One meeting** (a holiday, illness) or **Whole series** |

### New meeting

1. Optionally pick a **template** — it fills the title, description, link, reminders and participants.
2. Pick the type: **Weekly** (dailies, each day with its own time and people), **Every N weeks** (a demo every 2 weeks), **One-time**.
3. Form: title, description, **Zoom link** (required), reminders in minutes (`30, 5`; empty — the default from Settings), series end date (optional). Dates are accepted as `2026-12-24` or `24.12.2026`.
4. **Weekly:** pick the days, then for each day:
   - the **roles** and **people** lists (saved as soon as you pick);
   - **🕒 Time / type names** — the time and, optionally, more participants typed as text: `@developers, Olena, Taras`. Names are matched with server roles and members; anything not found or matching several people is shown in ⚠️ and not added — pick those from the list;
   - **Same as previous day** copies the time and participants;
   - **Next day ▶** / **◀ Previous day**, **Days** to change the days.
   
   **Every N weeks** / **One-time:** the same screen once; the form asks for the first date (its weekday becomes the meeting day) and N, or the date.
5. **Review:** everything in one place, and the reminder channel (Meetings by default). **💾 Save** is available when nothing is missing; otherwise the screen lists what to fix.

After saving, the bot reminds about the meeting 30 and 5 minutes before, as in [feature 2](../features/02-meeting-reminders.md).

### One meeting of a series

- **Edit → One meeting →** a date in the next 60 days → a form with the new date, time and link. Participants get "… is moved to …".
- **Cancel → One meeting →** a date → **Yes, cancel it**. Participants get "Today's meeting … is cancelled" (or "… on Wed 9 Dec is cancelled").

A change of one meeting is a `meeting_exceptions` document; changing the same day again replaces it.

### Whole series

- **Edit → Whole series** opens the review screen of the series; change the details or schedule and **Save**. The type can't be changed — create a new meeting instead.
- **Cancel → Whole series** stops all reminders and tells the participants. The series stays in Firestore with `active: false`.

## 🧩 Templates

The list, **New**, and **Add starter templates** (Daily, Demo, Retro, Planning) while the list is empty. Opening a template shows its fields and two lists for **default participants**, saved as soon as you pick. **Edit** changes the name, meeting title, description, link and reminders; **Delete** asks once more. Meetings already created from a template don't change.

## 📣 Announcement

1. **Channel** (General by default), **roles** and **people** to mention; **@everyone** / **@here** toggle on and off.
2. **✏️ Write text** (up to 1800 characters).
3. **Preview ▶** shows the message exactly as it will be posted → **📨 Send**. With @everyone / @here the bot asks once more.

Only the chosen roles and people are notified. Every announcement is saved to `announcements`; **Clear** drops the unsent one.

## ⚙️ Settings

The first screen shows all current values.

| Section | What |
|---|---|
| **Channels** | PR review, Meetings, General, mentor-panel — four lists, saved on pick |
| **PR** | default roles (when no PR label matches); **Sheet, hours, emojis** — the tasks sheet link, hours before Resend, the three state emojis; **Add or change a label** — a GitHub label and its role; **Remove a label** |
| **Meetings** | default reminders and the time zone (`Europe/Kyiv`) |
| **Feedback** | the form and dashboard links, the negative threshold (average ≤ 2), the sprint end date ([feedback-form.md](feedback-form.md)) |
| **📝 Send the feedback form** | posts the form link to General right away, after a confirmation; the scheduled mailing on the sprint end date then skips that sprint |

Everything goes to `settings/main` and applies on the next run of every part. Labels from `.env` are shown as _(from .env)_ and can be overridden but not removed.

## 🔑 Access

**Add people** — pick up to 10 at once. **Remove access** — pick from the list. Bots can't be added. The mentor role and administrators always have access and aren't listed.

## 🗓 Calendar export

The button belongs to the calendar part (`cal:` prefix). Until that part is deployed, it answers "This feature is not available yet."

## Troubleshooting

| What you see | Why / what to do |
|---|---|
| `/mentor` is missing | run `npm run mentor:setup`; without `DISCORD_GUILD_ID` a global command may take a while to appear |
| "This feature is not available yet." | `mfMentorPanel` isn't imported or published |
| "The bot is busy. Please try again." | n8n answered later than Discord allows (3 s); press again |
| "Could not read the member list" | turn on Server Members Intent; roles and the lists still work |
| "No meetings channel is set" after a cancel | set **Settings → Channels → Meetings** |
| "Something went wrong" with an error | usually a Firestore or Discord permission problem; the text says which call failed |
