import { code, webhook, workflow } from "../../scripts/n8n.mjs";

const hourly = (name, position) => ({
  name, type: "n8n-nodes-base.scheduleTrigger", typeVersion: 1.2, position,
  parameters: { rule: { interval: [{ field: "hours", hoursInterval: 1 }] } },
});

const INTERNAL = ["services/discord-router/src/router.js", "services/analytics/src/analytics-service.js"];

export default () => [
  workflow("mfAnalyticsRefresh", "MentorFlow · Analytics: refresh", [
    hourly("Every hour", [0, 0]),
    webhook("Manual refresh", [0, 200], "analytics/refresh"),
    code("Aggregate", [240, 0], INTERNAL, `
// the manual refresh is for tests and demos: protected by the internal secret; "now" is accepted only with MF_ALLOW_NOW=true
const input = $input.first().json;
if (input.headers) {
  if (!isInternalCall(input.headers, ctx.env)) return [{ json: { error: "forbidden" } }];
  if (input.body?.now && ctx.env.MF_ALLOW_NOW === "true") ctx.now = new Date(input.body.now);
}
return [{ json: await runAnalytics(ctx) }];
`),
  ], [["Every hour", "Aggregate"], ["Manual refresh", "Aggregate"]]),
];
