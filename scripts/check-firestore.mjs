// Usage: npm run firestore:check [-- --env <file>]
// Read-only check of the Firebase setup: the key in .env works, Firestore answers,
// and how many documents each MentorFlow collection has. Prints nothing secret.
import { createFirestore } from "../services/common/src/firestore.js";
import { http, loadEnv } from "./local-http.mjs";

await loadEnv();

const COLLECTIONS = [
  "settings", "meetings", "meeting_exceptions", "meeting_occurrences", "absences", "pr_cards", "events",
  "templates", "announcements", "access", "feedback", "feedback_mailings", "calendars",
  "analytics_summary", "analytics_daily", "analytics_weekly", "analytics_meetings", "analytics_people", "analytics_queue",
  "analytics_feedback_summary", "analytics_feedback_criteria", "analytics_feedback_sprints", "analytics_feedback_roles",
  "analytics_feedback_negative", "analytics_feedback_answers", "analytics_feedback_contacts",
];

const fs = createFirestore({ http, env: process.env, now: new Date() });
console.log(`Project: ${process.env.FIREBASE_PROJECT_ID || "(from the key)"}${process.env.FIRESTORE_URL ? ` via ${process.env.FIRESTORE_URL}` : ""}`);
try {
  for (const name of COLLECTIONS) {
    const docs = await fs.query(name, []);
    console.log(`  ${name.padEnd(22)} ${docs.length}`);
  }
  console.log("Firestore is reachable and the key works.");
} catch (e) {
  console.error(`Firestore check failed: ${e.message.replace(/"access_token":"[^"]+"/, '"access_token":"…"')}`);
  console.error("Check FIREBASE_SERVICE_ACCOUNT (npm run env:firebase -- <key.json>) and that Firestore is created in the Firebase console.");
  process.exit(1);
}
