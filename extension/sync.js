// Carries preferences between computers through Chrome's own sync. The page and
// worker only ever use local storage; this file copies between the two, newest
// change wins. Todoist and calendar secrets are deliberately not in the list.

const SYNCED = ["focus", "stations", "settings", "place", "wallpaper"];
const PUSH_DELAY = 2000; // Typing saves on every letter; Chrome limits sync writes.

const readStamps = async () =>
  (await chrome.storage.local.get({ syncStamps: {} })).syncStamps;

async function pull() {
  const remote = await chrome.storage.sync.get(SYNCED);
  const stamps = await readStamps();
  const newer = Object.entries(remote).filter(
    ([name, { at }]) => at > (stamps[name] ?? 0)
  );
  if (!newer.length) return;
  const values = { syncStamps: stamps };
  for (const [name, { value, at }] of newer) {
    values[name] = value;
    stamps[name] = at;
  }
  // Writing the stamps in the same call marks this change as a pull, below.
  await chrome.storage.local.set(values);
}

async function push() {
  const stamps = await readStamps();
  const remote = await chrome.storage.sync.get(SYNCED);
  const local = await chrome.storage.local.get(SYNCED);
  const values = {};
  for (const [name, value] of Object.entries(local)) {
    const at = stamps[name] ?? 0;
    if (at > (remote[name]?.at ?? 0)) values[name] = { value, at };
  }
  if (Object.keys(values).length) await chrome.storage.sync.set(values);
}

let queue = Promise.resolve();
const enqueue = (job) => {
  queue = queue.then(job).catch((error) => console.warn("Sync:", error));
};

let timer;
export function startSync() {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync") enqueue(pull);
    if (area !== "local" || "syncStamps" in changes) return;
    const changed = SYNCED.filter((name) => name in changes);
    if (!changed.length) return;
    const at = Date.now();
    enqueue(async () => {
      const syncStamps = await readStamps();
      for (const name of changed) syncStamps[name] = at;
      await chrome.storage.local.set({ syncStamps });
    });
    clearTimeout(timer);
    timer = setTimeout(() => enqueue(push), PUSH_DELAY);
  });
  enqueue(pull);
  enqueue(push);
}
