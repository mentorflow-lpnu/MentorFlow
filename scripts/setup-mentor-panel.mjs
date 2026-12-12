// Registers the /mentor slash command and, optionally, posts and pins the "Open panel" message.
// Usage:
//   npm run mentor:setup                         register /mentor
//   npm run mentor:setup -- --panel <channelId>  also post and pin the panel in that channel
// Reads DISCORD_BOT_TOKEN, DISCORD_BOT_ID and DISCORD_GUILD_ID from .env.
// With DISCORD_GUILD_ID the command appears on that server at once; without it, globally.
const env = process.env;
const API = (env.DISCORD_API_URL || "https://discord.com/api/v10").replace(/\/$/, "");

for (const key of ["DISCORD_BOT_TOKEN", "DISCORD_BOT_ID"])
  if (!env[key]) {
    console.error(`${key} is not set in .env`);
    process.exit(1);
  }

async function discord(method, path, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bot ${env.DISCORD_BOT_TOKEN}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

const COMMANDS = [{
  name: "mentor",
  description: "Open the mentor panel: meetings, templates, announcements, settings, access",
  type: 1,
  contexts: [0], // servers only
}];

const scope = env.DISCORD_GUILD_ID
  ? `/applications/${env.DISCORD_BOT_ID}/guilds/${env.DISCORD_GUILD_ID}/commands`
  : `/applications/${env.DISCORD_BOT_ID}/commands`;
const registered = await discord("PUT", scope, COMMANDS);
console.log(`/mentor registered ${env.DISCORD_GUILD_ID ? "on the server" : "globally"} (${registered.map((c) => c.id).join(", ")})`);

const i = process.argv.indexOf("--panel");
const channelId = i > 0 ? process.argv[i + 1] : null;
if (i > 0 && !channelId) {
  console.error("--panel needs a channel ID");
  process.exit(1);
}
if (channelId) {
  const msg = await discord("POST", `/channels/${channelId}/messages`, {
    embeds: [{
      title: "MentorFlow · Mentor panel",
      description: "Meetings, templates, announcements, settings and access.\nPress the button: the menu opens only for you. `/mentor` works in any channel too.",
      color: 0x5865f2,
    }],
    components: [{ type: 1, components: [{ type: 2, style: 1, label: "Open panel", custom_id: "menu:open" }] }],
  });
  await discord("PUT", `/channels/${channelId}/pins/${msg.id}`);
  console.log(`panel posted and pinned in channel ${channelId} (message ${msg.id})`);
}
