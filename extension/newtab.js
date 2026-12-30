import {
  DEFAULTS,
  MAX_SERVICES,
  PROJECTS,
  formatClock,
  idleTimer,
  normalizeUrl,
  remainingMs,
} from "./shared.js";
import { describeWeather, isCalendarAddress } from "./feeds.js";
import { WALLPAPERS } from "./wallpapers.js";

const $ = (id) => document.getElementById(id);
const state = { ...DEFAULTS, timer: null, soundOn: false };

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

function renderServices() {
  $("services").replaceChildren(
    ...state.services.map(({ name, url }) => {
      const { host } = new URL(url);
      const link = document.createElement("a");
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      const label = document.createElement("span");
      label.className = "name";
      label.textContent = name || host;
      const where = document.createElement("span");
      where.className = "host";
      where.textContent = host;
      link.append(label, where);
      const item = document.createElement("li");
      item.append(link);
      return item;
    })
  );
}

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
}

function renderRows(section, feed, rows, empty) {
  $(section).hidden = !feed;
  if (!feed) return;
  const note = $(`${section}-note`);
  note.textContent = feed.error || (rows.length ? "" : empty);
  note.previousElementSibling.replaceChildren(
    ...rows.map(({ mark, title, url, urgent }) => {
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

const MAX_EVENTS = 5;

function renderEvents() {
  const feed = state.eventsFeed;
  const now = Date.now();
  const midnight = new Date().setHours(24, 0, 0, 0);
  const rows = (feed?.data ?? [])
    .filter(({ start, end }) => end > now || start >= now)
    .slice(0, MAX_EVENTS)
    .map(({ title, start, allDay, call }) => {
      const time = allDay
        ? "All day"
        : new Date(start).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          });
      return {
        mark: start >= midnight ? `Tomorrow ${time.toLowerCase()}` : time,
        urgent: !allDay && start <= now,
        title,
        url: normalizeUrl(call ?? "") ?? "https://calendar.google.com/",
      };
    });
  renderRows("events", feed, rows, "Nothing more today or tomorrow.");
}

// Light text only once there is a photo behind it.
function showPhoto(visible) {
  $("wallpaper").hidden = !visible;
  document.documentElement.toggleAttribute("data-wallpaper", visible);
}

function renderWallpaper() {
  const show = state.wallpaper && WALLPAPERS.length > 0;
  $("credit").hidden = !show;
  if (!show) {
    $("wallpaper").removeAttribute("src");
    showPhoto(false);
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
  }
}

function renderSound() {
  $("sound").textContent = state.soundOn ? "Stop rain" : "Play rain";
  $("volume").value = state.volume;
}

// --- Settings dialog -------------------------------------------------------

let settingsEdited = false;

function fillSettings() {
  settingsEdited = false;
  $("settings-error").textContent = "";
  $("service-rows").replaceChildren(
    ...Array.from({ length: MAX_SERVICES }, (_, index) => {
      const service = state.services[index] ?? { name: "", url: "" };
      const row = document.createElement("div");
      row.className = "service-row";
      for (const [field, placeholder] of [
        ["name", "Name"],
        ["url", "Address"],
      ]) {
        const input = document.createElement("input");
        input.name = field;
        input.placeholder = placeholder;
        input.value = service[field];
        input.setAttribute("aria-label", `Link ${index + 1} ${placeholder}`);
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
  const services = [];
  for (const row of $("service-rows").children) {
    const [nameInput, urlInput] = row.children;
    const name = nameInput.value.trim();
    const url = normalizeUrl(urlInput.value);
    urlInput.removeAttribute("aria-invalid");
    if (!name && !urlInput.value.trim()) continue;
    if (!url) {
      urlInput.setAttribute("aria-invalid", "true");
      urlInput.focus();
      $("settings-error").textContent =
        "This link needs a web address, such as https://example.com.";
      return;
    }
    services.push({ name, url });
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
      services,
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

on("sound", "click", async () => {
  const turnOn = !state.soundOn;
  await run(turnOn ? "sound-on" : "sound-off")();
  const { soundOn } = await chrome.storage.session.get({ soundOn: false });
  if (turnOn && !soundOn && !$("notice").textContent) {
    $("notice").textContent = "Chrome did not allow the sound to start.";
  }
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

on("wallpaper", "load", () => showPhoto(state.wallpaper));
on("wallpaper", "error", () => showPhoto(false));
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
  if ("services" in values) renderServices();
  if ("soundOn" in values || "volume" in values) renderSound();
  if ("weatherFeed" in values || "place" in values) renderWeather();
  if ("tasksFeed" in values) renderTasks();
  if ("eventsFeed" in values) renderEvents();
  if ("wallpaper" in values || "wallpaperSkip" in values) renderWallpaper();
  if (
    ["services", "settings", "place", "wallpaper", "connections"].some(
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
  ...(await chrome.storage.session.get({ soundOn: false })),
});
setInterval(tick, 200);
document.addEventListener("visibilitychange", tick);

$("projects").append(
  ...PROJECTS.map(({ name, url }) => outsideLink(name, url))
);

function refresh() {
  if (document.hidden) return;
  renderEvents(); // Events end and days change without any new data.
  renderWallpaper();
  send("refresh").catch(() => {}); // The next minute tries again.
}
refresh();
setInterval(refresh, 60_000);
document.addEventListener("visibilitychange", refresh);
