import { code, respond, webhook, workflow } from "../../scripts/n8n.mjs";

const SERVICE = ["services/calendar/src/calendar-service.js"];
const INTERNAL = ["services/discord-router/src/router.js", ...SERVICE];

// GET with the answer from a node: calendar apps fetch the link themselves
const getWebhook = (name, position, path) => ({
  name, type: "n8n-nodes-base.webhook", typeVersion: 2, position, webhookId: `mentorflow-${path.replace(/\//g, "-")}`,
  parameters: { httpMethod: "GET", path: `mentorflow/${path}`, responseMode: "responseNode", options: {} },
});

const respondText = (name, position) => ({
  name, type: "n8n-nodes-base.respondToWebhook", typeVersion: 1.1, position,
  parameters: {
    respondWith: "text",
    responseBody: "={{ $json.body }}",
    options: {
      responseCode: "={{ $json.status }}",
      responseHeaders: { entries: [
        { name: "Content-Type", value: "={{ $json.contentType }}" },
        { name: "Content-Disposition", value: "={{ $json.disposition }}" },
        { name: "Cache-Control", value: "no-cache" },
      ] },
    },
  },
});

export default () => [
  workflow("mfCalendarPanel", "MentorFlow · Calendar: menu", [
    webhook("Router: cal", [0, 0], "internal/cal", { respond: true }),
    code("Handle", [240, 0], INTERNAL, `
const { headers, body } = $input.first().json;
if (!isInternalCall(headers, ctx.env)) return [{ json: { status: 403, response: { error: "forbidden" } } }];
return [{ json: { status: 200, response: await handleCalendarInteraction(ctx, body) } }];
`),
    respond("Reply", [480, 0]),
  ], [["Router: cal", "Handle"], ["Handle", "Reply"]]),

  workflow("mfCalendarFeed", "MentorFlow · Calendar: .ics feed", [
    getWebhook("Calendar link", [0, 0], "calendar"),
    code("Build .ics", [240, 0], SERVICE, `
return [{ json: await serveCalendar(ctx, $input.first().json.query) }];
`),
    respondText("Send file", [480, 0]),
  ], [["Calendar link", "Build .ics"], ["Build .ics", "Send file"]]),
];
