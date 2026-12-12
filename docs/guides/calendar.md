# Calendar export

← [Guides](README.md) · [feature 4](../features/04-mentor-panel.md#calendar-export) · data: [schema/calendars.md](../schema/calendars.md) · code: `services/calendar/`

The schedule is set up only in Discord (`/mentor` → Meetings). Calendar export gives a link to a role's schedule that Google Calendar, Outlook or Apple Calendar subscribe to and keep up to date by themselves.

```mermaid
flowchart LR
  M[/mentor → 🗓 Calendar export/] -->|pick a role| L[link with a key]
  L --> G[Google Calendar: From URL]
  G -->|every few hours| W[n8n: mfCalendarFeed]
  W -->|meetings, exceptions| DB[(Firestore)]
  W -->|.ics| G
```

## Getting a link (mentor)

1. `/mentor` → **🗓 Calendar export**.
2. Pick a role in the list, or **All meetings**.
3. The bot shows the link: `https://<public address>/webhook/mentorflow/calendar?id=<role>&key=<key>`.

The link is permanent: picking the same role later shows the same link. Share it with the role (for example, in its channel). **New link** makes a new key and the old link stops working — use it if the link leaked.

## Subscribing

| Calendar | How |
|---|---|
| Google Calendar (web) | **Other calendars +** → **From URL** → paste the link → **Add calendar** |
| Google Calendar (phone) | add it on the web once; it then appears in the app |
| Outlook | **Add calendar** → **Subscribe from web** → paste the link |
| Apple Calendar | **File → New Calendar Subscription** → paste the link |

Opened in a browser, the link downloads `mentorflow-<role>.ics`, which can be imported once (without updates) or forwarded.

> [!NOTE]
> Google Calendar refreshes subscriptions on its own schedule, usually every few hours, and there is no "refresh now" button. A change made in the panel appears in Discord reminders immediately and in Google Calendar later. Outlook and Apple Calendar refresh faster.

## What is in the calendar

- Meetings of that role (and the ones for `@everyone`) from 30 days ago to 120 days ahead; "All meetings" has every active meeting.
- Recurrences are expanded into separate events, so a cancelled meeting disappears and a moved one shows at its new time.
- Each event lasts 60 minutes (meetings have no end time), has the Zoom link as its location and in the description, and lists the participants: role names and people's display names.
- Times are in UTC inside the file; every calendar shows them in its own time zone.

## Requirements

- The bot must know its public address to build the link: `npm start -- --tunnel` sets it; on a server set `MF_PUBLIC_URL=https://<host>` in `.env`.
- The `mfCalendarPanel` and `mfCalendarFeed` workflows are published (`npm start` does it).
- The link works only while n8n is running and reachable from the internet. If the computer with the local n8n is off, Google keeps showing the last version it fetched.

## Checking

| Check | Expected |
|---|---|
| open the link in a browser | a `.ics` file downloads |
| the same link with a changed `key` | `403 Wrong or old link` |
| add the link in Google Calendar | the role's meetings appear within a minute of adding |
| cancel one meeting in the panel | it disappears from the downloaded file right away, from Google Calendar after its refresh |
