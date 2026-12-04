import { code, respond, webhook, workflow } from "../../scripts/n8n.mjs";

const M = ["services/discord-router/src/router.js", "services/mentor-panel/src/panel-service.js"];

export default () => [
  workflow("mfMentorPanel", "MentorFlow · Mentor panel", [
    webhook("Router: menu", [0, 0], "internal/menu", { respond: true }),
    code("Handle", [240, 0], M, `
const { headers, body } = $input.first().json;
if (!isInternalCall(headers, ctx.env)) return [{ json: { status: 403, response: { error: "forbidden" } } }];
return [{ json: { status: 200, response: await handleMenuInteraction(ctx, body) } }];
`),
    respond("Reply", [480, 0]),
  ], [["Router: menu", "Handle"], ["Handle", "Reply"]]),
];
