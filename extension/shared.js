// State shapes and pure logic, shared by the new-tab page and the service worker.

export const MAX_STATIONS = 5;

export const DEFAULTS = {
  focus: "",
  // Background sounds from YouTube.
  stations: [
    { name: "Rain", url: "https://www.youtube.com/watch?v=jn1PIHAp1UM" },
    { name: "Forest", url: "https://www.youtube.com/watch?v=2cLQjwf4Y9g" },
    { name: "Waves", url: "https://www.youtube.com/watch?v=6jW4CZ-AoOg" },
    { name: "Café", url: "https://www.youtube.com/watch?v=MoKv7mSCddI" },
  ],
  station: "", // Address of the chosen one. Otherwise, the first is used.
  settings: { focusMinutes: 25, breakMinutes: 5, chime: true },
  volume: 0.5,
  place: { name: "Stockholm", latitude: 59.3293, longitude: 18.0686 },
  wallpaper: true,
  wallpaperSkip: 0,
  // Secrets. Kept on this computer, never synced.
  connections: { todoistToken: "", calendars: [] },
  // Your own footer links. They can be private addresses, so never synced.
  links: [],
  // Last answer from each service: { data, error, source, at }.
  weatherFeed: null,
  tasksFeed: null,
  eventsFeed: null,
};

// Shown in the footer.
export const PROJECTS = [
  { name: "klokie.com", url: "https://www.klokie.com/" },
  { name: "Arbetarorkestern", url: "https://arbetarorkestern.klokie.com/" },
  { name: "Guitar Tuner", url: "https://tuner.klokie.com/" },
  { name: "Steer", url: "https://tinnitus-retraining-therapy.klokie.com/" },
  { name: "Solfeggio", url: "https://solfeggio.klokie.com/" },
  { name: "Lip Reader", url: "https://lip-reader.klokie.com/" },
];

// One link per line: a name, then its address. Null if any line is not that.
export function parseLinks(text) {
  const links = [];
  for (const line of text.split("\n").map((line) => line.trim())) {
    if (!line) continue;
    const [, name, url] = line.match(/^(.+?)\s+(https?:\/\/\S+)$/) ?? [];
    if (!URL.canParse(url ?? "")) return null;
    links.push({ name, url });
  }
  return links;
}

export const pickStation = ({ stations, station }) =>
  stations.find(({ url }) => url === station) ?? stations[0];

export const clampMinutes = (value, fallback) => {
  const minutes = Math.round(Number(value));
  return minutes >= 1 ? Math.min(minutes, 180) : fallback;
};

// --- Timer -----------------------------------------------------------------
// A running timer stores the moment it ends, not a ticking count. Every window
// derives the remaining time from that one timestamp, so they cannot drift.

export function idleTimer(phase, settings) {
  const minutes =
    phase === "break" ? settings.breakMinutes : settings.focusMinutes;
  const durationMs = minutes * 60_000;
  return { phase, status: "idle", durationMs, remainingMs: durationMs };
}

export function remainingMs(timer, now = Date.now()) {
  if (timer.status !== "running") return timer.remainingMs;
  return Math.min(timer.durationMs, Math.max(0, timer.endsAt - now));
}

export function startTimer(timer, now = Date.now()) {
  if (timer.status === "running") return timer;
  return { ...timer, status: "running", endsAt: now + timer.remainingMs };
}

export function pauseTimer(timer, now = Date.now()) {
  if (timer.status !== "running") return timer;
  const { endsAt, ...rest } = timer;
  return { ...rest, status: "paused", remainingMs: remainingMs(timer, now) };
}

export function formatClock(ms) {
  const total = Math.ceil(ms / 1000);
  const minutes = String(Math.floor(total / 60)).padStart(2, "0");
  return `${minutes}:${String(total % 60).padStart(2, "0")}`;
}
