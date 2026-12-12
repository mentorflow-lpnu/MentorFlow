import { test } from "node:test";
import assert from "node:assert/strict";
import { feedbackAggregate, npsScore } from "../src/feedback-aggregate.js";
import { runAnalytics } from "../src/analytics-service.js";
import { handleFeedback } from "../../feedback/src/feedback-service.js";
import { toFirestoreFields } from "../../common/src/firestore.js";
import { createMockApi, httpFor, mockEnv } from "../../../test/support/mock-api.mjs";

const NOW = new Date("2026-12-20T09:00:00Z");
const r = (all) => Object.fromEntries(["processes", "architecture", "taskInterest", "growth", "team", "mentor", "overall"].map((k) => [k, all]));
const doc = (id, over = {}) => ({
  id, submittedAt: "2026-12-19T10:00:00.000Z", sprint: "2026-12-19", role: "Developer", name: "", anonymous: true,
  ...r(4), average: 4, difficulty: "ok", nps: 9, liked: "", improveProject: "", improveProcesses: "", ideas: "", comment: "",
  contactConsent: "no", contact: "", negative: false, negativeReasons: "", ...over,
});

test("NPS: promoters minus detractors among the answers", () => {
  assert.equal(npsScore([10, 9, 8, 6, null]), 25); // 2 of 4 promoters, 1 of 4 detractors
  assert.equal(npsScore([0, 3]), -100);
  assert.equal(npsScore([null]), 0);
});

test("feedback aggregate: summary, criteria, sprints, roles and the three tables", () => {
  const out = feedbackAggregate([
    doc("a"),
    doc("b", { ...r(2), mentor: 1, average: 1.86, negative: true, negativeReasons: "Mentor = 1", nps: 3, difficulty: "hard", role: "QA",
      improveProcesses: "More reviews", name: "Olena", anonymous: false, contactConsent: "discuss", contact: "@olena", submittedAt: "2026-12-19T11:00:00.000Z" }),
    doc("c", { sprint: "2026-12-05", ...r(5), average: 5, nps: 10, difficulty: "easy", liked: "Demos", submittedAt: "2026-12-05T10:00:00.000Z" }),
    { id: "seed_feedback_1", participantId: "4829", rating: 3, text: "old test document" },
  ], NOW);

  assert.deepEqual(out.summary, {
    updatedAt: NOW, responses: 3, anonymousPct: 67, average: 3.62, nps: 33, npsAnswers: 3, negative: 1,
    difficultyEasy: 1, difficultyOk: 1, difficultyHard: 1, lastResponseAt: new Date("2026-12-19T11:00:00.000Z"),
  }, "the old document without ratings is skipped");

  const mentor = out.criteria.find((c) => c.id === "mentor");
  assert.deepEqual(mentor, { id: "mentor", position: 6, criterion: "Mentor", average: 3.33, n1: 1, n2: 0, n3: 0, n4: 1, n5: 1 });
  assert.deepEqual(out.criteria.map((c) => c.position), [1, 2, 3, 4, 5, 6, 7]);

  const sprints = Object.fromEntries(out.sprints.map((s) => [s.id, s]));
  assert.deepEqual([sprints["2026-12-19"].responses, sprints["2026-12-19"].average, sprints["2026-12-19"].nps, sprints["2026-12-19"].negative], [2, 2.93, 0, 1]);
  assert.deepEqual(sprints["2026-12-05"].day, new Date("2026-12-05T00:00:00Z"));
  assert.equal(sprints["2026-12-19"].mentor, 2.5);

  assert.deepEqual(out.roles.map((x) => [x.role, x.responses]).sort(), [["Developer", 2], ["QA", 1]]);

  assert.deepEqual(out.negative.map((x) => [x.id, x.name, x.reasons, x.improveProcesses]), [["b", "Olena", "Mentor = 1", "More reviews"]]);
  assert.deepEqual(out.answers.map((x) => x.id), ["b", "c"], "newest first, only responses with an open answer");
  assert.deepEqual(out.contacts.map((x) => [x.id, x.consent, x.contact]), [["b", "discuss", "@olena"]]);

  // Grafana's FireQL needs every row of a collection to have the same fields, never null
  for (const rows of [out.criteria, out.sprints, out.roles, out.negative, out.answers, out.contacts]) {
    const keys = JSON.stringify(Object.keys(rows[0]).sort());
    for (const row of rows) {
      assert.equal(JSON.stringify(Object.keys(row).sort()), keys);
      assert.ok(Object.values(row).every((v) => v !== null && v !== undefined));
    }
  }
});

test("feedback aggregate: no responses yet gives zeros, not empty panels", () => {
  const out = feedbackAggregate([], NOW);
  assert.deepEqual([out.summary.responses, out.summary.average, out.summary.nps], [0, 0, 0]);
  assert.equal(out.criteria.length, 7);
  assert.deepEqual([out.sprints, out.negative], [[], []]);
});

test("analytics refresh writes the feedback collections from real form responses", async () => {
  const mock = createMockApi();
  mock.state.docs.set("settings/main", toFirestoreFields({ channels: { mentorPanel: "701" } }));
  const ctx = { http: httpFor(mock), env: mockEnv("http://mock"), now: NOW };
  const ratings = r(4);
  const send = (id, over = {}) => handleFeedback(ctx, { secret: "tasks-secret", responseId: id, submittedAt: "2026-12-19T10:00:00Z",
    role: "QA", sprint: "2026-12-19", ratings, difficulty: "ok", nps: "8", answers: { ideas: "Hackathon" }, consent: "no", ...over });
  await send("x1");
  await send("x2", { ratings: { ...ratings, team: 1 } });
  const out = await runAnalytics(ctx);
  assert.equal(out.read.feedback, 2);
  assert.deepEqual([mock.doc("analytics_feedback_summary/current").responses, mock.doc("analytics_feedback_summary/current").negative], [2, 1]);
  assert.equal(mock.docs("analytics_feedback_criteria").length, 7);
  assert.equal(mock.doc("analytics_feedback_sprints/2026-12-19").responses, 2);
  assert.equal(mock.doc("analytics_feedback_negative/x2").reasons, "Team = 1");
  assert.equal(mock.docs("analytics_feedback_answers").length, 2);
  assert.equal(mock.docs("analytics_feedback_contacts").length, 0);
  // averages are doubles even when whole, so Grafana gets one type per column
  const stored = mock.state.docs.get("analytics_feedback_criteria/processes");
  assert.deepEqual(stored.average, { doubleValue: 4 });
  assert.deepEqual(stored.n4, { integerValue: "2" });
  const again = await runAnalytics(ctx);
  assert.equal(again.report.feedbackCriteria.written, 0, "doubles compare equal to what was read back");
});
