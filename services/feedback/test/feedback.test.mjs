import { test } from "node:test";
import assert from "node:assert/strict";
import { negativeReasons, normalizeFeedback } from "../src/feedback-form.js";
import { negativeCard } from "../src/feedback-card.js";
import { formLink } from "../src/mailing.js";
import { feedbackTick, handleFeedback } from "../src/feedback-service.js";
import { defaultSettings } from "../../common/src/settings.js";
import { toFirestoreFields } from "../../common/src/firestore.js";
import { createMockApi, httpFor, mockEnv } from "../../../test/support/mock-api.mjs";

const PANEL = "701", GENERAL = "778";
const NOW = "2026-12-19T09:30:00Z"; // 11:30 in Kyiv
const FORM = "https://docs.google.com/forms/d/e/abc/viewform?usp=pp_url&entry.1=%7Bsprint%7D";
const SETTINGS = defaultSettings({});
const good = { processes: 4, architecture: 4, taskInterest: 5, growth: 4, team: 5, mentor: 5, overall: 4 };
const response = (over = {}) => ({
  secret: "tasks-secret", responseId: "2_ABC-1", submittedAt: "2026-12-19T09:29:00Z",
  role: "Developer", name: "", project: "MentorFlow", sprint: "2026-12-19", ratings: good, difficulty: "ok", nps: "9",
  answers: { liked: "Code reviews", improveProject: "", improveProcesses: "", ideas: "", comment: "" },
  consent: "no", contact: "",
  ...over,
});

function setup(settings = {}) {
  const mock = createMockApi();
  mock.state.docs.set("settings/main", toFirestoreFields({
    channels: { mentorPanel: PANEL, general: GENERAL },
    feedback: { formUrl: FORM, dashboardUrl: "https://grafana.example/d/feedback", sprintEndDate: "2026-12-19" },
    ...settings,
  }));
  const env = mockEnv("http://mock");
  const ctx = (now = NOW) => ({ http: httpFor(mock), env, now: new Date(now) });
  return { mock, ctx, send: (body, now) => handleFeedback(ctx(now), body), tick: (now) => feedbackTick(ctx(now)) };
}

test("normalize: ratings, average, codes and an anonymous response", () => {
  const { doc, errors } = normalizeFeedback(response(), new Date(NOW), SETTINGS);
  assert.equal(errors, undefined);
  assert.equal(doc.id, "2_ABC-1");
  assert.equal(doc.average, 4.43);
  assert.deepEqual([doc.role, doc.difficulty, doc.nps, doc.sprint], ["Developer", "ok", 9, "2026-12-19"]);
  assert.equal(doc.anonymous, true);
  assert.equal(doc.negative, false);
  assert.equal(doc.negativeReasons, "");
  assert.equal(doc.liked, "Code reviews");
  assert.equal(doc.comment, "", "every field is present for Grafana");
});

test("normalize: invalid ratings and missing difficulty are rejected", () => {
  const { errors } = normalizeFeedback(response({ ratings: { ...good, team: 6, mentor: "" }, difficulty: "" }), new Date(NOW), SETTINGS);
  assert.deepEqual(errors, ["Team: a rating from 1 to 5 is required", "Mentor: a rating from 1 to 5 is required", "Task difficulty is required"]);
});

test("normalize: unknown role → Other, bad NPS → null, contact only with consent", () => {
  const { doc } = normalizeFeedback(response({ role: "PM", nps: "11", consent: "no", contact: "@olena" }), new Date(NOW), SETTINGS);
  assert.deepEqual([doc.role, doc.nps, doc.contact, doc.anonymous], ["Other", null, "", true]);
  const named = normalizeFeedback(response({ consent: "both", contact: "@olena" }), new Date(NOW), SETTINGS).doc;
  assert.deepEqual([named.contactConsent, named.contact, named.anonymous], ["both", "@olena", false]);
  const byLabel = normalizeFeedback(response({ consent: "Yes, send me offers (internships, courses)", contact: "o@x.ua", difficulty: "Too hard" }), new Date(NOW), SETTINGS).doc;
  assert.deepEqual([byLabel.contactConsent, byLabel.difficulty], ["offers", "hard"]);
});

