// iCalendar (RFC 5545) text for a calendar subscription: one VEVENT per expanded meeting occurrence.
// Cancelled occurrences are simply absent, so subscribed calendars drop them on the next refresh.

export const EVENT_MINUTES = 60; // meetings have no end time; every event lasts this long

// UTC "20261223T130000Z"
export const icsTime = (date) => new Date(date).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

export const escapeText = (s) => String(s ?? "")
  .replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

// UTF-8 length of one character (the n8n sandbox has no TextEncoder)
const octets = (ch) => { const c = ch.codePointAt(0); return c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4; };

// lines longer than 75 octets continue on the next line after a space; never split a UTF-8 character
export function foldLine(line) {
  const parts = [];
  let current = "", size = 0;
  for (const ch of line) {
    const n = octets(ch);
    if (size + n > (parts.length ? 74 : 75)) {
      parts.push(current);
      current = "";
      size = 0;
    }
    current += ch;
    size += n;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

// occurrences: from occurrencesBetween(); people(occ) → "Developers, Olena" (participants as text)
export function buildIcs(occurrences, { name, timezone, now, people = () => "" }) {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//MentorFlow//Meetings//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeText(name)}`,
    `X-WR-TIMEZONE:${timezone}`,
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
    "X-PUBLISHED-TTL:PT1H",
  ];
  for (const occ of occurrences) {
    const start = new Date(occ.startsAt);
    const who = people(occ);
    const description = [
      occ.description,
      occ.zoomUrl ? `Zoom: ${occ.zoomUrl}` : "",
      who ? `Participants: ${who}` : "",
    ].filter(Boolean).join("\n\n");
    lines.push(
      "BEGIN:VEVENT",
      `UID:${occ.id}@mentorflow`,
      `DTSTAMP:${icsTime(now)}`,
      `DTSTART:${icsTime(start)}`,
      `DTEND:${icsTime(start.getTime() + EVENT_MINUTES * 60000)}`,
      `SUMMARY:${escapeText(occ.title || "Meeting")}`,
      ...(occ.zoomUrl ? [`LOCATION:${escapeText(occ.zoomUrl)}`, `URL:${occ.zoomUrl}`] : []),
      ...(description ? [`DESCRIPTION:${escapeText(description)}`] : []),
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}
