// Discord building blocks of the mentor panel: buttons, select menus, modals, screens.
// Every screen is an embed plus up to 5 component rows; the panel service wraps it into a response.
import { EPHEMERAL, ResponseType, row } from "../../common/src/discord.js";

export const PANEL_COLOR = 0x5865f2;
export const Style = { PRIMARY: 1, SECONDARY: 2, SUCCESS: 3, DANGER: 4 };

export const btn = (label, customId, { style = Style.SECONDARY, disabled = false } = {}) =>
  ({ type: 2, style, label: String(label).slice(0, 80), custom_id: customId, disabled });

export const backBtn = (customId) => btn("◀ Back", customId);

const defaults = (ids, type) => (ids ?? []).slice(0, 25).map((id) => ({ id, type }));

export const stringSelect = (customId, options, { placeholder, min = 1, max = 1 } = {}) => row({
  type: 3, custom_id: customId, placeholder,
  min_values: min, max_values: Math.max(min, Math.min(max, options.length || 1)),
  options: options.slice(0, 25).map((o) => ({
    label: String(o.label).slice(0, 100), value: String(o.value).slice(0, 100),
    ...(o.description ? { description: String(o.description).slice(0, 100) } : {}),
    ...(o.default ? { default: true } : {}),
  })),
});

export const roleSelect = (customId, selected, { placeholder = "Roles", min = 0, max = 25 } = {}) =>
  row({ type: 6, custom_id: customId, placeholder, min_values: min, max_values: max, default_values: defaults(selected, "role") });

export const userSelect = (customId, selected, { placeholder = "People", min = 0, max = 25 } = {}) =>
  row({ type: 5, custom_id: customId, placeholder, min_values: min, max_values: max, default_values: defaults(selected, "user") });

export const channelSelect = (customId, selected, { placeholder = "Channel", min = 0 } = {}) =>
  row({
    type: 8, custom_id: customId, placeholder, min_values: min, max_values: 1, channel_types: [0, 5],
    default_values: selected ? [{ id: selected, type: "channel" }] : [],
  });

export const textInput = (customId, label, { long = false, required = false, value, placeholder, max = 400 } = {}) => ({
  type: 4, custom_id: customId, label: String(label).slice(0, 45), style: long ? 2 : 1, required, max_length: max,
  ...(value !== undefined && value !== null && value !== "" ? { value: String(value).slice(0, max) } : {}),
  ...(placeholder ? { placeholder: String(placeholder).slice(0, 100) } : {}),
});

export const modal = (customId, title, inputs) =>
  ({ modal: { custom_id: customId, title: String(title).slice(0, 45), components: inputs.slice(0, 5).map((i) => row(i)) } });

// values of a submitted modal: { custom_id: value }; supports both the classic and the Label layout
export function modalValues(body) {
  const out = {};
  for (const c of body.data?.components ?? []) {
    for (const input of c.component ? [c.component] : c.components ?? [])
      if (input?.custom_id) out[input.custom_id] = String(input.value ?? input.values ?? "").trim();
  }
  return out;
}

export function screen(title, description, rows = [], { fields, footer, color = PANEL_COLOR } = {}) {
  const embed = { title: String(title).slice(0, 256), color };
  if (description) embed.description = String(description).slice(0, 4000);
  if (fields?.length) embed.fields = fields.slice(0, 25).map((f) => ({
    name: String(f.name).slice(0, 256), value: String(f.value || "—").slice(0, 1024), inline: !!f.inline,
  }));
  if (footer) embed.footer = { text: String(footer).slice(0, 2048) };
  return { content: "", embeds: [embed], components: rows.filter(Boolean).slice(0, 5) };
}

// A screen becomes a new ephemeral message (slash command, pinned panel button)
// or replaces the menu message it came from (buttons and modals inside the menu).
export function toResponse(body, out) {
  if (out?.type) return out;
  if (out?.modal) return { type: ResponseType.MODAL, data: out.modal };
  const data = { allowed_mentions: { parse: [] }, ...out };
  if (body.message && (body.message.flags ?? 0) & EPHEMERAL) return { type: ResponseType.UPDATE_MESSAGE, data };
  return { type: ResponseType.MESSAGE, data: { ...data, flags: EPHEMERAL } };
}

export const bar = (...buttons) => row(...buttons);

export const expiredScreen = (sectionId = "menu:home") => screen(
  "Nothing to continue",
  "This step is out of date (the wizard was finished, discarded or opened elsewhere). Start again.",
  [bar(btn("Continue", sectionId, { style: Style.PRIMARY }), btn("🏠 Menu", "menu:home"))],
);

export const doneScreen = (title, text, buttons) =>
  screen(title, text, [bar(...buttons, btn("🏠 Menu", "menu:home"))], { color: 0x3fb950 });

export const errorList = (errors) => errors.map((e) => `• ${e}`).join("\n");

export const mentionList = (roleIds = [], userIds = []) =>
  [...roleIds.map((id) => `<@&${id}>`), ...userIds.map((id) => `<@${id}>`)].join(" ");