test("normalize: the sprint comes from the link; an unfilled placeholder falls back to the settings", () => {
  const settings = { ...SETTINGS, feedback: { ...SETTINGS.feedback, sprintEndDate: "2026-12-05" } };
  assert.equal(normalizeFeedback(response({ sprint: "{sprint}" }), new Date(NOW), settings).doc.sprint, "2026-12-05");
  assert.equal(normalizeFeedback(response({ sprint: "" }), new Date(NOW), settings).doc.sprint, "2026-12-05");
  assert.equal(normalizeFeedback(response({ sprint: "Sprint 4" }), new Date(NOW), settings).doc.sprint, "Sprint 4");
});

test("negative: average at the threshold or Team / Mentor / Project overall = 1", () => {
  const avg = (n) => Object.fromEntries(Object.keys(good).map((k) => [k, n]));
  assert.deepEqual(negativeReasons({ ...avg(2), average: 2 }, 2), ["average 2 ≤ 2"]);
  assert.deepEqual(negativeReasons({ ...good, team: 1, average: 4 }, 2), ["Team = 1"]);
  assert.deepEqual(negativeReasons({ ...good, processes: 1, average: 3.86 }, 2), [], "a 1 in another criterion is not critical");
  assert.deepEqual(negativeReasons({ ...avg(3), average: 3 }, 3), ["average 3 ≤ 3"], "the threshold comes from the settings");
});

test("card: low ratings highlighted, long answers shortened, contact and the dashboard button", () => {
  const { doc } = normalizeFeedback(response({
    ratings: { ...good, mentor: 1, team: 2 }, name: "Olena", consent: "discuss", contact: "@olena",
    answers: { improveProcesses: "x".repeat(500) },
  }), new Date(NOW), SETTINGS);
  const card = negativeCard(doc, { feedback: { dashboardUrl: "https://grafana.example/d/feedback" } });
  const [embed] = card.embeds;
  assert.equal(embed.title, "⚠️ Negative feedback");
  assert.match(embed.description, /^<t:\d+:f> · Mentor = 1$/);
  const field = (name) => embed.fields.find((f) => f.name.startsWith(name))?.value;
  assert.match(field("Ratings"), /🔴 Team: \*\*2\*\*/);
  assert.match(field("Ratings"), /🔴 Mentor: \*\*1\*\*/);
  assert.match(field("Ratings"), /▫️ Processes: \*\*4\*\*/);
  assert.equal(field("From"), "Olena");
  assert.equal(field("Project · sprint"), "MentorFlow · 2026-12-19");
  assert.equal(field("What should be improved in the processes?").length, 300);
  assert.equal(field("What did you like most?"), undefined, "empty answers are left out");
  assert.equal(field("Contact (yes, to discuss the feedback)"), "@olena");
  assert.deepEqual(card.components[0].components[0], { type: 2, style: 5, label: "Open dashboard", url: "https://grafana.example/d/feedback" });
  assert.deepEqual(card.allowed_mentions, { parse: [] });
  assert.deepEqual(negativeCard(doc, { feedback: {} }).components, [], "no button without a dashboard link");
});

test("intake: a negative response is saved with a card in mentor-panel, a normal one without", async () => {
  const { mock, send } = setup();
  assert.deepEqual(await send(response({ responseId: "ok-1" })), { id: "ok-1", negative: false, card: false });
  assert.equal(mock.channelMessages(PANEL).length, 0);

  const res = await send(response({ responseId: "bad-1", ratings: { ...good, overall: 1 } }));
  assert.deepEqual(res, { id: "bad-1", negative: true, card: true });
  const [card] = mock.channelMessages(PANEL);
  assert.equal(card.embeds[0].title, "⚠️ Negative feedback");
  const saved = mock.doc("feedback/bad-1");
  assert.equal(saved.cardMessageId, card.id);
  assert.deepEqual([saved.negative, saved.negativeReasons, saved.overall], [true, "Project overall = 1", 1]);
  assert.equal(saved.receivedAt, NOW.replace("Z", ".000Z"));
  const events = mock.docs("events").filter((e) => e.type === "feedback_received");
  assert.deepEqual(events.map((e) => [e.feedbackId, e.negative, e.source]), [["ok-1", false, "feedback"], ["bad-1", true, "feedback"]]);
});

