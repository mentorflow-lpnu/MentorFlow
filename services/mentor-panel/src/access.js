// Who may use the mentor panel: the owner (USER_ID), the mentor role (MENTOR_ROLE_ID),
// server administrators (so the panel can be set up before roles exist) and people in `access`.
import { interactionUser } from "../../common/src/discord.js";

const ADMINISTRATOR = 8n;

export function hasRoleAccess(env, body) {
  const { id } = interactionUser(body);
  if (!id || !body.member) return false;
  if (env.USER_ID && id === env.USER_ID) return true;
  if (env.MENTOR_ROLE_ID && (body.member.roles ?? []).includes(env.MENTOR_ROLE_ID)) return true;
  try {
    return (BigInt(body.member.permissions ?? 0) & ADMINISTRATOR) === ADMINISTRATOR;
  } catch {
    return false;
  }
}

export async function hasPanelAccess(fs, env, body) {
  if (!body.member) return false; // direct messages: the panel works on the server only
  if (hasRoleAccess(env, body)) return true;
  return !!(await fs.get(`access/${interactionUser(body).id}`));
}

export const NO_ACCESS = "No access. The mentor panel is available to the mentor and the people the mentor added in Access.";
