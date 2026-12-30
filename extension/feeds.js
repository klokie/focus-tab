// Weather, Todoist tasks and calendar events. Each function fetches one feed
// and returns plain data, or throws an Error with a message fit to show.

import { eventsBetween } from "./ics.js";
import { sunTimes } from "./sun.js";

async function get(url, options) {
  try {
    return await fetch(url, {
      ...options,
      credentials: "omit",
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new Error("No connection.");
  }
}

// --- Weather (Open-Meteo, no account) --------------------------------------

// The service matches names in one language at a time: "Göteborg" is only found
// in Swedish, "Gothenburg" only in English.
export async function findPlace(name) {
  const languages = new Set(["en", navigator.language.slice(0, 2), "sv"]);
  const answers = await Promise.all(
    [...languages].map(async (language) => {
      const query = new URLSearchParams({ name, count: 10, language });
      const response = await get(
        `https://geocoding-api.open-meteo.com/v1/search?${query}`
      );
      if (!response.ok) throw new Error("The place search is not answering.");
      return (await response.json()).results ?? [];
    })
  );
  const [place] = answers
    .flat()
    .sort((a, b) => (b.population ?? 0) - (a.population ?? 0));
  if (!place) throw new Error(`No place called “${name}” was found.`);
  const { latitude, longitude } = place;
  return { name: place.name, latitude, longitude };
}

export async function fetchWeather({ latitude, longitude }) {
  const query = new URLSearchParams({
    latitude,
    longitude,
    current: "temperature_2m,weather_code,is_day",
    daily: "temperature_2m_max,temperature_2m_min",
    timezone: "auto",
    forecast_days: 1,
  });
  const response = await get(`https://api.open-meteo.com/v1/forecast?${query}`);
  if (!response.ok) throw new Error("Weather is not available.");
  const { current, daily, timezone } = await response.json();
  return {
    temperature: current.temperature_2m,
    code: current.weather_code,
    isDay: current.is_day === 1,
    high: daily.temperature_2m_max[0],
    low: daily.temperature_2m_min[0],
    timezone,
    sun: sunTimes(Date.parse(daily.time[0]), latitude, longitude),
  };
}

// WMO weather codes, as an icon name and its text.
export function describeWeather(code, isDay) {
  if (code === 0) return [isDay ? "sun" : "moon", "Clear"];
  if (code <= 2) return [isDay ? "partly" : "cloud", "Partly cloudy"];
  if (code === 3) return ["cloud", "Overcast"];
  if (code <= 48) return ["fog", "Fog"];
  if (code <= 57) return ["drizzle", "Drizzle"];
  if (code <= 67) return ["rain", "Rain"];
  if (code <= 77) return ["snow", "Snow"];
  if (code <= 82) return ["rain", "Showers"];
  if (code <= 86) return ["snow", "Snow showers"];
  return ["thunder", "Thunder"];
}

// --- Todoist ---------------------------------------------------------------

const plainText = (markdown) =>
  markdown
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|`)(.+?)\1/g, "$2");

export async function fetchTasks(token) {
  const query = new URLSearchParams({ query: "today | overdue", limit: 200 });
  const response = await get(
    `https://api.todoist.com/api/v1/tasks/filter?${query}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if ([401, 403].includes(response.status)) {
    throw new Error("Todoist refused the token. Check it in Settings.");
  }
  if (!response.ok) throw new Error("Todoist is not answering.");
  const { results } = await response.json();
  // The API counts backwards: 4 is what the app calls P1.
  return results
    .sort(
      (a, b) =>
        b.priority - a.priority ||
        (a.due?.date ?? "").localeCompare(b.due?.date ?? "")
    )
    .map(({ id, content, priority }) => ({
      title: plainText(content),
      url: `https://app.todoist.com/app/task/${encodeURIComponent(id)}`,
      priority: 5 - priority,
    }));
}

// --- Google Calendar -------------------------------------------------------

export const isCalendarAddress = (text) =>
  /^https:\/\/calendar\.google\.com\/calendar\/ical\/\S+\.ics$/.test(text);

// Everything from now to the end of tomorrow.
export async function fetchEvents(addresses, now = new Date()) {
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 2);
  const lists = await Promise.all(
    addresses.map(async (address) => {
      const response = await get(address);
      if (!response.ok) {
        throw new Error(
          "Google refused a calendar address. Check it in Settings."
        );
      }
      return eventsBetween(await response.text(), now.getTime(), end.getTime());
    })
  );
  // An invitation can sit in two calendars.
  const seen = new Set();
  return lists
    .flat()
    .sort((a, b) => a.start - b.start)
    .filter(({ title, start }) => {
      const id = `${start} ${title}`;
      return !seen.has(id) && seen.add(id);
    });
}
