// Usage: npm run analytics:refresh [-- --env <file>]
// Runs the same code as the n8n workflow mfAnalyticsRefresh once, from this machine:
// reads events, meetings, absences and PR cards from Firestore and rewrites analytics_*.
// Use it to fill the Grafana dashboard before n8n is running, or to refresh it right now.
import { runAnalytics } from "../services/analytics/src/analytics-service.js";
import { http, loadEnv } from "./local-http.mjs";

await loadEnv();
try {
  const result = await runAnalytics({ http, env: process.env, now: new Date() });
  console.log(JSON.stringify(result, null, 2));
  console.log("Analytics refreshed.");
} catch (e) {
  console.error(`Analytics refresh failed: ${e.message.replace(/"access_token":"[^"]+"/, '"access_token":"…"')}`);
  process.exit(1);
}
