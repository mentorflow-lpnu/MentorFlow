// Usage: npm run feedback:demo [-- --remove] [-- --env <file>]
// Writes eight made-up form responses over two sprints into `feedback` (ids demo_*), so the
// Grafana feedback dashboard has something on every panel, then refreshes analytics.
// The responses go through the same normalisation as the form, but straight to Firestore:
// no negative card is posted to Discord. `--remove` deletes them again.
import { createFirestore } from "../services/common/src/firestore.js";
import { loadSettings } from "../services/common/src/settings.js";
import { normalizeFeedback } from "../services/feedback/src/feedback-form.js";
import { runAnalytics } from "../services/analytics/src/analytics-service.js";
import { http, loadEnv } from "./local-http.mjs";

const r = (processes, architecture, taskInterest, growth, team, mentor, overall) =>
  ({ processes, architecture, taskInterest, growth, team, mentor, overall });

const DEMO = [
  { sprint: "2026-11-28", role: "Developer", ratings: r(4, 3, 4, 4, 5, 5, 4), difficulty: "ok", nps: "9", answers: { liked: "Code review in Discord", improveProcesses: "Shorter dailies" } },
  { sprint: "2026-11-28", role: "QA", ratings: r(3, 3, 3, 4, 4, 4, 3), difficulty: "easy", nps: "7", answers: { improveProject: "More test environments" } },
  { sprint: "2026-11-28", role: "DevOps", ratings: r(2, 2, 3, 3, 3, 4, 3), difficulty: "hard", nps: "5", answers: { improveProject: "Document the deploy", comment: "CI was red most of the sprint" } },
  { sprint: "2026-11-28", role: "Developer", ratings: r(4, 4, 5, 5, 4, 5, 5), difficulty: "ok", nps: "10", name: "Demo Student A", consent: "offers", contact: "demo-a@example.com", answers: { ideas: "A hackathon day" } },
  { sprint: "2026-12-12", role: "Developer", ratings: r(5, 4, 5, 5, 5, 5, 5), difficulty: "ok", nps: "10", answers: { liked: "The mentor panel", ideas: "Pair programming sessions" } },
  { sprint: "2026-12-12", role: "QA", ratings: r(4, 4, 4, 4, 5, 4, 4), difficulty: "ok", nps: "9", answers: {} },
  { sprint: "2026-12-12", role: "DevOps", ratings: r(4, 3, 4, 5, 4, 5, 4), difficulty: "hard", nps: "8", answers: { improveProcesses: "Plan the infra tasks earlier" } },
  { sprint: "2026-12-12", role: "QC", ratings: r(2, 2, 2, 3, 1, 3, 2), difficulty: "hard", nps: "3", name: "Demo Student B", consent: "discuss", contact: "@demo_student_b", answers: { improveProject: "Clearer task descriptions", improveProcesses: "Agree on the review rules", comment: "The team ignored my questions" } },
];

await loadEnv();
const ctx = { http, env: process.env, now: new Date() };
const fs = createFirestore(ctx);
const remove = process.argv.includes("--remove");

try {
  if (remove) {
    const docs = (await fs.query("feedback", [])).filter((d) => d.id.startsWith("demo_"));
    for (const d of docs) await fs.delete(`feedback/${d.id}`);
    console.log(`Removed ${docs.length} demo responses.`);
  } else {
    const settings = await loadSettings(fs, process.env);
    for (const [i, item] of DEMO.entries()) {
      const submittedAt = new Date(`${item.sprint}T${String(9 + i).padStart(2, "0")}:15:00Z`).toISOString();
      const { doc, errors } = normalizeFeedback({ consent: "no", ...item, responseId: `demo_${i + 1}`, submittedAt }, ctx.now, settings);
      if (errors) throw new Error(`demo_${i + 1}: ${errors.join("; ")}`);
      await fs.set(`feedback/demo_${i + 1}`, doc);
    }
    console.log(`Wrote ${DEMO.length} demo responses (feedback/demo_1…${DEMO.length}).`);
  }
  const { read } = await runAnalytics(ctx);
  console.log(`Analytics refreshed from ${read.feedback} feedback documents.`);
} catch (e) {
  console.error(`Demo feedback failed: ${e.message.replace(/"access_token":"[^"]+"/, '"access_token":"…"')}`);
  process.exit(1);
}
