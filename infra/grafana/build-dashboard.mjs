// Builds dashboards/mentorflow-analytics.json. Run: node infra/grafana/build-dashboard.mjs
// Data source: the Firestore plugin (pgollangi-firestore-datasource, FireQL queries).
// FireQL has no GROUP BY, COUNT or Grafana time macros, so every panel reads the
// pre-aggregated analytics_* collections written by services/analytics (see docs/schema/analytics.md).
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DS = { type: "pgollangi-firestore-datasource", uid: "mentorflow-firestore" };
const panels = [];
let nextId = 1;

const names = (map) => Object.entries(map).map(([field, displayName]) => ({
  matcher: { id: "byName", options: field },
  properties: [{ id: "displayName", value: displayName }],
}));
const hide = (...fields) => fields.map((f) => ({
  matcher: { id: "byName", options: f },
  properties: [{ id: "custom.hidden", value: true }, { id: "custom.hideFrom", value: { viz: true, legend: true, tooltip: true } }],
}));

function panel(type, title, [x, y, w, h], query, extra = {}) {
  panels.push({
    id: nextId++, type, title, datasource: DS,
    gridPos: { x, y, w, h },
    targets: [{ refId: "A", datasource: DS, query }],
    ...extra,
  });
}

function stat(title, x, field, { unit = "none", thresholds, description } = {}) {
  panel("stat", title, [x, 1, 4, 4], `select ${field} from analytics_summary`, {
    description,
    fieldConfig: {
      defaults: { unit, decimals: 0, thresholds: { mode: "absolute", steps: thresholds ?? [{ color: "blue", value: null }] } },
      overrides: [],
    },
    options: {
      reduceOptions: { calcs: ["lastNotNull"], fields: `/^${field}$/`, values: false },
      colorMode: "background", graphMode: "none", textMode: "value", justifyMode: "center",
    },
  });
}

const row = (title, y) => panels.push({ id: nextId++, type: "row", title, collapsed: false, gridPos: { x: 0, y, w: 24, h: 1 }, panels: [] });
const legend = { displayMode: "list", placement: "bottom", showLegend: true };
const tooltip = { mode: "multi", sort: "none" };

// ---------- Last 7 days ----------
row("Last 7 days", 0);
stat("PRs published", 0, "prPublished7d");
stat("PRs merged", 4, "prMerged7d", { thresholds: [{ color: "green", value: null }] });
stat("Average review wait", 8, "reviewWaitAvgMin7d", {
  unit: "m",
  description: "From publishing the PR card to the first review (approve, changes requested or merge)",
  thresholds: [{ color: "green", value: null }, { color: "orange", value: 480 }, { color: "red", value: 1440 }],
});
stat("Meeting attendance", 12, "attendancePct7d", {
  unit: "percent",
  description: "Expected participants minus \"I can't attend today\" statuses",
  thresholds: [{ color: "red", value: null }, { color: "orange", value: 60 }, { color: "green", value: 80 }],
});
stat("Waiting for review now", 16, "waitingNow", {
  thresholds: [{ color: "green", value: null }, { color: "orange", value: 3 }, { color: "red", value: 6 }],
});
stat("Active people", 20, "activePeople7d", { description: "PR authors and members who attended a meeting" });

// ---------- Pull requests ----------
row("Pull requests", 5);
panel("timeseries", "PRs per day: opened and closed", [0, 6, 12, 9],
  "select day, prPublished, prMerged, prClosed, prChangesRequested from analytics_daily order by day", {
    fieldConfig: {
      defaults: { decimals: 0, custom: { drawStyle: "bars", fillOpacity: 70, lineWidth: 1, stacking: { mode: "none" } } },
      overrides: names({ prPublished: "Published for review", prMerged: "Merged", prClosed: "Closed without merge", prChangesRequested: "Changes requested" }),
    },
    options: { legend, tooltip },
  });

