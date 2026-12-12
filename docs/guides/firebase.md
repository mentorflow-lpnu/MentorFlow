# Firebase and Firestore

← [Guides](README.md) · schemas: [schema/](../schema/README.md)

The project uses one Firestore database, `mentorflow-93046`. n8n writes to it through the REST API with a service account; Grafana reads it with the same account. There are no client apps.

## Project setup (done once)

1. [Firebase console](https://console.firebase.google.com) with the team account → project **mentorflow-93046**.
2. **Build → Firestore Database → Create database** → production mode, location `eur3` or `europe-central2` (Warsaw). The location can't be changed later.
3. **Project settings → Service accounts → Generate new private key** → a JSON file downloads. Keep it out of the repository and out of chats.
4. Rules and indexes from the repository root:
   ```bash
   npm i -g firebase-tools
   firebase login                       # the team account
   firebase deploy --only firestore     # firestore.rules + firestore.indexes.json, project from .firebaserc
   ```
   Don't run `firebase init`: the repository already has `firebase.json` and `.firebaserc`.

## Each developer

```bash
cp .env.example .env                                   # Windows: copy .env.example .env
npm run env:firebase -- "C:/Users/<you>/Downloads/mentorflow-93046-xxxx.json"
npm run firestore:check
```

`firestore:check` is read-only: it signs in with the key from `.env` and prints the number of documents in every collection. "Firestore is reachable and the key works." means the setup is complete. Delete the downloaded key file afterwards.

## Files

| File | Purpose |
|---|---|
| `firebase.json` | points the Firebase CLI at the rules and indexes |
| `.firebaserc` | the default project, `mentorflow-93046` |
| `firestore.rules` | denies all client access; the service account bypasses rules |
| `firestore.indexes.json` | composite indexes; none are needed, every query filters or orders by one field |

## Collections

The owner of each collection and its schema are in [schema/README.md](../schema/README.md). Every part writes its activity to [`events`](../schema/events.md); the analytics part builds the [`analytics_*`](../schema/analytics.md) collections for Grafana.

## Free tier

Spark plan limits: 50 000 reads and 20 000 writes a day. Estimated use: reminders read `meetings` every minute (~1 500 reads a day), PR checks every 10 minutes, analytics every hour (a few hundred reads and only changed documents written). If the console shows the quota close to the limit, increase the analytics interval first.

## Previous design

The first version of the assignment kept participant profiles (Telegram ID, GitHub username) and a Google Sheets meeting template. After the switch to Discord ([decisions](../decisions.md), 2026-11-16 and 2026-11-17) there is no member database — Discord roles define who is who — and meetings are configured in the mentor panel, so neither is needed. The Google Sheet that remains is the tasks sheet ([tasks-sheet.md](tasks-sheet.md)).
