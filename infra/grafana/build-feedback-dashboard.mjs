// Builds dashboards/mentorflow-feedback.json — the mentor's feedback dashboard (feature 3).
// Run: npm run grafana:build. Panels read the analytics_feedback_* collections written by
// services/analytics/src/feedback-aggregate.js (see docs/schema/analytics.md#feedback).
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DS = { type: "pgollangi-firestore-datasource", uid: "mentorflow-firestore" };
const panels = [];
let nextId = 1;

const CRITERIA = { processes: "Processes", architecture: "Architecture", taskInterest: "Task interest", growth: "Growth", team: "Team", mentor: "Mentor", overall: "Project overall" };
const RATING_STEPS = [{ color: "red", value: null }, { color: "orange", value: 2.5 }, { color: "yellow", value: 3.5 }, { color: "green", value: 4.2 }];

// FireQL returns a reserved word such as `comment` as a column named with backticks
const names = (map) => Object.entries(map).flatMap(([field, displayName]) => [field, `\`${field}\``].map((name) => ({
  matcher: { id: "byName", options: name },
  properties: [{ id: "displayName", value: displayName }],
})));
const width = (field, px) => ({ matcher: { id: "byName", options: field }, properties: [{ id: "custom.width", value: px }] });
const hide = (...fields) => fields.map((f) => ({ matcher: { id: "byName", options: f }, properties: [{ id: "custom.hidden", value: true }] }));
const ratingCells = (...fields) => fields.map((f) => ({
  matcher: { id: "byName", options: f },
  properties: [
    { id: "custom.cellOptions", value: { type: "color-background", mode: "basic" } },
    { id: "thresholds", value: { mode: "absolute", steps: RATING_STEPS } },
    { id: "decimals", value: 2 },
  ],
}));

function panel(type, title, [x, y, w, h], query, extra = {}) {
  panels.push({
    id: nextId++, type, title, datasource: DS, gridPos: { x, y, w, h },
    targets: [{ refId: "A", datasource: DS, query }],
    ...extra,
  });
}
const row = (title, y) => panels.push({ id: nextId++, type: "row", title, collapsed: false, gridPos: { x: 0, y, w: 24, h: 1 }, panels: [] });

function stat(title, x, w, field, { unit = "none", decimals = 0, steps, description, min, max } = {}) {
  panel("stat", title, [x, 1, w, 4], `select ${field} from analytics_feedback_summary`, {
    description,
    fieldConfig: { defaults: { unit, decimals, min, max, thresholds: { mode: "absolute", steps: steps ?? [{ color: "blue", value: null }] } }, overrides: [] },
    options: { reduceOptions: { calcs: ["lastNotNull"], fields: `/^${field}$/`, values: false }, colorMode: "background", graphMode: "none", textMode: "value", justifyMode: "center" },
  });
}

const table = (overrides, extra = {}) => ({
  fieldConfig: { defaults: { custom: { align: "left", cellOptions: { type: "auto" }, inspect: true } }, overrides },
  options: { showHeader: true, cellHeight: "sm", footer: { show: false } },
  ...extra,
});

// ---------- Summary ----------
row("Summary", 0);
stat("Responses", 0, 4, "responses");
stat("Anonymous", 4, 4, "anonymousPct", { unit: "percent", description: "Responses without a name and a contact" });
stat("Average rating", 8, 4, "average", { decimals: 2, min: 1, max: 5, steps: RATING_STEPS, description: "Average of the seven 1–5 ratings over every response" });
stat("NPS", 12, 4, "nps", {
  min: -100, max: 100,
  description: "Would you recommend such a project: % of 9–10 minus % of 0–6 (−100…100)",
  steps: [{ color: "red", value: null }, { color: "orange", value: 0 }, { color: "green", value: 30 }],
});
stat("Negative", 16, 4, "negative", { description: "Very negative responses (a card went to mentor-panel)", steps: [{ color: "green", value: null }, { color: "red", value: 1 }] });
panel("piechart", "Task difficulty", [20, 1, 4, 8], "select difficultyEasy, difficultyOk, difficultyHard from analytics_feedback_summary", {
  fieldConfig: { defaults: { unit: "none" }, overrides: [
    ...names({ difficultyEasy: "too easy", difficultyOk: "just right", difficultyHard: "too hard" }),
    { matcher: { id: "byName", options: "difficultyEasy" }, properties: [{ id: "color", value: { mode: "fixed", fixedColor: "blue" } }] },
    { matcher: { id: "byName", options: "difficultyOk" }, properties: [{ id: "color", value: { mode: "fixed", fixedColor: "green" } }] },
    { matcher: { id: "byName", options: "difficultyHard" }, properties: [{ id: "color", value: { mode: "fixed", fixedColor: "red" } }] },
  ] },
  options: { reduceOptions: { calcs: ["lastNotNull"], fields: "", values: false }, pieType: "donut", displayLabels: ["percent"], legend: { displayMode: "list", placement: "bottom", showLegend: true } },
});
panel("table", "Last response · refreshed", [0, 5, 20, 4], "select lastResponseAt, updatedAt, npsAnswers from analytics_feedback_summary", table(
  names({ lastResponseAt: "Last response", updatedAt: "Analytics refreshed at", npsAnswers: "Answered the NPS question" }),
));