panel("timeseries", "Review wait per day", [12, 6, 12, 9],
  "select day, reviewWaitAvgMin, reviewWaitMaxMin, reviewsCount from analytics_daily order by day", {
    description: "Days without reviews are hidden. Red zone: longer than 24 hours.",
    transformations: [{
      id: "filterByValue",
      options: { type: "include", match: "all", filters: [{ fieldName: "reviewsCount", config: { id: "greater", options: { value: 0 } } }] },
    }],
    fieldConfig: {
      defaults: {
        unit: "m", decimals: 0,
        custom: { drawStyle: "line", lineWidth: 2, fillOpacity: 10, showPoints: "always", spanNulls: true, thresholdsStyle: { mode: "line+area" } },
        thresholds: { mode: "absolute", steps: [{ color: "transparent", value: null }, { color: "red", value: 1440 }] },
      },
      overrides: [...names({ reviewWaitAvgMin: "Average", reviewWaitMaxMin: "Longest" }), ...hide("reviewsCount")],
    },
    options: { legend, tooltip },
  });

panel("table", "Waiting for review", [0, 15, 24, 7],
  "select title, author, task, waitingHours, resendCount, overdue, url from analytics_queue order by waitingHours desc", {
    fieldConfig: {
      defaults: { custom: { align: "auto", cellOptions: { type: "auto" } } },
      overrides: [
        ...names({ title: "PR", author: "Author", task: "Task", waitingHours: "Waiting, h", resendCount: "Resent", overdue: "Resend available" }),
        { matcher: { id: "byName", options: "waitingHours" }, properties: [
          { id: "custom.cellOptions", value: { type: "color-text" } },
          { id: "thresholds", value: { mode: "absolute", steps: [{ color: "green", value: null }, { color: "orange", value: 8 }, { color: "red", value: 24 }] } },
        ] },
        { matcher: { id: "byName", options: "title" }, properties: [{ id: "links", value: [{ title: "Open PR", url: "${__data.fields.url}", targetBlank: true }] }] },
        ...hide("url"),
      ],
    },
    options: { showHeader: true, cellHeight: "sm" },
  });

// ---------- Meetings ----------
row("Meetings", 22);
panel("timeseries", "Attendance per meeting", [0, 23, 12, 9],
  "select startsAt, attendancePct from analytics_meetings order by startsAt", {
    fieldConfig: {
      defaults: { unit: "percent", min: 0, max: 100, custom: { drawStyle: "bars", fillOpacity: 80, lineWidth: 1 },
        color: { mode: "thresholds" },
        thresholds: { mode: "absolute", steps: [{ color: "red", value: null }, { color: "orange", value: 60 }, { color: "green", value: 80 }] } },
      overrides: names({ attendancePct: "Attendance" }),
    },
    options: { legend: { ...legend, showLegend: false }, tooltip },
  });

panel("table", "Meetings (last 5 weeks)", [12, 23, 12, 9],
  "select startsAt, title, expected, present, absent, attendancePct, remindersSent from analytics_meetings order by startsAt desc", {
    fieldConfig: {
      defaults: { custom: { align: "auto", cellOptions: { type: "auto" } } },
      overrides: [
        ...names({ startsAt: "Start", title: "Meeting", expected: "Expected", present: "Present", absent: "Absent", attendancePct: "Attendance", remindersSent: "Reminders" }),
        { matcher: { id: "byName", options: "attendancePct" }, properties: [
          { id: "unit", value: "percent" },
          { id: "custom.cellOptions", value: { type: "color-background", mode: "basic" } },
          { id: "thresholds", value: { mode: "absolute", steps: [{ color: "red", value: null }, { color: "orange", value: 60 }, { color: "green", value: 80 }] } },
        ] },
      ],
    },
    options: { showHeader: true, cellHeight: "sm" },
  });

