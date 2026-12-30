// node --test tests/ics.test.mjs
process.env.TZ = "Europe/Stockholm";
import assert from "node:assert/strict";
import { test } from "node:test";

const { eventsBetween } = await import("../extension/ics.js");

const calendar = (...events) =>
  [
    "BEGIN:VCALENDAR",
    "X-WR-CALNAME:me@example.com",
    ...events.map((lines) => `BEGIN:VEVENT\r\n${lines}\r\nEND:VEVENT`),
    "END:VCALENDAR",
  ].join("\r\n");
const between = (text, from, to) =>
  eventsBetween(text, Date.parse(from), Date.parse(to)).map(
    ({ title, start }) => `${title} ${new Date(start).toISOString()}`
  );
const weekly =
  "UID:w\r\nSUMMARY:Standup\r\nDTSTART;TZID=Europe/Stockholm:20260302T090000\r\nDTEND;TZID=Europe/Stockholm:20260302T093000\r\nRRULE:FREQ=WEEKLY;BYDAY=MO";

test("keeps the local hour across a clock change", () => {
  assert.deepEqual(between(calendar(weekly), "2026-03-23", "2026-03-31"), [
    "Standup 2026-03-23T08:00:00.000Z",
    "Standup 2026-03-30T07:00:00.000Z",
  ]);
});

test("honors skipped, moved and cancelled occurrences", () => {
  const text = calendar(
    `${weekly}\r\nEXDATE;TZID=Europe/Stockholm:20260309T090000`,
    "UID:w\r\nSUMMARY:Moved\r\nRECURRENCE-ID;TZID=Europe/Stockholm:20260316T090000\r\nDTSTART:20260317T100000Z\r\nDTEND:20260317T103000Z",
    "UID:w\r\nSUMMARY:Gone\r\nSTATUS:CANCELLED\r\nRECURRENCE-ID:20260323T080000Z\r\nDTSTART:20260323T080000Z"
  );
  assert.deepEqual(between(text, "2026-03-08", "2026-03-31"), [
    "Moved 2026-03-17T10:00:00.000Z",
    "Standup 2026-03-30T07:00:00.000Z",
  ]);
});

test("reads whole days, folded lines, alarms and escapes", () => {
  const text = calendar(
    "UID:d\r\nDTSTART;VALUE=DATE:20261230\r\nDTEND;VALUE=DATE:20261231\r\nSUMMARY:Lunch\\, then\r\n  a walk\r\nBEGIN:VALARM\r\nSUMMARY:Wrong\r\nEND:VALARM"
  );
  const [event] = eventsBetween(
    text,
    Date.parse("2026-12-30T12:00Z"),
    Date.parse("2026-12-31T12:00Z")
  );
  assert.equal(event.title, "Lunch, then a walk");
  assert.equal(event.allDay, true);
  assert.equal(new Date(event.end).toISOString(), "2026-12-30T23:00:00.000Z");
});

test("drops invitations the owner declined", () => {
  const text = calendar(
    'UID:x\r\nSUMMARY:No\r\nDTSTART:20261230T100000Z\r\nATTENDEE;PARTSTAT=DECLINED;CN="A: B":mailto:me@example.com'
  );
  assert.deepEqual(between(text, "2026-12-30", "2026-12-31"), []);
});
