// Reads the iCalendar files that Google Calendar publishes, and works out which
// events fall inside a time window. No dependencies.
//
// Recurring events repeat in local wall time ("every Monday at 09:00"), so dates
// are expanded as wall time (stored as if it were UTC) and only then converted.

const DAY = 86_400_000;
const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

// --- Time zones ------------------------------------------------------------

const formatters = new Map();
function formatter(zone) {
  if (!formatters.has(zone)) {
    const options = {
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    };
    let made;
    try {
      made = new Intl.DateTimeFormat("en-US", { ...options, timeZone: zone });
    } catch {
      made = new Intl.DateTimeFormat("en-US", options); // Unknown zone name.
    }
    formatters.set(zone, made);
  }
  return formatters.get(zone);
}

function toWall(epoch, zone) {
  const parts = {};
  for (const { type, value } of formatter(zone).formatToParts(epoch)) {
    parts[type] = Number(value);
  }
  const { year, month, day, hour, minute, second } = parts;
  return Date.UTC(year, month - 1, day, hour, minute, second);
}

export function toEpoch(wall, zone) {
  if (zone === "UTC") return wall;
  const offset = (epoch) => toWall(epoch, zone) - epoch;
  const guess = wall - offset(wall);
  return wall - offset(guess);
}

// --- Parsing ---------------------------------------------------------------

function parseLine(line) {
  // The value starts at the first colon outside quotes.
  const match = line.match(/^([^:;]+)((?:;[^=]+=(?:"[^"]*"|[^:;]*))*):(.*)$/);
  if (!match) return null;
  const params = {};
  for (const [, name, value] of match[2].matchAll(
    /;([^=]+)=("[^"]*"|[^:;]*)/g
  )) {
    params[name.toUpperCase()] = value.replaceAll('"', "");
  }
  return { name: match[1].toUpperCase(), params, value: match[3] };
}

function parseDate(text, params = {}) {
  const match = text.match(/^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z)?)?$/);
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match
    .slice(1, 7)
    .map((part) => Number(part ?? 0));
  return {
    wall: Date.UTC(year, month - 1, day, hour, minute, second),
    zone: match[7] ? "UTC" : params.TZID ?? localZone(),
    allDay: match[4] === undefined,
  };
}

function parseDuration(text) {
  const match = text.match(
    /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/
  );
  if (!match) return 0;
  const [weeks, days, hours, minutes, seconds] = match
    .slice(1)
    .map((part) => Number(part ?? 0));
  return (
    (weeks * 7 + days) * DAY + ((hours * 60 + minutes) * 60 + seconds) * 1000
  );
}

const unescape = (text) =>
  text.replace(/\\([nN,;\\])/g, (_, char) => (/n/i.test(char) ? " " : char));

function parseEvents(text) {
  const events = [];
  let event = null;
  let nested = 0;
  let owner = "";
  for (const line of text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/)) {
    const parsed = parseLine(line);
    if (!parsed) continue;
    const { name, params, value } = parsed;
    if (name === "BEGIN") {
      if (event) nested++;
      else if (value === "VEVENT") event = { exdates: [] };
    } else if (name === "END") {
      if (nested) nested--;
      else if (event) {
        if (event.start) events.push(event);
        event = null;
      }
    } else if (!event) {
      if (name === "X-WR-CALNAME") owner = value.toLowerCase();
    } else if (!nested) {
      if (name === "UID") event.uid = value;
      if (name === "SUMMARY") event.title = unescape(value);
      if (name === "STATUS" && value === "CANCELLED") event.cancelled = true;
      if (name === "DTSTART") event.start = parseDate(value, params);
      if (name === "DTEND") event.end = parseDate(value, params);
      if (name === "DURATION") event.duration = parseDuration(value);
      if (name === "RRULE") event.rule = value;
      if (name === "RECURRENCE-ID") event.replaces = parseDate(value, params);
      if (name === "X-GOOGLE-CONFERENCE") event.call = value;
      if (name === "EXDATE") {
        event.exdates.push(
          ...value
            .split(",")
            .map((date) => parseDate(date, params))
            .filter(Boolean)
        );
      }
      // A main calendar is named after its owner's address.
      if (
        name === "ATTENDEE" &&
        params.PARTSTAT === "DECLINED" &&
        value.toLowerCase() === `mailto:${owner}`
      ) {
        event.cancelled = true;
      }
    }
  }
  return events;
}

