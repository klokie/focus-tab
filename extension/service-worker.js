// The only writer of timer and sound state. Commands from every window go
// through one queue, so two windows clicking at once cannot race.

import {
  DEFAULTS,
  MAX_STATIONS,
  clampMinutes,
  clampVolume,
  idleTimer,
  pauseTimer,
  remainingMs,
  startTimer,
} from "./shared.js";
import {
  fetchEvents,
  fetchTasks,
  fetchWeather,
  findPlace,
  isCalendarAddress,
} from "./feeds.js";
import { startSync } from "./sync.js";
import { parseYouTube } from "./youtube.js";

const ALARM = "timer-end";
const LATE_MS = 60_000; // No chime for a session that ended while Chrome was closed.

let queue = Promise.resolve();
function enqueue(job) {
  const result = queue.then(job);
  queue = result.catch((error) => console.error(error));
  return result;
}

// --- Timer -----------------------------------------------------------------

async function loadTimer() {
  const { timer, settings } = await chrome.storage.local.get({
    timer: null,
    settings: DEFAULTS.settings,
  });
  return { timer: timer ?? idleTimer("focus", settings), settings };
}

async function saveTimer(timer) {
  if (timer.status === "running") {
    await chrome.alarms.create(ALARM, { when: timer.endsAt });
  } else {
    await chrome.alarms.clear(ALARM);
  }
  await chrome.storage.local.set({ timer });
}

// Ends the session if its time is up. Called by the alarm, by any open page
// that reaches zero first, and on startup; only the first call does anything.
async function finishIfDue() {
  const { timer, settings } = await loadTimer();
  if (timer.status !== "running" || remainingMs(timer) > 0) return false;
  const late = Date.now() - timer.endsAt > LATE_MS;
  await saveTimer(
    idleTimer(timer.phase === "focus" ? "break" : "focus", settings)
  );
  if (settings.chime && !late) await tellAudio({ command: "chime" });
  return true;
}

// --- Sound -----------------------------------------------------------------
// One offscreen document plays all audio. Chrome allows only one per profile,
// so a second window cannot start a second copy. "On" lives in session storage:
// it is forgotten when Chrome quits, so sound never starts by itself.

async function hasAudioDocument() {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
  });
  return contexts.length > 0;
}

async function tellAudio(message) {
  if (!(await hasAudioDocument())) {
    await chrome.offscreen.createDocument({
      url: "offscreen.html",
      reasons: ["AUDIO_PLAYBACK"],
      justification: "Plays the rain sound and the end-of-session chime.",
    });
  }
  return chrome.runtime.sendMessage({ target: "audio", ...message });
}

async function setSound(on) {
  if (on) {
    await chrome.storage.session.remove("player"); // Closes a YouTube panel.
    const { volume } = await chrome.storage.local.get({
      volume: DEFAULTS.volume,
    });
    const reply = await tellAudio({ command: "play", volume });
    await chrome.storage.session.set({ soundOn: reply.playing });
    return;
  }
  await chrome.storage.session.set({ soundOn: false });
  if (!(await hasAudioDocument())) return;
  const reply = await tellAudio({ command: "stop" });
  if (reply.idle) await chrome.offscreen.closeDocument();
}

async function setVolume(value) {
  const volume = clampVolume(value);
  await chrome.storage.local.set({ volume });
  if (await hasAudioDocument()) await tellAudio({ command: "volume", volume });
}

// --- Settings --------------------------------------------------------------

async function configure({
  stations,
  settings,
  placeName,
  wallpaper,
  connections,
}) {
  const saved = await chrome.storage.local.get({ place: DEFAULTS.place });
  const wanted = placeName.trim();
  const place =
    !wanted || wanted === saved.place.name
      ? saved.place
      : await findPlace(wanted);
  const cleanStations = stations
    .slice(0, MAX_STATIONS)
    .filter(({ url }) => parseYouTube(url));
  const cleanSettings = {
    focusMinutes: clampMinutes(
      settings.focusMinutes,
      DEFAULTS.settings.focusMinutes
    ),
    breakMinutes: clampMinutes(
      settings.breakMinutes,
      DEFAULTS.settings.breakMinutes
    ),
    chime: Boolean(settings.chime),
  };
  const { timer } = await loadTimer();
  await chrome.storage.local.set({
    stations: cleanStations,
    settings: cleanSettings,
    place,
    wallpaper: Boolean(wallpaper),
    connections: {
      todoistToken: connections.todoistToken.trim(),
      calendars: connections.calendars.filter(isCalendarAddress),
    },
  });
  // New lengths apply at once to an idle timer; a session in progress keeps its own.
  if (timer.status === "idle") {
    await saveTimer(idleTimer(timer.phase, cleanSettings));
  }
}