test("intake: wrong secret, invalid response, duplicate, no mentor feedback channel", async () => {
  const { mock, send } = setup();
  assert.deepEqual(await send(response({ secret: "nope" })), { error: "bad secret" });
  assert.match((await send(response({ ratings: {} }))).error, /^Processes: a rating/);
  assert.equal(mock.docs("events").filter((e) => e.type === "feedback_rejected").length, 1);
  assert.equal(mock.docs("feedback").length, 0);

  const bad = response({ responseId: "bad-2", ratings: { ...good, mentor: 1 } });
  await send(bad);
  assert.deepEqual(await send(bad), { id: "bad-2", duplicate: true }, "a resent response keeps the first card");
  assert.equal(mock.channelMessages(PANEL).length, 1);

  const noPanel = setup({ channels: { general: GENERAL } });
  const res = await noPanel.send(response({ responseId: "bad-3", ratings: { ...good, mentor: 1 } }));
  assert.deepEqual([res.negative, res.card, res.cardError], [true, false, "no Mentor feedback channel in Settings → Channels"]);
  assert.ok(noPanel.mock.doc("feedback/bad-3"), "the response is saved without a card");
  assert.equal(noPanel.mock.docs("events").filter((e) => e.type === "feedback_card_failed").length, 1);
});

test("intake: MF_FEEDBACK_SECRET, when set, replaces the tasks secret", async () => {
  const mock = createMockApi();
  const env = { ...mockEnv("http://mock"), MF_FEEDBACK_SECRET: "form-secret" };
  const send = (body) => handleFeedback({ http: httpFor(mock), env, now: new Date(NOW) }, body);
  assert.deepEqual(await send(response()), { error: "bad secret" });
  assert.equal((await send(response({ secret: "form-secret" }))).negative, false);
});

test("form link: the sprint replaces the {sprint} placeholder", () => {
  assert.equal(formLink(FORM, "2026-12-19"), "https://docs.google.com/forms/d/e/abc/viewform?usp=pp_url&entry.1=2026-12-19");
  assert.equal(formLink("https://forms.gle/x?entry.5={sprint}", "Sprint 4"), "https://forms.gle/x?entry.5=Sprint%204");
  assert.equal(formLink("https://forms.gle/x", "2026-12-19"), "https://forms.gle/x", "a link without the placeholder stays as it is");
});

test("mailing: on the sprint end date from 10:00, once; a missed day is caught up the next day", async () => {
  const { mock, tick } = setup();
  assert.deepEqual(await tick("2026-12-18T09:00:00Z"), { skipped: "not the sprint end (2026-12-19)" });
  assert.deepEqual(await tick("2026-12-19T07:59:00Z"), { skipped: "waiting for 10:00" });
  const sent = await tick("2026-12-19T08:00:00Z");
  assert.equal(sent.sent, true);
  const [msg] = mock.channelMessages(GENERAL);
  assert.equal(msg.embeds[0].title, "📝 Sprint feedback");
  assert.match(msg.embeds[0].description, /ending \*\*2026-12-19\*\*/);
  assert.equal(msg.components[0].components[0].url, FORM.replace("%7Bsprint%7D", "2026-12-19"));
  assert.deepEqual(await tick("2026-12-19T09:00:00Z"), { skipped: "already sent" });
  assert.equal(mock.doc("feedback_mailings/2026-12-19").by, "schedule");
  assert.equal(mock.docs("events").filter((e) => e.type === "feedback_form_sent").length, 1);

  const late = setup();
  assert.equal((await late.tick("2026-12-20T15:00:00Z")).sent, true, "the next day catches up");
  assert.deepEqual(await setup().tick("2026-12-21T08:00:00Z"), { skipped: "not the sprint end (2026-12-19)" });
});

test("mailing: nothing without a date, a form link or the General channel", async () => {
  assert.deepEqual(await setup({ feedback: { formUrl: FORM } }).tick(), { skipped: "no sprint end date" });
  assert.match((await setup({ feedback: { sprintEndDate: "2026-12-19" } }).tick()).error, /Google Form link is not set/);
  assert.match((await setup({ channels: {} }).tick()).error, /General channel is not set/);
});