// ---------- Students ----------
row("Students", 32);
panel("table", "Activity this week", [0, 33, 14, 10],
  "select person, kind, prsPublished, prsMerged, prsApproved, changesRequested, meetingsPresent, meetingsAbsent, activityScore from analytics_people order by activityScore desc", {
    description: "GitHub authors (PR work) and Discord members (meetings) are listed separately: the bot keeps no member database. Score = 3 × published + 2 × merged + meetings attended.",
    fieldConfig: {
      defaults: { custom: { align: "auto", cellOptions: { type: "auto" } } },
      overrides: [
        ...names({ person: "Person", kind: "Source", prsPublished: "PRs published", prsMerged: "Merged", prsApproved: "Approved", changesRequested: "Changes requested", meetingsPresent: "Meetings attended", meetingsAbsent: "Absent", activityScore: "Score" }),
        { matcher: { id: "byName", options: "activityScore" }, properties: [{ id: "custom.cellOptions", value: { type: "gauge", mode: "basic" } }, { id: "min", value: 0 }] },
      ],
    },
    options: { showHeader: true, cellHeight: "sm" },
  });

panel("timeseries", "Weekly trend", [14, 33, 10, 10],
  "select weekStart, prPublished, prMerged, activePeople, attendancePct from analytics_weekly order by weekStart", {
    timeFrom: "12w",
    fieldConfig: {
      defaults: { decimals: 0, custom: { drawStyle: "line", lineWidth: 2, showPoints: "always", fillOpacity: 0 } },
      overrides: [
        ...names({ prPublished: "PRs published", prMerged: "PRs merged", activePeople: "Active people", attendancePct: "Attendance, %" }),
        { matcher: { id: "byName", options: "attendancePct" }, properties: [{ id: "custom.axisPlacement", value: "right" }, { id: "unit", value: "percent" }, { id: "max", value: 100 }] },
      ],
    },
    options: { legend, tooltip },
  });

panel("table", "Last refresh", [0, 43, 6, 3], "select updatedAt from analytics_summary", {
  fieldConfig: { defaults: { custom: { align: "left" } }, overrides: names({ updatedAt: "Analytics refreshed at" }) },
  options: { showHeader: true, cellHeight: "sm" },
});

// ---------- Per week (B8): PRs, time to first review, Resends, absences ----------
row("Per week", 46);
panel("barchart", "PRs, Resends and absences per week", [0, 47, 14, 9],
  "select weekStart, prPublished, prMerged, prResent, absent from analytics_weekly order by weekStart", {
    fieldConfig: { defaults: { min: 0 }, overrides: names({ prPublished: "PRs published", prMerged: "PRs merged", prResent: "Resends", absent: "Absences at meetings" }) },
    options: { xField: "weekStart", xTickLabelSpacing: 100, showValue: "never", groupWidth: 0.7, barWidth: 0.9, legend, tooltip },
  });
panel("barchart", "Time to first review per week", [14, 47, 10, 9],
  "select weekStart, reviewWaitAvgMin, reviewWaitMaxMin from analytics_weekly order by weekStart", {
    description: "From publishing the PR card to the first review, average and longest in the week",
    fieldConfig: { defaults: { unit: "m", decimals: 0, min: 0 }, overrides: names({ reviewWaitAvgMin: "Average", reviewWaitMaxMin: "Longest" }) },
    options: { xField: "weekStart", xTickLabelSpacing: 100, showValue: "never", groupWidth: 0.7, barWidth: 0.9, legend, tooltip },
  });

const dashboard = {
  uid: "mentorflow-analytics",
  title: "MentorFlow · Analytics",
  description: "PRs, review wait, Resends, meeting attendance and student activity. Data: services/analytics, refreshed hourly.",
  links: [{ title: "Feedback", type: "link", url: "/d/mentorflow-feedback", icon: "dashboard" }],
  tags: ["mentorflow", "firestore"],
  timezone: "Europe/Kyiv",
  schemaVersion: 39,
  version: 1,
  editable: true,
  refresh: "15m",
  // queries ignore the time picker (FireQL has no time macros); the analytics service keeps 35 days / 12 weeks
  time: { from: "now-35d", to: "now" },
  templating: { list: [] },
  panels,
};

const out = join(dirname(fileURLToPath(import.meta.url)), "dashboards", "mentorflow-analytics.json");
writeFileSync(out, JSON.stringify(dashboard, null, 2) + "\n");
console.log(`wrote ${out}: ${panels.filter((p) => p.type !== "row").length} panels`);
