// The YouTube player, in Chrome's side panel: always visible while it plays, as
// YouTube requires, and still there when tabs change.
//
// `player` in session storage names the one panel that may play. Each panel
// holds a lock with its own name, so an open tab notices when it is gone.

import { DEFAULTS } from "./shared.js";
import { embedUrl, identifyToYouTube, parseYouTube } from "./youtube.js";

const YOUTUBE = "https://www.youtube.com";
const $ = (id) => document.getElementById(id);
const me = crypto.randomUUID();
let playing = "";

function tell(message) {
  $("video").contentWindow?.postMessage(JSON.stringify(message), YOUTUBE);
}
const command = (func, ...args) => tell({ event: "command", func, args });

async function applyVolume() {
  const { volume } = await chrome.storage.local.get({
    volume: DEFAULTS.volume,
  });
  command("setVolume", Math.round(volume * 100));
}

async function load() {
  const { station, stations } = await chrome.storage.local.get({
    station: DEFAULTS.station,
    stations: DEFAULTS.stations,
  });
  if (station === playing) return;
  const source = parseYouTube(station);
  if (!source) {
    $("title").textContent = "Choose a sound on the new tab.";
    return;
  }
  playing = station;
  $("title").textContent =
    stations.find(({ url }) => url === station)?.name ?? "";
  $("problem").textContent = "";
  $("original").href = station;
  $("original").hidden = false;
  await chrome.storage.session.set({ player: me });
  await identifyToYouTube();
  $("video").src = embedUrl(source, location.origin);
  $("video").hidden = false;
}

// The player reports to its page only after being asked to.
$("video").addEventListener("load", () => tell({ event: "listening", id: me }));

window.addEventListener("message", ({ origin, source, data }) => {
  if (origin !== YOUTUBE || source !== $("video").contentWindow) return;
  let message;
  try {
    message = JSON.parse(data);
  } catch {
    return;
  }
  if (message.event === "onReady") {
    command("addEventListener", "onError");
    applyVolume();
  }
  if (message.event === "onError") {
    $("problem").textContent =
      "YouTube will not play this one here. Its owner may not allow it.";
  }
  const state = message.info?.playerState;
  if (state !== undefined) document.body.dataset.state = state; // 1 is playing.
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.volume) applyVolume();
  if (area === "local" && changes.station) load();
  // Stopped, or another window took over.
  if (area === "session" && changes.player && playing) {
    if (changes.player.newValue !== me) window.close();
  }
});

$("stop").addEventListener("click", () => window.close());

navigator.locks.request(`player ${me}`, async () => {
  await load();
  await new Promise(() => {}); // Held until this panel closes.
});
