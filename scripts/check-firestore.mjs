// Usage: npm run firestore:check [-- --env <file>]
// Read-only check of the Firebase setup: the key in .env works, Firestore answers,
// and how many documents each MentorFlow collection has. Prints nothing secret.
import { existsSync } from "node:fs";
import { createFirestore } from "../services/common/src/firestore.js";

const args = process.argv.slice(2);
const envIndex = args.indexOf("--env");
const envFile = envIndex >= 0 ? args[envIndex + 1] : ".env";
if (!existsSync(envFile)) {
  console.error(`${envFile} not found: copy .env.example to .env and run npm run env:firebase -- <key.json>`);
  process.exit(1);
}
process.loadEnvFile(envFile);

// n8n's this.helpers.httpRequest on top of fetch, as much as the shared clients use it
async function http({ method = "GET", url, body, headers = {}, json, returnFullResponse }) {
  const isForm = typeof body === "string";
  const res = await fetch(url, { method, headers, body: body === undefined ? undefined : isForm ? body : JSON.stringify(body) });
  const text = await res.text();
  let parsed = text;
  if (json && text) try { parsed = JSON.parse(text); } catch {}
  return returnFullResponse ? { statusCode: res.status, body: parsed, headers: Object.fromEntries(res.headers) } : parsed;
}

const COLLECTIONS = [
  "settings", "meetings", "meeting_exceptions", "meeting_occurrences", "absences", "pr_cards", "events",
  "templates", "announcements", "access", "feedback",
  "analytics_summary", "analytics_daily", "analytics_weekly", "analytics_meetings", "analytics_people", "analytics_queue",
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