// --- Recurrence ------------------------------------------------------------

function parseRule(text) {
  const raw = Object.fromEntries(
    text.split(";").map((part) => part.toUpperCase().split("="))
  );
  const numbers = (list) => (list ? list.split(",").map(Number) : []);
  return {
    freq: raw.FREQ,
    interval: Math.max(1, Number(raw.INTERVAL) || 1),
    count: Number(raw.COUNT) || Infinity,
    until: raw.UNTIL ? parseDate(raw.UNTIL) : null,
    weekStart: Math.max(0, WEEKDAYS.indexOf(raw.WKST ?? "MO")),
    byMonth: numbers(raw.BYMONTH),
    byMonthDay: numbers(raw.BYMONTHDAY),
    bySetPos: numbers(raw.BYSETPOS),
    byDay: (raw.BYDAY?.split(",") ?? []).map((part) => ({
      nth: Number(part.slice(0, -2)) || 0,
      day: WEEKDAYS.indexOf(part.slice(-2)),
    })),
  };
}

const lastDayOf = (year, month) =>
  new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

function monthDayFits(rule, day, last) {
  return (
    !rule.byMonthDay.length ||
    rule.byMonthDay.some((n) => (n > 0 ? n : last + 1 + n) === day)
  );
}

function daysOfMonth(year, month, rule, fallbackDay) {
  const last = lastDayOf(year, month);
  if (!rule.byDay.length && !rule.byMonthDay.length) {
    return fallbackDay <= last ? [fallbackDay] : [];
  }
  const weekdayFits = (day) => {
    if (!rule.byDay.length) return true;
    const weekday = new Date(Date.UTC(year, month, day)).getUTCDay();
    return rule.byDay.some(({ nth, day: wanted }) => {
      if (wanted !== weekday) return false;
      if (nth > 0) return Math.ceil(day / 7) === nth;
      if (nth < 0) return Math.ceil((last + 1 - day) / 7) === -nth;
      return true;
    });
  };
  return Array.from({ length: last }, (_, index) => index + 1).filter(
    (day) => monthDayFits(rule, day, last) && weekdayFits(day)
  );
}

// Dates in one period (day, week, month or year), as wall-time midnights.
function datesInPeriod(rule, start, index) {
  const first = new Date(start);
  const year = first.getUTCFullYear();
  const month = first.getUTCMonth();
  const day = first.getUTCDate();
  const midnight = Date.UTC(year, month, day);
  const step = index * rule.interval;
  const monthFits = (date) =>
    !rule.byMonth.length ||
    rule.byMonth.includes(new Date(date).getUTCMonth() + 1);

  if (rule.freq === "DAILY") {
    const date = midnight + step * DAY;
    const at = new Date(date);
    const last = lastDayOf(at.getUTCFullYear(), at.getUTCMonth());
    const weekdayFits =
      !rule.byDay.length || rule.byDay.some((by) => by.day === at.getUTCDay());
    return weekdayFits &&
      monthDayFits(rule, at.getUTCDate(), last) &&
      monthFits(date)
      ? [date]
      : [];
  }
  if (rule.freq === "WEEKLY") {
    const sinceWeekStart = (weekday) => (weekday - rule.weekStart + 7) % 7;
    const week =
      midnight - sinceWeekStart(first.getUTCDay()) * DAY + step * 7 * DAY;
    const days = rule.byDay.length
      ? rule.byDay.map((by) => by.day)
      : [first.getUTCDay()];
    return days
      .map((weekday) => week + sinceWeekStart(weekday) * DAY)
      .filter(monthFits)
      .sort((a, b) => a - b);
  }
  if (rule.freq === "MONTHLY") {
    const at = new Date(Date.UTC(year, month + step, 1));
    const [y, m] = [at.getUTCFullYear(), at.getUTCMonth()];
    if (!monthFits(at.getTime())) return [];
    return daysOfMonth(y, m, rule, day).map((d) => Date.UTC(y, m, d));
  }
  const months = rule.byMonth.length
    ? rule.byMonth.map((m) => m - 1).sort((a, b) => a - b)
    : [month];
  return months.flatMap((m) =>
    daysOfMonth(year + step, m, rule, day).map((d) =>
      Date.UTC(year + step, m, d)
    )
  );
}

