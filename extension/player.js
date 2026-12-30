// The YouTube player. It runs in a small frame on the new tab ("#inline"), or in
// Chrome's side panel, where it survives closing the tab. Always visible, as
// YouTube requires.
//
// `player` in session storage names the one player that may play. Its owner
// holds a lock with that name, so any open tab notices when it is gone. The new
// tab does that for its own frame; the side panel does it here.

import { DEFAULTS, pickStation } from "./shared.js";
import { embedUrl, identifyToYouTube, parseYouTube } from "./youtube.js";

const YOUTUBE = "https://www.youtube.com";
const $ = (id) => document.getElementById(id);
const me = crypto.randomUUID();
const inline = location.hash === "#inline";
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
  const chosen = pickStation(
    await chrome.storage.local.get({
      station: DEFAULTS.station,
      stations: DEFAULTS.stations,
    })
  );
  if (!chosen || chosen.url === playing) return;
  const source = parseYouTube(chosen.url);
  playing = chosen.url;
  $("title").textContent = chosen.name;
  $("problem").textContent = "";
  $("original").href = chosen.url;
  $("original").hidden = false;
  if (!inline) await chrome.storage.session.set({ player: me });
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
    if (inline) $("video").hidden = true; // No room for both.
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
  if (area === "session" && changes.player && playing && !inline) {
    if (changes.player.newValue !== me) window.close();
  }
});

$("stop").addEventListener("click", () => window.close());

document.body.classList.toggle("inline", inline);
if (inline) {
  load();
} else {
  navigator.locks.request(`player ${me}`, async () => {
    await load();
    await new Promise(() => {}); // Held until this panel closes.
  });
}
