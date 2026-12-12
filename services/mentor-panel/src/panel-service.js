// Mentor panel entry point: the /mentor command and every `menu:` component or modal.
// custom_id: menu:<section>:<action>:<args...>. Wizard state lives in panel_drafts/<userId>,
// so any n8n execution can continue a wizard step.
import { createDiscord, ephemeral, interactionUser, InteractionType } from "../../common/src/discord.js";
import { createFirestore } from "../../common/src/firestore.js";
import { loadSettings } from "../../common/src/settings.js";
import { logEvent } from "../../common/src/events.js";
import { localDate } from "../../common/src/time.js";
import { hasPanelAccess, NO_ACCESS } from "./access.js";
import { btn, modalValues, screen, Style, toResponse } from "./ui.js";
import { meetingsSection } from "./meetings-panel.js";
import { templatesSection } from "./templates-panel.js";
import { announceSection } from "./announce-panel.js";
import { settingsSection } from "./settings-panel.js";
import { accessSection } from "./access-panel.js";

export const SOURCE = "mentor-panel";

export function homeScreen() {
  return screen(
    "Mentor panel",
    "Manage meetings, templates, announcements, settings and access.\nOnly you see this menu.",
    [
      { type: 1, components: [
        btn("📅 Meetings", "menu:mt", { style: Style.PRIMARY }),
        btn("🧩 Templates", "menu:tpl"),
        btn("📣 Announcement", "menu:ann"),
      ] },
      { type: 1, components: [
        btn("🗓 Calendar export", "cal:open"),
        btn("⚙️ Settings", "menu:set"),
        btn("🔑 Access", "menu:acc"),
      ] },
    ],
  );
}

const SECTIONS = {
  home: () => homeScreen(),
  open: () => homeScreen(),
  mt: meetingsSection,
  tpl: templatesSection,
  ann: announceSection,
  set: settingsSection,
  acc: accessSection,
};

export function createPanel(ctx, body, fs, settings) {
  const user = interactionUser(body);
  const draftPath = `panel_drafts/${user.id}`;
  let draft;
  const now = new Date(ctx.now);
  return {
    ctx, body, fs, settings, user, now,
    env: ctx.env,
    discord: createDiscord(ctx),
    guildId: body.guild_id,
    today: localDate(now, settings.meetings.timezone).iso,
    values: body.data?.values ?? [],
    resolved: body.data?.resolved ?? {},
    form: body.type === InteractionType.MODAL_SUBMIT ? modalValues(body) : {},
    async getDraft() {
      if (draft === undefined) draft = await fs.get(draftPath);
      return draft;
    },
    async saveDraft(next) {
      const { id, ...data } = next;
      draft = { ...data, updatedAt: now.toISOString() };
      await fs.set(draftPath, draft);
      return draft;
    },
    async clearDraft() {
      draft = null;
      await fs.delete(draftPath);
    },
    log: (type, data) => logEvent(fs, SOURCE, type, { by: user.id, ...data }, now),
  };
}

export async function handleMenuInteraction(ctx, body) {
  const fs = createFirestore(ctx);
  if (!(await hasPanelAccess(fs, ctx.env, body))) return ephemeral(NO_ACCESS);
  if (body.type === InteractionType.AUTOCOMPLETE) return { type: 8, data: { choices: [] } };

  const settings = await loadSettings(fs, ctx.env);
  const p = createPanel(ctx, body, fs, settings);
  const customId = body.type === InteractionType.COMMAND ? "menu:home" : String(body.data?.custom_id ?? "");
  const [, section = "home", action = "", ...args] = customId.split(":");
  const handler = SECTIONS[section];
  if (!handler) return ephemeral("Unknown action.");
  try {
    return toResponse(body, await handler(p, action, args));
  } catch (err) {
    return toResponse(body, screen("Something went wrong", String(err?.message ?? err).slice(0, 1500),
      [{ type: 1, components: [btn("🏠 Menu", "menu:home")] }], { color: 0xda3633 }));
  }
}
