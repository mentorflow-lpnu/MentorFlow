// End-to-end: real n8n with all workflows; Firestore, Discord and GitHub are served by the in-memory mock.
// Run: npm run e2e   (N8N_BIN / N8N_NODE override the n8n binary and Node 24; by default n8n from node_modules)
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import crypto from "node:crypto";
import assert from "node:assert/strict";
import { ROOT } from "../../scripts/n8n.mjs";
import { toFirestoreFields } from "../../services/common/src/firestore.js";
import { addDays, localDate, zonedToUtc } from "../../services/common/src/time.js";
import { createMockApi, ghIssue, ghPr, mockEnv, serve } from "../support/mock-api.mjs";

const N8N = process.env.N8N_BIN ?? [join(ROOT, "node_modules/n8n/bin/n8n"), "D:/projects/university/itrp/lab2/node_modules/n8n/bin/n8n"].find(existsSync);
const NODE = process.env.N8N_NODE ?? "D:/tools/runtimes/nvm/v24.21.0/node.exe";
const PORT = 5698, MOCK_PORT = 5799;
const HOOKS = `http://localhost:${PORT}/webhook/mentorflow`;
const DATA = join(ROOT, ".n8n-e2e");
const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");

const env = {
  ...process.env,
  ...mockEnv(`http://localhost:${MOCK_PORT}`),
  DISCORD_BOT_PUBLIC_KEY: publicKey.export({ format: "der", type: "spki" }).subarray(12).toString("hex"),
  MF_INTERNAL_URL: `http://localhost:${PORT}/webhook`,
  MF_ALLOW_NOW: "true",
  MF_PUBLIC_URL: `http://localhost:${PORT}`,
  MENTOR_ROLE_ID: "800",
  N8N_USER_FOLDER: DATA,
  N8N_PORT: String(PORT),
  N8N_RUNNERS_BROKER_PORT: "5697",
  N8N_DIAGNOSTICS_ENABLED: "false",
  N8N_EXPRESSION_ENGINE: "legacy",
  N8N_BLOCK_ENV_ACCESS_IN_NODE: "false",
  NODE_FUNCTION_ALLOW_BUILTIN: "crypto",
  GENERIC_TIMEZONE: "Europe/Kyiv",
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(check, what, ms = 20000) {
  for (const t = Date.now(); Date.now() - t < ms; await sleep(300)) {
    const v = await check();
    if (v) return v;
  }
  throw new Error(`timed out waiting for: ${what}`);
}
function cli(...args) {
  const r = spawnSync(NODE, [N8N, ...args], { env, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`n8n ${args.join(" ")}\n${r.stdout}\n${r.stderr}`);
}
const post = (path, body, headers = {}) =>
  fetch(`${HOOKS}/${path}`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
const internal = { "X-MentorFlow-Secret": env.MF_INTERNAL_SECRET };
function discordCall(body, { badSignature = false } = {}) {
  const raw = JSON.stringify(body), ts = String(Math.floor(Date.now() / 1000));
  const sig = badSignature ? "00".repeat(64) : crypto.sign(null, Buffer.from(ts + raw), privateKey).toString("hex");
  return fetch(`${HOOKS}/discord`, { method: "POST", body: raw, headers: { "Content-Type": "application/json", "X-Signature-Ed25519": sig, "X-Signature-Timestamp": ts } });
}

const mock = createMockApi();
mock.state.issues.set("mentorflow-lpnu/MentorFlow#17", ghIssue());
mock.state.prs.set("mentorflow-lpnu/MentorFlow#42", ghPr());
mock.state.docs.set("settings/main", toFirestoreFields({
  channels: { prReview: "555", meetings: "777" },
  pr: { labelRoles: { dev: "900" }, defaultRoleIds: ["902"] },
}));
mock.state.docs.set("meetings/daily", toFirestoreFields({
  active: true, type: "weekly", title: "Daily", zoomUrl: "https://zoom.us/j/1", startDate: "2026-11-01",
  slots: [{ weekday: "mon", time: "15:00", roleIds: ["800", "900"], userIds: [] }],
}));
const CARD = "mentorflow-lpnu__mentorflow__issue-17";
const OCC = "daily_2026-11-23_1500";

rmSync(DATA, { recursive: true, force: true });
spawnSync(process.execPath, [join(ROOT, "scripts/build-workflows.mjs"), join(DATA, "workflows")], { stdio: "inherit" });
const server = await serve(mock, MOCK_PORT);
for (const f of readdirSync(join(DATA, "workflows"))) {
  cli("import:workflow", `--input=${join(DATA, "workflows", f)}`);
  cli("publish:workflow", `--id=${f.replace(/\.json$/, "")}`);
}
const n8n = spawn(NODE, [N8N, "start"], { env, stdio: ["ignore", "pipe", "pipe"] });
let n8nOut = "";
n8n.stdout.on("data", (d) => (n8nOut += d));
n8n.stderr.on("data", (d) => (n8nOut += d));

let failed = false;
try {
  await waitFor(() => discordCall({ type: 1 }).then((r) => r.text()).then((t) => t === '{"type":1}', () => false), "n8n webhooks", 120000);

  assert.deepEqual(await (await discordCall({ type: 1 })).json(), { type: 1 });
  assert.equal((await discordCall({ type: 1 }, { badSignature: true })).status, 401);
  const notYet = await (await discordCall({ type: 3, data: { custom_id: "fb:open" } })).json();
  assert.match(notYet.data.content, /not available yet/);
  console.log("✔ R1 router: PING, bad signature → 401, missing owner workflow → ephemeral");

  await post("tasks", { secret: env.MF_TASKS_SECRET, sheet: "Sprint 3", row: 12, title: "Login page", taskUrl: "https://github.com/mentorflow-lpnu/MentorFlow/issues/17", status: "Ready for Review", previousStatus: "In Progress" });
  const card = await waitFor(() => mock.channelMessages("555")[0], "PR card");
  assert.match(card.content, /^<@&900> \*\*octocat\*\* opened a PR for review/);
  assert.deepEqual(card.components[0].components.map((c) => c.label), ["Open task", "Resend", "Open PR"]);
  console.log("✔ R3–R5 tasks sheet event → PR card with the label role mention");

  const later = new Date(Date.now() + 13 * 36e5).toISOString();
  await post("pr/check", { now: later }, internal);
  await waitFor(() => mock.state.messages.get(card.id)?.components[0].components[1].disabled === false, "Resend enabled after 12 h");
  mock.state.prs.set("mentorflow-lpnu/MentorFlow#42", ghPr({ reviewDecision: "CHANGES_REQUESTED" }));
  await post("pr/check", { now: later }, internal);
  await waitFor(() => mock.state.messages.get(card.id)?.reactions.includes("🔁"), "changes requested reaction");
  mock.state.prs.set("mentorflow-lpnu/MentorFlow#42", ghPr());
  await post("pr/check", { now: later }, internal);
  await waitFor(() => mock.state.messages.get(card.id)?.reactions.length === 0, "reaction removed");
  console.log("✔ R6 state check: Resend after 12 h, reactions follow the PR");

  // a 13-hour-old card enables Resend; the click goes through the router
  mock.state.docs.get(`pr_cards/${CARD}`).publishedAt = { timestampValue: new Date(Date.now() - 13 * 36e5).toISOString() };
  const deferred = await (await discordCall({ type: 3, token: "tok-1", data: { custom_id: `pr:resend:${CARD}` }, member: { user: { id: "7", username: "x" } } })).json();
  assert.equal(deferred.type, 5);
  await waitFor(() => mock.state.originalResponses.find((r) => r.token === "tok-1"), "deferred reply edited");
  assert.equal(mock.state.originalResponses.find((r) => r.token === "tok-1").content, "Resent ✅");
  assert.equal(mock.state.messages.has(card.id), false, "old card deleted");
  assert.equal(mock.channelMessages("555").length, 1);
  console.log("✔ R7 Resend through the router: deferred reply, new card, old card deleted");

  const member = (id, nick) => ({ member: { nick, user: { id, username: `u${id}` } } });
  await post("reminders/tick", { now: "2026-11-23T12:30:00Z" }, internal);
  const r30 = await waitFor(() => mock.channelMessages("777")[0], "30-minute reminder");
  assert.equal(r30.content, "<@&800> <@&900>! Meeting starts in about 30 minutes");
  const modal = await (await discordCall({ type: 3, data: { custom_id: `mt:absent:${OCC}` }, ...member("111", "Olena") })).json();
  assert.equal(modal.type, 9);
  const saved = await (await discordCall({ type: 5, data: { custom_id: `mt:absentform:${OCC}`, components: [{ type: 1, components: [{ type: 4, custom_id: "status", value: "sick, PR #42 waits for review" }] }] }, ...member("111", "Olena") })).json();
  assert.match(saved.data.content, /Saved/);
  await post("reminders/tick", { now: "2026-11-23T12:55:00Z" }, internal);
  await waitFor(() => mock.channelMessages("777")[1], "5-minute reminder");
  const prefilled = await (await discordCall({ type: 3, data: { custom_id: `mt:absent:${OCC}` }, ...member("111", "Olena") })).json();
  assert.equal(prefilled.data.components[0].components[0].value, "sick, PR #42 waits for review");
  await post("reminders/tick", { now: "2026-11-23T13:00:00Z" }, internal);
  const start = await waitFor(() => mock.channelMessages("777")[2], "meeting start");
  assert.equal(start.content, "**Meeting started. Absent today (1):**\n<@111> — sick, PR #42 waits for review");
  const seen = await (await discordCall({ type: 3, data: { custom_id: `mt:seen:${OCC}` }, message: start, ...member("800", "Mentor") })).json();
  assert.match(seen.data.content, /Seen by <@800>$/);
  console.log("✔ R8–R10 reminders 30/5 min, absence status via modal, start summary, OK");

  // analytics reads everything written above; the mock has no member list, so attendance uses the fallback
  const refreshed = await (await post("analytics/refresh", { now: "2026-11-24T09:00:00Z" }, internal)).status;
  assert.equal(refreshed, 200);
  const day = await waitFor(() => mock.doc("analytics_daily/2026-11-23"), "analytics_daily");
  assert.deepEqual([day.meetingsHeld, day.absent], [1, 1]);
  assert.equal(mock.doc(`analytics_meetings/${OCC}`).remindersSent, 2);
  assert.ok(mock.doc("analytics_summary/current").updatedAt, "summary written");
  console.log("✔ analytics refresh: daily, meeting and summary documents from real events");

  // mentor panel through the router: create a week, the scheduler reminds about it, cancel one meeting, change a setting
  const mentor = { member: { user: { id: "800", username: "mentor" }, roles: ["800"], permissions: "0" }, guild_id: "g1" };
  const inMenu = { message: { id: "menu", flags: 64 } };
  const panel = async (body) => (await discordCall({ ...body, ...mentor })).json();
  const click = (id, data = {}) => panel({ type: 3, ...inMenu, data: { custom_id: id, component_type: 2, ...data } });
  const choose = (id, values) => click(id, { component_type: 3, values });
  const form = (id, fields) => panel({ type: 5, ...inMenu, data: { custom_id: id, components: Object.entries(fields).map(([k, v]) => ({ type: 1, components: [{ type: 4, custom_id: k, value: v }] })) } });

  const refused = await (await discordCall({ type: 2, data: { name: "mentor" }, member: { user: { id: "5", username: "s" }, roles: [] }, guild_id: "g1" })).json();
  assert.match(refused.data.content, /No access/);
  const home = await panel({ type: 2, data: { name: "mentor" } });
  assert.equal(home.data.flags, 64);
  assert.equal(home.data.embeds[0].title, "Mentor panel");
  console.log("✔ N2 /mentor: the menu for the mentor only, others get No access");

  const tz = "Europe/Kyiv", tomorrow = addDays(localDate(new Date(), tz).iso, 1);
  const weekday = localDate(new Date(`${tomorrow}T12:00:00Z`), tz).weekday;
  assert.equal((await click("menu:mt:type:weekly")).type, 9);
  await form("menu:mt:details", { title: "Panel daily", zoom: "https://zoom.us/j/7", reminders: "30, 5", end: "" });
  await choose("menu:mt:days", [weekday]);
  await click("menu:mt:roles", { component_type: 6, values: ["900"] });
  await form("menu:mt:whenform", { time: "12:00", people: "" });
  const savedScreen = await click("menu:mt:save");
  assert.match(savedScreen.data.embeds[0].title, /Meeting saved/);
  const created = mock.docs("meetings").find((m) => m.title === "Panel daily");
  assert.deepEqual(created.slots, [{ weekday, time: "12:00", roleIds: ["900"], userIds: [] }]);
  assert.match((await click("menu:mt:up")).data.embeds[0].description, /Panel daily/);

  const startsAt = zonedToUtc(tomorrow, "12:00", tz);
  await post("reminders/tick", { now: new Date(+startsAt - 30 * 60000).toISOString() }, internal);
  const panelReminder = await waitFor(() => mock.channelMessages("777").find((m) => m.embeds?.[0]?.title === "Panel daily"), "reminder for the panel meeting");
  assert.equal(panelReminder.content, "<@&900>! Meeting starts in about 30 minutes");
  console.log("✔ N4 weekly meeting created in the panel → the scheduler posts its reminder");

  const dates = await click(`menu:mt:one:cancel:${created.id}`);
  assert.equal(dates.data.components[0].components[0].options[0].value, tomorrow);
  await click(`menu:mt:killone:${created.id}:${tomorrow}`);
  assert.equal(mock.doc(`meeting_exceptions/${created.id}_${tomorrow}`).action, "cancel");
  assert.ok(mock.channelMessages("777").some((m) => /\*\*Panel daily\*\* on .* is cancelled\.$/.test(m.content)));
  await post("reminders/tick", { now: new Date(+startsAt - 5 * 60000).toISOString() }, internal);
  await sleep(1000);
  assert.equal(mock.channelMessages("777").filter((m) => m.embeds?.[0]?.title === "Panel daily").length, 1, "no 5-minute reminder after the cancel");
  console.log("✔ N5 cancel one meeting: exception, message to participants, no more reminders");

  const settingsScreen = await form("menu:set:mtsave", { reminders: "15, 5", timezone: "Europe/Kyiv" });
  assert.match(settingsScreen.data.embeds[0].fields[2].value, /15, 5 min/);
  assert.deepEqual(mock.doc("settings/main").meetings, { reminders: [15, 5], timezone: "Europe/Kyiv" });
  console.log("✔ N9 settings: default reminders changed in settings/main");

  for (const id of ["menu:home", "menu:mt", "menu:mt:new", "menu:tpl", "menu:ann", "menu:set", "menu:set:ch", "menu:set:pr", "menu:acc"]) {
    const res = await click(id);
    assert.equal(res.type, 7, id);
    assert.doesNotMatch(res.data.embeds[0].title, /Something went wrong|Nothing to continue/, id);
  }
  await click("menu:tpl:seed");
  assert.equal(mock.docs("templates").length, 4);
  await choose("menu:acc:add", ["555"]);
  assert.ok(mock.doc("access/555"));
  await choose("menu:ann:chan", ["778"]);
  await form("menu:ann:textform", { text: "Panel e2e announcement" });
  await click("menu:ann:send");
  assert.ok(mock.channelMessages("778").some((m) => m.content === "Panel e2e announcement"), "posted to General");
  console.log("✔ N3, N7, N8, N10 every section opens; templates, access and an announcement are saved");

  // feedback: the form's Apps Script posts a response; a very negative one gets a card; the form goes to General on the sprint end
  await form("menu:set:fbsave", { form: "https://forms.gle/x?entry.1={sprint}", dashboard: "https://grafana.example/d/fb", average: "2", sprint: "2026-12-19" });
  await choose("menu:set:chsel:mentorPanel", ["701"]);
  await choose("menu:set:chsel:general", ["778"]);
  const ratings = { processes: 4, architecture: 4, taskInterest: 4, growth: 4, team: 4, mentor: 4, overall: 4 };
  const respond = (id, over = {}) => post("feedback", {
    secret: env.MF_TASKS_SECRET, responseId: id, submittedAt: new Date().toISOString(), project: "MentorFlow", role: "QA",
    sprint: "2026-12-19", ratings, difficulty: "ok", nps: "8", answers: {}, consent: "no", contact: "", ...over,
  });
  const normal = await respond("e2e-ok");
  assert.equal(normal.status, 200);
  assert.deepEqual(await normal.json(), { id: "e2e-ok", negative: false, card: false });
  assert.deepEqual(await (await respond("e2e-bad", { ratings: { ...ratings, mentor: 1 }, answers: { improveProcesses: "More reviews" } })).json(), { id: "e2e-bad", negative: true, card: true });
  const [fbCard] = mock.channelMessages("701");
  assert.equal(fbCard.embeds[0].title, "⚠️ Negative feedback");
  assert.equal(fbCard.components[0].components[0].url, "https://grafana.example/d/fb");
  assert.equal(mock.doc("feedback/e2e-bad").cardMessageId, fbCard.id);
  assert.deepEqual(await (await respond("e2e-bad")).json(), { id: "e2e-bad", duplicate: true });
  assert.equal((await respond("e2e-x", { secret: "nope" })).status, 403);
  assert.equal(mock.channelMessages("701").length, 1);
  console.log("✔ B4–B5 form response → feedback document; a very negative one → card in mentor-panel, once");

  await post("feedback/tick", { now: "2026-12-19T08:00:00Z" }, internal);
  const formMsg = await waitFor(() => mock.channelMessages("778").find((m) => m.embeds?.[0]?.title === "📝 Sprint feedback"), "feedback form in General");
  assert.equal(formMsg.components[0].components[0].url, "https://forms.gle/x?entry.1=2026-12-19");
  assert.equal(mock.doc("feedback_mailings/2026-12-19").by, "schedule");
  console.log("✔ B6 the form link with the sprint is posted to General on the sprint end date");

  // calendar export: the role picker in the menu gives a link; the link serves the role's .ics
  assert.equal((await click("cal:open")).data.embeds[0].title, "🗓 Calendar export");
  const calScreen = await click("cal:role", { component_type: 6, values: ["900"], resolved: { roles: { 900: { id: "900", name: "developers" } } } });
  const calUrl = /```\n(\S+)\n```/.exec(calScreen.data.embeds[0].description)[1];
  assert.match(calUrl, /^http:\/\/localhost:\d+\/webhook\/mentorflow\/calendar\?id=900&key=/);
  const ics = await fetch(calUrl);
  assert.equal(ics.status, 200);
  assert.match(ics.headers.get("content-type"), /^text\/calendar/);
  assert.match(ics.headers.get("content-disposition"), /attachment; filename="mentorflow-developers\.ics"/);
  const icsText = await ics.text();
  assert.match(icsText, /^BEGIN:VCALENDAR\r\n/);
  assert.match(icsText, /SUMMARY:Daily\r\n/, "the weekly Daily of role 900");
  assert.equal((await fetch(calUrl.replace(/key=[^&]+/, "key=wrong"))).status, 403);
  console.log("✔ B9 calendar export: role link from the menu, .ics with the role's meetings, wrong key → 403");

  console.log("\nE2E PASSED");
} catch (e) {
  failed = true;
  console.error("✘", e.message);
  console.error("--- mock requests ---\n" + mock.state.log.slice(-25).map((l) => `${l.method} ${l.path}`).join("\n"));
  console.error("--- n8n (tail) ---\n" + n8nOut.split("\n").filter((l) => !/deprecat|^ - /i.test(l)).slice(-40).join("\n"));
} finally {
  n8n.kill();
  server.close();
}
process.exit(failed ? 1 : 0);
