import {
  DEFAULTS,
  MAX_STATIONS,
  PROJECTS,
  formatClock,
  idleTimer,
  remainingMs,
} from "./shared.js";
import { describeWeather, isCalendarAddress } from "./feeds.js";
import { WALLPAPERS } from "./wallpapers.js";
import { parseYouTube } from "./youtube.js";

const $ = (id) => document.getElementById(id);
const state = { ...DEFAULTS, timer: null, soundOn: false, player: null };

async function send(command, data = {}) {
  const reply = await chrome.runtime.sendMessage({
    target: "worker",
    command,
    ...data,
  });
  if (!reply?.ok) throw new Error(reply?.error ?? "No reply from Focus Tab.");
}

// --- Rendering -------------------------------------------------------------

const setText = (element, text) => {
  if (element.textContent !== text) element.textContent = text;
};

let reportedEnd = null;

function tick() {
  const now = new Date();
  setText(
    $("clock"),
    now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
  );
  setText(
    $("date"),
    now.toLocaleDateString([], {
      weekday: "long",
      month: "long",
      day: "numeric",
    })
  );

  const { timer } = state;
  const left = remainingMs(timer);
  setText($("remaining"), formatClock(left));
  $("stripe-spent").style.transform = `scaleX(${1 - left / timer.durationMs})`;

  // Whole minutes only: Chrome slows timers in hidden tabs to one a minute.
  const label = timer.phase === "break" ? "Break" : "Focus";
  const paused = timer.status === "paused" ? " (paused)" : "";
  const title =
    timer.status === "idle"
      ? "New Tab"
      : `${Math.ceil(left / 60_000)} min, ${label}${paused}`;
  if (document.title !== title) document.title = title;

  if (
    timer.status === "running" &&
    left === 0 &&
    reportedEnd !== timer.endsAt
  ) {
    reportedEnd = timer.endsAt;
    run("timer-due")();
  }
}

function renderTimer() {
  const { phase, status } = state.timer;
  $("start").hidden = status === "running";
  $("start").textContent = status === "paused" ? "Resume" : "Start";
  $("pause").hidden = status !== "running";
  $("phase-focus").setAttribute("aria-pressed", String(phase === "focus"));
  $("phase-break").setAttribute("aria-pressed", String(phase === "break"));
  tick();
}

function renderFocus() {
  const input = $("focus");
  // Never replace text under the cursor in the window being typed in.
  if (document.activeElement === input && document.hasFocus()) return;
  if (input.value !== state.focus) input.value = state.focus;
}

const formatTime = (time, timeZone) =>
  new Date(time).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  });

function outsideLink(text, url) {
  const link = document.createElement("a");
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = text;
  return link;
}

function renderWeather() {
  const { data } = state.weatherFeed ?? {};
  const degrees = (value) => `${Math.round(value)}°`;
  $("weather").textContent = data
    ? `${state.place.name} ${degrees(data.temperature)} ${describeWeather(
        data.code
      )}, ${degrees(data.low)} to ${degrees(data.high)}`
    : "";
  // In the place's own time. Far north, some of these do not happen every day.
  const sun = data?.sun ?? {};
  $("sun").textContent = [
    ["First light", sun.firstLight],
    ["sunrise", sun.sunrise],
    ["sunset", sun.sunset],
    ["last light", sun.lastLight],
  ]
    .filter(([, time]) => time)
    .map(([name, time]) => `${name} ${formatTime(time, data.timezone)}`)
    .join(", ");
}

const SHORT_LIST = 5;
const expanded = { tasks: false, events: false }; // For this tab only.

function renderRows(section, feed, rows, empty) {
  $(section).hidden = !feed;
  $("connect-hint").hidden = Boolean(state.tasksFeed || state.eventsFeed);
  if (!feed) return;
  const note = $(`${section}-note`);
  note.textContent = feed.error || (rows.length ? "" : empty);
  const more = $(`${section}-more`);
  more.hidden = rows.length <= SHORT_LIST;
  more.textContent = expanded[section]
    ? "Show fewer"
    : `Show all ${rows.length}`;
  more.setAttribute("aria-expanded", String(expanded[section]));
  const shown = expanded[section] ? rows : rows.slice(0, SHORT_LIST);
  note.previousElementSibling.replaceChildren(
    ...shown.map(({ mark, title, url, urgent }) => {
      const label = document.createElement("span");
      label.className = urgent ? "mark urgent" : "mark";
      label.textContent = mark;
      const item = document.createElement("li");
      item.append(label, outsideLink(title, url));
      return item;
    })
  );
}

function renderTasks() {
  const feed = state.tasksFeed;
  const rows = (feed?.data ?? []).map(({ title, url, priority }) => ({
    mark: `P${priority}`,
    urgent: priority === 1,
    title,
    url,
  }));
  renderRows("tasks", feed, rows, "Nothing due today.");
}