const PERIOD_DAYS = { DAILY: 1, WEEKLY: 7, MONTHLY: 28, YEARLY: 365 };

// Start times (wall) up to `to`. COUNT is measured from the first event, so
// this always walks from the beginning.
export function expandRule(text, start, to) {
  const rule = parseRule(text);
  if (!(rule.freq in PERIOD_DAYS)) return [start.wall];
  const timeOfDay = start.wall % DAY;
  const pastEnd = (wall) => {
    if (!rule.until) return false;
    if (rule.until.allDay) return wall >= rule.until.wall + DAY;
    return rule.until.zone === "UTC"
      ? toEpoch(wall, start.zone) > rule.until.wall
      : wall > rule.until.wall;
  };
  const found = [];
  let counted = 0;
  for (let index = 0; ; index++) {
    let dates = datesInPeriod(rule, start.wall, index);
    if (rule.bySetPos.length) {
      const all = dates;
      dates = all.filter((_, at) =>
        rule.bySetPos.some((n) => (n > 0 ? n - 1 : all.length + n) === at)
      );
    }
    for (const date of dates) {
      const wall = date + timeOfDay;
      if (wall < start.wall) continue;
      if (wall > to || pastEnd(wall) || ++counted > rule.count) return found;
      found.push(wall);
    }
    // Rules with empty periods, or none that ever match, must still end.
    const reached =
      start.wall + index * rule.interval * PERIOD_DAYS[rule.freq] * DAY;
    if (reached > to + 366 * DAY) return found;
  }
}

// --- Public ----------------------------------------------------------------

// Events overlapping [from, to), in epoch milliseconds, sorted by start.
export function eventsBetween(text, from, to) {
  const events = parseEvents(text);
  const epoch = ({ wall, zone }) => toEpoch(wall, zone);
  const replaced = new Set(
    events
      .filter(({ replaces }) => replaces)
      .map(({ uid, replaces }) => `${uid} ${epoch(replaces)}`)
  );
  const result = [];
  for (const event of events) {
    const { start, uid } = event;
    if (event.cancelled) continue;
    const recurring = Boolean(event.rule) && !event.replaces;
    const starts = recurring
      ? expandRule(event.rule, start, to + 2 * DAY)
      : [start.wall];
    const excluded = new Set(event.exdates.map(epoch));
    // Whole days are measured in wall time: a day is 23 or 25 hours at a clock change.
    const wallLength = event.end
      ? event.end.wall - start.wall
      : event.duration ?? DAY;
    const length = event.end
      ? epoch(event.end) - epoch(start)
      : event.duration ?? 0;
    for (const wall of starts) {
      const begins = toEpoch(wall, start.zone);
      const ends = start.allDay
        ? toEpoch(wall + wallLength, start.zone)
        : begins + length;
      if (begins >= to || (ends <= from && begins < from)) continue;
      if (excluded.has(begins)) continue;
      if (recurring && replaced.has(`${uid} ${begins}`)) continue;
      result.push({
        title: event.title || "(No title)",
        start: begins,
        end: ends,
        allDay: start.allDay,
        ...(event.call ? { call: event.call } : {}),
      });
    }
  }
  return result.sort((a, b) => a.start - b.start);
}
