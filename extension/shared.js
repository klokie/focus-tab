// State shapes and pure logic, shared by the new-tab page and the service worker.

export const MAX_SERVICES = 5;

export const DEFAULTS = {
  focus: "",
  services: [
    { name: "Todoist", url: "https://app.todoist.com/app/today" },
    { name: "Google Calendar", url: "https://calendar.google.com/" },
  ],
  settings: { focusMinutes: 25, breakMinutes: 5, chime: true },
  volume: 0.5,
  place: { name: "Stockholm", latitude: 59.3293, longitude: 18.0686 },
  wallpaper: true,
  wallpaperSkip: 0,
  // Secrets. Kept on this computer, never synced.
  connections: { todoistToken: "", calendars: [] },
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

export const MIN_VOLUME = 0.1;

export const clampVolume = (value) =>
  Math.min(1, Math.max(MIN_VOLUME, Number(value) || DEFAULTS.volume));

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

// --- Links -----------------------------------------------------------------

// Returns a clean http(s) URL, or null. Other schemes (javascript:, file:) are
// refused. A bare host gets https; a host with a port or no dot gets http,
// because that is a machine on the local network.
export function normalizeUrl(raw) {
  let text = raw.trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    const host = text.match(/^([\w.-]+)(:\d+)?(?=[/?#]|$)/);
    if (!host) return null;
    const isLocal = Boolean(host[2]) || !host[1].includes(".");
    text = `${isLocal ? "http" : "https"}://${text}`;
  }
  try {
    const url = new URL(text);
    return ["http:", "https:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}