function renderEvents() {
  const feed = state.eventsFeed;
  const now = Date.now();
  const midnight = new Date().setHours(24, 0, 0, 0);
  const rows = (feed?.data ?? [])
    .filter(({ start, end, allDay }) => !allDay && (end > now || start >= now))
    .map(({ title, start, call }) => ({
      mark: `${start >= midnight ? "Tomorrow " : ""}${formatTime(start)}`,
      urgent: start <= now,
      title,
      url: call?.startsWith("https://") ? call : "https://calendar.google.com/",
    }));
  renderRows("events", feed, rows, "Nothing more today or tomorrow.");
}

// The boxes are laid out before the photo arrives, so nothing jumps when it does.
const showBoxes = (visible) =>
  document.documentElement.toggleAttribute("data-wallpaper", visible);

function renderWallpaper() {
  const show = state.wallpaper && WALLPAPERS.length > 0;
  $("credit").hidden = !show;
  if (!show) {
    $("wallpaper").removeAttribute("src");
    $("wallpaper").hidden = true;
    showBoxes(false);
    return;
  }
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const turn = today / 86_400_000 + state.wallpaperSkip;
  const photo = WALLPAPERS[turn % WALLPAPERS.length];
  $("credit-link").textContent = `${photo.title}, ${photo.credit}`;
  $("credit-link").href = photo.page;
  if ($("wallpaper").getAttribute("src") !== photo.src) {
    $("wallpaper").src = photo.src;
    showBoxes(true);
  }
}

const isPlaying = () => Boolean(state.soundOn || state.player);

function renderSound() {
  const known = state.stations.some(({ url }) => url === state.station);
  $("station").replaceChildren(
    new Option("Rain, built in", ""),
    ...state.stations.map(({ name, url }) => new Option(name, url))
  );
  $("station").value = known ? state.station : "";
  $("sound").textContent = isPlaying() ? "Stop" : "Play";
  $("volume").value = state.volume;
}

// A panel holds a lock for as long as it is open. Getting that lock means the
// panel was closed, however that happened.
async function watchPlayer(id) {
  await new Promise((done) => setTimeout(done, 100));
  await navigator.locks.request(`player ${id}`, { mode: "shared" }, () => {});
  const { player } = await chrome.storage.session.get("player");
  if (player === id) await chrome.storage.session.remove("player");
}

// --- Settings dialog -------------------------------------------------------

let settingsEdited = false;

function fillSettings() {
  settingsEdited = false;
  $("settings-error").textContent = "";
  $("station-rows").replaceChildren(
    ...Array.from({ length: MAX_STATIONS }, (_, index) => {
      const station = state.stations[index] ?? { name: "", url: "" };
      const row = document.createElement("div");
      row.className = "station-row";
      for (const [field, placeholder] of [
        ["name", "Name"],
        ["url", "Address"],
      ]) {
        const input = document.createElement("input");
        input.name = field;
        input.placeholder = placeholder;
        input.value = station[field];
        input.setAttribute("aria-label", `Sound ${index + 1} ${placeholder}`);
        row.append(input);
      }
      return row;
    })
  );
  $("focus-minutes").value = state.settings.focusMinutes;
  $("break-minutes").value = state.settings.breakMinutes;
  $("chime").checked = state.settings.chime;
  $("todoist-token").value = state.connections.todoistToken;
  $("calendars").value = state.connections.calendars.join("\n");
  $("place").value = state.place.name;
  $("use-wallpaper").checked = state.wallpaper;
}

function onSettingsChangedElsewhere() {
  if (!$("settings").open) return;
  if (settingsEdited) {
    $("settings-error").textContent =
      "These settings were changed in another window. Saving here replaces those changes.";
  } else {
    fillSettings();
  }
}

async function saveSettings(event) {
  event.preventDefault();
  const stations = [];
  for (const row of $("station-rows").children) {
    const [nameInput, urlInput] = row.children;
    const name = nameInput.value.trim();
    const url = urlInput.value.trim();
    urlInput.removeAttribute("aria-invalid");
    if (!name && !url) continue;
    if (!parseYouTube(url)) {
      urlInput.setAttribute("aria-invalid", "true");
      urlInput.focus();
      $("settings-error").textContent =
        "This needs the address of a YouTube video or playlist.";
      return;
    }
    stations.push({ name: name || "YouTube", url });
  }
  const calendars = $("calendars").value.split(/\s+/).filter(Boolean);
  if (!calendars.every(isCalendarAddress)) {
    $("calendars").focus();
    $("settings-error").textContent =
      "A calendar address starts with https://calendar.google.com/calendar/ical/ and ends with .ics.";
    return;
  }
  const settings = {
    focusMinutes: $("focus-minutes").value,
    breakMinutes: $("break-minutes").value,
    chime: $("chime").checked,
  };
  try {
    await send("configure", {
      stations,
      settings,
      placeName: $("place").value,
      wallpaper: $("use-wallpaper").checked,
      connections: { todoistToken: $("todoist-token").value, calendars },
    });
    $("settings").close();
  } catch (error) {
    $("settings-error").textContent = `Not saved. ${error.message}`;
  }
}