// --- Feeds -----------------------------------------------------------------
// The worker fetches; every window draws the stored answer. Pages ask for a
// refresh when they are looked at, so nothing is fetched while no tab is open.

const MINUTE = 60_000;
const feeds = {
  weatherFeed: {
    maxAge: 15 * MINUTE,
    input: ({ place }) => place,
    load: fetchWeather,
  },
  tasksFeed: {
    maxAge: MINUTE,
    input: ({ connections }) => connections.todoistToken,
    load: fetchTasks,
  },
  eventsFeed: {
    maxAge: 5 * MINUTE,
    input: ({ connections }) =>
      connections.calendars.length ? connections.calendars : null,
    load: fetchEvents,
  },
};
const loading = new Map(); // Feed name to the source being loaded.

async function fingerprint(input) {
  const bytes = new TextEncoder().encode(JSON.stringify(input));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash).slice(0, 8)).join(".");
}

async function refreshFeed(name) {
  const { maxAge, input: pick, load } = feeds[name];
  const readInput = async () =>
    pick(
      await chrome.storage.local.get({
        place: DEFAULTS.place,
        connections: DEFAULTS.connections,
      })
    );
  const input = await readInput();
  const { [name]: previous } = await chrome.storage.local.get({ [name]: null });
  if (!input) {
    if (previous) await chrome.storage.local.set({ [name]: null });
    return;
  }
  const source = await fingerprint(input);
  const same = previous?.source === source;
  if (same && Date.now() - previous.at < maxAge) return;
  if (loading.get(name) === source) return;
  loading.set(name, source);
  let answer;
  try {
    answer = { data: await load(input), error: "" };
  } catch (error) {
    // Keep showing the last good answer, with the reason it is old.
    answer = { data: same ? previous.data : null, error: error.message };
  }
  if (loading.get(name) === source) loading.delete(name);
  // Settings may have changed during the request.
  const current = await readInput();
  if (!current || (await fingerprint(current)) !== source) return;
  await chrome.storage.local.set({
    [name]: { ...answer, source, at: Date.now() },
  });
}

function refreshFeeds() {
  for (const name of Object.keys(feeds)) {
    refreshFeed(name).catch((error) => console.error(error));
  }
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && ("place" in changes || "connections" in changes)) {
    refreshFeeds();
  }
});

// --- Wiring ----------------------------------------------------------------

const commands = {
  "timer-start": async () => {
    const { timer } = await loadTimer();
    await saveTimer(startTimer(timer));
  },
  "timer-pause": async () => {
    if (await finishIfDue()) return;
    const { timer } = await loadTimer();
    await saveTimer(pauseTimer(timer));
  },
  "timer-reset": async () => {
    const { timer, settings } = await loadTimer();
    await saveTimer(idleTimer(timer.phase, settings));
  },
  "timer-phase": async ({ phase }) => {
    const { settings } = await loadTimer();
    await saveTimer(idleTimer(phase === "break" ? "break" : "focus", settings));
  },
  "timer-due": finishIfDue,
  "sound-on": () => setSound(true),
  "sound-off": () => setSound(false),
  "sound-volume": ({ volume }) => setVolume(volume),
  configure,
  // Not awaited: a slow network must not hold up the timer's queue.
  refresh: async () => refreshFeeds(),
};

chrome.runtime.onMessage.addListener((message, _sender, respond) => {
  if (message.target !== "worker" || !Object.hasOwn(commands, message.command))
    return;
  enqueue(() => commands[message.command](message)).then(
    () => respond({ ok: true }),
    (error) => respond({ ok: false, error: error.message })
  );
  return true; // Keep the channel open for the async reply.
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM) enqueue(finishIfDue);
});

// A new version may store different data in the feeds, so start them afresh.
chrome.runtime.onInstalled.addListener(async () => {
  await chrome.storage.local.remove([...Object.keys(feeds), "services"]);
  await chrome.storage.sync.remove("services"); // Links, before 1.3.
  refreshFeeds();
});

// Registered so the worker wakes with the browser; reconcile() below does the work.
chrome.runtime.onStartup.addListener(() => {});

// Runs each time Chrome starts the worker. Catches a session that ended while
// Chrome was closed, and an audio document that Chrome has shut down.
async function reconcile() {
  if (!(await finishIfDue())) await saveTimer((await loadTimer()).timer);
  const { soundOn } = await chrome.storage.session.get({ soundOn: false });
  if (soundOn && !(await hasAudioDocument())) {
    await chrome.storage.session.set({ soundOn: false });
  }
}
enqueue(reconcile);
startSync();
