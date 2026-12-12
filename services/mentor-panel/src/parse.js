// Parsing and formatting of what the mentor types into modals.
import { weekdayOf } from "../../common/src/time.js";

export const WEEK_ORDER = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
export const DAY_NAMES = { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// "9:30", "09.30", "0930" → "09:30"
export function parseTime(text) {
  const m = /^(\d{1,2})[:.\s]?(\d{2})$/.exec(String(text ?? "").trim());
  if (!m) return null;
  const h = Number(m[1]), mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  return `${String(h).padStart(2, "0")}:${m[2]}`;
}

// "2026-12-24", "24.12.2026", "24/12/2026" → "2026-12-24"; checks the date exists
export function parseDate(text) {
  const s = String(text ?? "").trim();
  let y, mo, d, m;
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s))) [y, mo, d] = [m[1], m[2], m[3]];
  else if ((m = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(s))) [d, mo, y] = [m[1], m[2], m[3]];
  else return null;
  const iso = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const t = new Date(`${iso}T12:00:00Z`);
  return Number.isNaN(+t) || t.toISOString().slice(0, 10) !== iso ? null : iso;
}

// "30, 5" → [30, 5]; empty → null (use the default); anything invalid → undefined
export function parseReminders(text) {
  const s = String(text ?? "").trim();
  if (!s) return null;
  const parts = s.split(/[\s,;]+/).filter(Boolean);
  const nums = parts.map(Number);
  if (nums.some((n) => !Number.isInteger(n) || n < 1 || n > 1440)) return undefined;
  return [...new Set(nums)].sort((a, b) => b - a);
}

// no `URL` here: the n8n Code node sandbox doesn't provide it
export function parseUrl(text) {
  const s = String(text ?? "").trim();
  return /^https?:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*(:\d+)?([/?#]\S*)?$/i.test(s) ? s : null;
}

export function parsePositiveInt(text, max = 52) {
  const n = Number(String(text ?? "").trim());
  return Number.isInteger(n) && n >= 1 && n <= max ? n : null;
}

export function isTimeZone(tz) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return !!tz;
  } catch {
    return false;
  }
}

// "2026-11-24" → "Tue 24 Nov"
export function formatDay(iso) {
  const [, m, d] = iso.split("-").map(Number);
  const wd = weekdayOf(iso);
  return `${wd[0].toUpperCase()}${wd.slice(1)} ${d} ${MONTHS[m - 1]}`;
}

export const sortByWeek = (slots) =>
  [...slots].sort((a, b) => WEEK_ORDER.indexOf(a.weekday) - WEEK_ORDER.indexOf(b.weekday));