// ---------- By criterion ----------
row("By criterion", 9);
panel("barchart", "Average per criterion", [0, 10, 10, 10], "select criterion, average from analytics_feedback_criteria order by position", {
  fieldConfig: { defaults: { min: 0, max: 5, decimals: 2, color: { mode: "thresholds" }, thresholds: { mode: "absolute", steps: RATING_STEPS } }, overrides: names({ average: "Average" }) },
  options: { orientation: "horizontal", xField: "criterion", showValue: "always", legend: { showLegend: false }, colorByField: "average" },
});
panel("table", "Ratings 1–5 per criterion", [10, 10, 14, 10], "select criterion, n1, n2, n3, n4, n5, average, position from analytics_feedback_criteria order by position", table([
  ...names({ criterion: "Criterion", n1: "1", n2: "2", n3: "3", n4: "4", n5: "5", average: "Average" }),
  ...ratingCells("average"),
  ...hide("position"),
  ...["n1", "n2"].map((f) => ({ matcher: { id: "byName", options: f }, properties: [
    { id: "custom.cellOptions", value: { type: "color-text" } },
    { id: "thresholds", value: { mode: "absolute", steps: [{ color: "text", value: null }, { color: "red", value: 1 }] } },
  ] })),
]));

// ---------- Trend and roles ----------
row("Trend by sprint and by role", 20);
panel("timeseries", "Average rating and NPS by sprint", [0, 21, 12, 9], "select day, average, nps from analytics_feedback_sprints order by day", {
  fieldConfig: {
    defaults: { custom: { drawStyle: "line", lineWidth: 2, pointSize: 8, showPoints: "always", spanNulls: true } },
    overrides: [
      ...names({ average: "Average rating", nps: "NPS" }),
      { matcher: { id: "byName", options: "average" }, properties: [{ id: "min", value: 1 }, { id: "max", value: 5 }, { id: "decimals", value: 2 }] },
      { matcher: { id: "byName", options: "nps" }, properties: [{ id: "custom.axisPlacement", value: "right" }, { id: "min", value: -100 }, { id: "max", value: 100 }] },
    ],
  },
  options: { legend: { displayMode: "list", placement: "bottom", showLegend: true }, tooltip: { mode: "multi", sort: "none" } },
});
const criteriaFields = Object.keys(CRITERIA).join(", ");
panel("table", "Sprints", [12, 21, 12, 9], `select sprint, responses, average, nps, negative, ${criteriaFields} from analytics_feedback_sprints order by day desc`, table([
  ...names({ sprint: "Sprint (end)", responses: "Responses", average: "Average", nps: "NPS", negative: "Negative", ...CRITERIA }),
  ...ratingCells("average", ...Object.keys(CRITERIA)),
]));
panel("table", "By role", [0, 30, 24, 7], `select role, responses, average, ${criteriaFields} from analytics_feedback_roles order by role`, table([
  ...names({ role: "Role", responses: "Responses", average: "Average", ...CRITERIA }),
  ...ratingCells("average", ...Object.keys(CRITERIA)),
]));

// ---------- Responses ----------
row("Responses", 37);
panel("table", "Negative feedback", [0, 38, 24, 8],
  "select submittedAt, sprint, role, name, average, reasons, improveProject, improveProcesses, comment from analytics_feedback_negative order by submittedAt desc", table([
    ...names({ submittedAt: "Submitted", sprint: "Sprint", role: "Role", name: "From", average: "Average", reasons: "Why negative", improveProject: "Improve in the project", improveProcesses: "Improve in the processes", comment: "Comment" }),
    ...ratingCells("average"),
    width("submittedAt", 150), width("sprint", 100), width("role", 90), width("average", 80),
  ]));
panel("table", "What to improve: latest open answers", [0, 46, 24, 10],
  "select submittedAt, sprint, role, improveProject, improveProcesses, ideas, liked, comment from analytics_feedback_answers order by submittedAt desc", table([
    ...names({ submittedAt: "Submitted", sprint: "Sprint", role: "Role", improveProject: "Improve in the project", improveProcesses: "Improve in the processes", ideas: "Ideas", liked: "Liked most", comment: "Comment" }),
    width("submittedAt", 150), width("sprint", 100), width("role", 90),
  ]));
panel("table", "Contacts: agreed to be contacted", [0, 56, 24, 6],
  "select submittedAt, name, role, consent, contact from analytics_feedback_contacts order by submittedAt desc", table([
    ...names({ submittedAt: "Submitted", name: "Name", role: "Role", consent: "Agreed to", contact: "Contact" }),
    { matcher: { id: "byName", options: "consent" }, properties: [{ id: "mappings", value: [{ type: "value", options: {
      discuss: { text: "discuss the feedback" }, offers: { text: "offers" }, both: { text: "both" },
    } }] }] },
  ]));

const dashboard = {
  uid: "mentorflow-feedback",
  title: "MentorFlow · Feedback",
  description: "Sprint feedback from the Google Form: ratings, NPS, difficulty, trend, negative responses, open answers, contacts. Data: services/analytics, refreshed hourly.",
  tags: ["mentorflow", "firestore", "feedback"],
  timezone: "Europe/Kyiv",
  schemaVersion: 39,
  version: 1,
  editable: true,
  refresh: "15m",
  // a sprint is plotted at its end date, which can be up to two weeks ahead
  time: { from: "now-90d", to: "now+14d" },
  templating: { list: [] },
  links: [{ title: "Analytics", type: "link", url: "/d/mentorflow-analytics", icon: "dashboard" }],
  panels,
};

const out = join(dirname(fileURLToPath(import.meta.url)), "dashboards", "mentorflow-feedback.json");
writeFileSync(out, JSON.stringify(dashboard, null, 2) + "\n");
console.log(`wrote ${out}: ${panels.filter((p) => p.type !== "row").length} panels`);