// --- Controls --------------------------------------------------------------

const on = (id, type, handler) => $(id).addEventListener(type, handler);

const run = (command, data) => async () => {
  $("notice").textContent = "";
  try {
    await send(command, data);
  } catch (error) {
    $("notice").textContent = error.message;
  }
};

on("start", "click", run("timer-start"));
on("pause", "click", run("timer-pause"));
on("reset", "click", run("timer-reset"));
on("phase-focus", "click", run("timer-phase", { phase: "focus" }));
on("phase-break", "click", run("timer-phase", { phase: "break" }));

let windowId;

async function playSound() {
  const station = $("station").value;
  if (station) {
    // First, and not awaited: Chrome opens the panel only straight after a click.
    const opened = chrome.sidePanel.open({ windowId });
    await chrome.storage.local.set({ station });
    await run("sound-off")();
    await opened.catch((error) => ($("notice").textContent = error.message));
    return;
  }
  await chrome.storage.local.set({ station });
  await run("sound-on")();
  const { soundOn } = await chrome.storage.session.get({ soundOn: false });
  if (!soundOn && !$("notice").textContent) {
    $("notice").textContent = "Chrome did not allow the sound to start.";
  }
}

on("sound", "click", async () => {
  if (!isPlaying()) return playSound();
  await chrome.storage.session.remove("player");
  await run("sound-off")();
});
on("station", "change", () => {
  if (isPlaying()) playSound();
  else chrome.storage.local.set({ station: $("station").value });
});
on("volume", "input", (event) =>
  run("sound-volume", { volume: event.target.value })()
);

on("focus", "input", (event) =>
  chrome.storage.local.set({ focus: event.target.value })
);
on("focus", "keydown", (event) => {
  if (event.key === "Enter" && !event.isComposing) {
    event.preventDefault();
    event.target.blur();
  }
});
// Pick up an edit made in another window while this field had the cursor.
on("focus", "blur", async (event) => {
  const { focus } = await chrome.storage.local.get({ focus: DEFAULTS.focus });
  event.target.value = focus;
});

for (const [section, render] of [
  ["tasks", renderTasks],
  ["events", renderEvents],
]) {
  on(`${section}-more`, "click", () => {
    expanded[section] = !expanded[section];
    render();
  });
}

on("wallpaper", "load", () => {
  $("wallpaper").hidden = !state.wallpaper;
});
on("wallpaper", "error", () => {
  $("wallpaper").hidden = true;
  $("wallpaper").removeAttribute("src"); // The next refresh tries again.
});
on("next-wallpaper", "click", () =>
  chrome.storage.local.set({ wallpaperSkip: state.wallpaperSkip + 1 })
);

on("open-settings", "click", () => {
  fillSettings();
  $("settings").showModal();
});
on("cancel-settings", "click", () => $("settings").close());
on("settings-form", "input", () => {
  settingsEdited = true;
});
on("settings-form", "submit", saveSettings);

// --- Start -----------------------------------------------------------------

function apply(values) {
  Object.assign(state, values);
  state.timer ??= idleTimer("focus", state.settings);
  if ("timer" in values) renderTimer();
  if ("focus" in values) renderFocus();
  if (
    ["soundOn", "player", "volume", "station", "stations"].some(
      (name) => name in values
    )
  ) {
    renderSound();
  }
  if (values.player) watchPlayer(values.player);
  if ("weatherFeed" in values || "place" in values) renderWeather();
  if ("tasksFeed" in values) renderTasks();
  if ("eventsFeed" in values) renderEvents();
  if ("wallpaper" in values || "wallpaperSkip" in values) renderWallpaper();
  if (
    ["stations", "settings", "place", "wallpaper", "connections"].some(
      (name) => name in values
    )
  ) {
    onSettingsChangedElsewhere();
  }
}

// Subscribe before the first read, so no change can fall between the two.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync") return; // Same names, different shape. See sync.js.
  const values = {};
  for (const [name, { newValue }] of Object.entries(changes)) {
    values[name] = newValue ?? DEFAULTS[name] ?? null;
  }
  apply(values);
});

apply({
  ...(await chrome.storage.local.get({ ...DEFAULTS, timer: null })),
  ...(await chrome.storage.session.get({ soundOn: false, player: null })),
});
setInterval(tick, 200);
document.addEventListener("visibilitychange", tick);

$("projects").append(
  ...PROJECTS.map(({ name, url }) => outsideLink(name, url))
);

function refresh() {
  if (document.hidden) return;
  chrome.windows.getCurrent().then(({ id }) => (windowId = id));
  renderEvents(); // Events end and days change without any new data.
  renderWallpaper();
  send("refresh").catch(() => {}); // The next minute tries again.
}
refresh();
setInterval(refresh, 60_000);
document.addEventListener("visibilitychange", refresh);
