// End-to-end check in real Chrome with a throwaway profile. No dependencies.
//   node verify.mjs [--shots DIR] [youtube] [today] [sync] [session] [closed]
// CHROME=/path/to/chrome picks the browser. The scenarios run side by side, each
// in its own Chrome, and take about a minute: two wait out a real session.

import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const MAC = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const CHROME =
  process.env.CHROME ??
  (process.platform === "darwin" ? MAC : "/usr/bin/google-chrome");
const EXTENSION = resolve(import.meta.dirname, "../extension");
const args = process.argv.slice(2);
const SHOTS = args.includes("--shots")
  ? args.splice(args.indexOf("--shots"), 2)[1]
  : null;

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(probe, ms = 4000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await probe();
    if (value || Date.now() > deadline) return value;
    await sleep(50);
  }
}

// --- A minimal DevTools client ---------------------------------------------

async function launch(profile) {
  const chrome = spawn(
    CHROME,
    [
      "--headless=new",
      "--remote-debugging-pipe",
      "--enable-unsafe-extension-debugging",
      "--no-first-run",
      "--no-default-browser-check",
      "--window-size=1280,860",
      `--user-data-dir=${profile}`,
      ...(process.env.CHROME_FLAGS?.split(" ") ?? []),
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] }
  );
  const exited = new Promise((done) => chrome.on("exit", done));
  // The pipes reset when Chrome quits; `exited` covers that.
  for (const pipe of [chrome.stdio[3], chrome.stdio[4]])
    pipe.on("error", () => {});
  exited.then((code) => {
    for (const { fail } of pending.values()) {
      fail(new Error(`Chrome exited with code ${code}`));
    }
  });
  const pending = new Map();
  const consoleErrors = [];
  let nextId = 1;
  let buffered = "";
  chrome.stdio[4].on("data", (chunk) => {
    const parts = (buffered + chunk).split("\0");
    buffered = parts.pop();
    for (const part of parts) {
      const message = JSON.parse(part);
      if (message.id) {
        const { done, fail } = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) fail(new Error(message.error.message));
        else done(message.result);
      } else if (message.method === "Runtime.exceptionThrown") {
        const { text, exception } = message.params.exceptionDetails;
        consoleErrors.push(exception?.description ?? text);
      } else if (
        message.method === "Log.entryAdded" &&
        message.params.entry.level === "error"
      ) {
        consoleErrors.push(message.params.entry.text);
      }
    }
  });
  const cdp = (method, params = {}, sessionId) =>
    new Promise((done, fail) => {
      const id = nextId++;
      pending.set(id, { done, fail });
      chrome.stdio[3].write(
        `${JSON.stringify({ id, method, params, sessionId })}\0`
      );
    });

  const targets = async () =>
    (await cdp("Target.getTargets", { filter: [{}] })).targetInfos;

  async function attach(targetId) {
    const { sessionId } = await cdp("Target.attachToTarget", {
      targetId,
      flatten: true,
    });
    const call = (method, params) => cdp(method, params, sessionId);
    await call("Runtime.enable");
    await call("Log.enable");
    async function evaluate(expression) {
      const { result, exceptionDetails } = await call("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (exceptionDetails) {
        throw new Error(
          exceptionDetails.exception?.description ?? exceptionDetails.text
        );
      }
      return result.value;
    }
    const detach = () => cdp("Target.detachFromTarget", { sessionId });
    return { targetId, call, evaluate, detach };
  }

  async function openWindow() {
    const { targetId } = await cdp("Target.createTarget", {
      url: "chrome://newtab/",
      newWindow: true,
    });
    const page = await attach(targetId);
    const ready = `document.querySelector("#remaining")?.textContent`;
    page.ready = () => until(() => page.evaluate(ready).catch(() => ""));
    page.text = (selector) =>
      page.evaluate(`document.querySelector("${selector}").textContent`);
    page.value = (selector) =>
      page.evaluate(`document.querySelector("${selector}").value`);
    page.visible = (selector) =>
      page.evaluate(`!document.querySelector("${selector}").hidden`);
    page.click = async (selector) => {
      const box = await page.evaluate(`(() => {
        const target = document.querySelector("${selector}");
        target.scrollIntoView({ block: "nearest" });
        const r = target.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      })()`);
      for (const type of ["mousePressed", "mouseReleased"]) {
        await page.call("Input.dispatchMouseEvent", {
          type,
          ...box,
          button: "left",
          clickCount: 1,
        });
      }
    };
    page.fill = async (selector, text) => {
      await page.evaluate(`document.querySelector("${selector}").select()`);
      await page.evaluate(`document.querySelector("${selector}").focus()`);
      await page.call("Input.insertText", { text });
    };
    page.shot = async (name) => {
      if (!SHOTS) return;
      const { data } = await page.call("Page.captureScreenshot");
      writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
    };
    page.reload = async () => {
      await page.evaluate("window.stale = true");
      await page.call("Page.reload");
      await until(() => page.evaluate("!window.stale").catch(() => false));
      await page.ready();
    };
    page.close = () => cdp("Target.closeTarget", { targetId });
    await page.ready();
    return page;
  }

  const { id } = await cdp("Extensions.loadUnpacked", { path: EXTENSION });
  const { product } = await cdp("Browser.getVersion");
  return {
    id,
    product,
    cdp,
    targets,
    attach,
    openWindow,
    consoleErrors,
    async quit() {
      await cdp("Browser.close").catch(() => {});
      await exited;
    },
  };
}

// --- Helpers for this extension --------------------------------------------

// Chrome lists each page twice, as the page and as the "tab" that holds it.
const audioTargets = async (chrome) =>
  (await chrome.targets()).filter(
    ({ type, url }) => type !== "tab" && url.endsWith("/offscreen.html")
  );

const seconds = (clock) => {
  const [minutes, rest] = clock.split(":").map(Number);
  return minutes * 60 + rest;
};
const both = (a, b, probe) => Promise.all([probe(a), probe(b)]);

const clock = (page) => page.text("#remaining");
const stations = (page) =>
  page.evaluate(
    `[...document.querySelectorAll("#station option")].map((o) => o.text + " " + o.value)`
  );

async function setSettings(page, rows, focusMinutes) {
  await page.click("#open-settings");
  for (const [index, [name, url]] of rows.entries()) {
    const row = `.station-row:nth-child(${index + 1})`;
    await page.fill(`${row} [name=name]`, name);
    await page.fill(`${row} [name=url]`, url);
  }
  await page.fill("#focus-minutes", String(focusMinutes));
}

// --- Scenarios -------------------------------------------------------------

const scenarios = {
  // Plays a real YouTube video, in the tab and in the side panel.
  async youtube({ start, check, agree }) {
    const chrome = await start();
    const a = await chrome.openWindow();
    const b = await chrome.openWindow();
    const label = (page) => page.text("#sound");
    const frames = (page) =>
      page.evaluate(`document.querySelectorAll("#inline iframe").length`);
    const frameCounts = async (...expected) =>
      until(
        async () => (await both(a, b, frames)).join() === expected.join(),
        6000
      );
    const panels = async () =>
      (await chrome.targets()).filter(
        ({ type, url }) => type !== "tab" && url.endsWith("/player.html")
      );
    const playState = `document.querySelector("#inline iframe")?.contentDocument.body.dataset.state`;
    const plays = (page) =>
      until(async () => (await page.evaluate(playState)) === "1", 20_000);

    await a.click("#sound");
    await agree("both windows show it playing", a, b, label, "Stop");
    check("one player, in A", await frameCounts(1, 0));
    check(
      "YouTube plays in the tab",
      await plays(a),
      `state ${await a.evaluate(playState)}`
    );
    const size = await a.evaluate(`(() => {
      const outer = document.querySelector("#inline iframe");
      const inner = outer.contentDocument.querySelector("#video");
      return [outer, inner].flatMap((e) => {
        const r = e.getBoundingClientRect();
        return [r.width, r.height];
      });
    })()`);
    check(
      "player is 200 by 200",
      size.every((side) => side === 200),
      size.join(" x ")
    );
    await sleep(3500); // YouTube's controls fade.
    await a.shot("8-inline");
    await a.evaluate(`(() => {
      const list = document.querySelector("#station");
      list.selectedIndex = 1;
      list.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
    check(
      "another sound replaces it",
      await until(() =>
        a.evaluate(
          `document.querySelector("#inline iframe").contentDocument.querySelector("#video").src.includes("2cLQjwf4Y9g")`
        )
      )
    );
    check("and plays", await plays(a));

    await a.click("#to-panel");
    const panel = await until(async () => (await panels())[0], 6000);
    check(
      "moves to the side panel",
      Boolean(panel) && (await frameCounts(0, 0))
    );
    await agree("still playing", a, b, label, "Stop");
    const inside = await chrome.attach(panel.targetId);
    check(
      "YouTube plays in the panel",
      await until(
        async () =>
          (await inside.evaluate("document.body.dataset.state")) === "1",
        20_000
      )
    );
    await b.click("#sound");
    await agree("stop from the other window", a, b, label, "Play");
    check("panel is gone", await until(async () => !(await panels()).length));

    await both(a, b, (page) => page.click("#sound"));
    check(
      "play clicked in both at once leaves one player",
      await until(async () => {
        const [inA, inB] = await both(a, b, frames);
        return inA + inB === 1;
      })
    );
    await agree("both show it", a, b, label, "Stop");
    await both(a, b, (page) => page.reload());
    await agree("reloading the tab counts as stop", a, b, label, "Play");
  },

  // Tasks and events are written straight to storage: the test has no accounts.
  // Weather and the photo come from the real services.
  async today({ start, check, agree }) {
    const chrome = await start();
    const a = await chrome.openWindow();
    const b = await chrome.openWindow();
    const rows = (id) => (page) =>
      page.evaluate(
        `[...document.querySelectorAll("#${id} li")].map((li) => li.textContent)`
      );
    check(
      "weather arrives",
      await until(() => a.text("#weather"), 15_000),
      await a.text("#weather")
    );
    const times = (await a.text("#sun")).match(/\d\d:\d\d/g) ?? [];
    check(
      "sun times in order",
      times.length === 4 && times.join() === times.toSorted().join(),
      await a.text("#sun")
    );
    const tips = await a.evaluate(
      `[...document.querySelectorAll(".reading")].map((e) => e.title).join("; ")`
    );
    check(
      "icons have tooltips",
      /^[A-Z][a-z ]+, -?\d+°; .*First light \d.*Last light \d/.test(tips),
      tips
    );
    check(
      "photo loads",
      await until(() => a.visible("#wallpaper"), 20_000),
      await a.text("#credit-link")
    );
    check(
      "nothing shown for accounts that are not connected",
      !(await a.visible("#tasks")) && !(await a.visible("#events"))
    );
    const saveLinks = (text) =>
      a.evaluate(`(() => {
      document.querySelector("#open-settings").click();
      document.querySelector("#links").value = ${JSON.stringify(text)};
      document.querySelector("#settings-form").requestSubmit();
    })()`);
    await saveLinks("Bad javascript:alert(1)");
    check(
      "unusable link refused",
      (await a.text("#settings-error")).startsWith("Each link")
    );
    await a.evaluate(`document.querySelector("#settings").close()`);
    await saveLinks("My server https://server.example:9443/");
    const lastLink = `(() => { const l = document.querySelector("#projects a:last-child"); return l.textContent + " " + l.href; })()`;
    check(
      "own link in the footer of both windows",
      await until(
        async () =>
          (await b.evaluate(lastLink)) ===
          "My server https://server.example:9443/"
      ),
      await b.evaluate(lastLink)
    );
    check(
      "own link not synced",
      !("links" in (await a.evaluate("chrome.storage.sync.get()")))
    );
    await a.evaluate(`(async () => {
      const at = Date.now();
      const event = (title, from, to) =>
        ({ title, start: at + from * 60000, end: at + to * 60000, allDay: false });
      await chrome.storage.local.set({
        tasksFeed: { error: "", at, source: "", data: [
          { title: "Pay the invoice", url: "https://app.todoist.com/app/task/1", priority: 1 },
          { title: "<b>Book</b> a rehearsal", url: "https://app.todoist.com/app/task/2", priority: 3 },
        ]},
        eventsFeed: { error: "", at, source: "", data: [
          event("Already over", -60, -30), event("On now", -10, 20),
          { ...event("Birthday", -60, 600), allDay: true },
        ]},
      });
    })()`);
    await agree("tasks in both, as plain text", a, b, rows("task-list"), [
      "P1Pay the invoice",
      "P3<b>Book</b> a rehearsal",
    ]);
    check(
      "finished and all-day events are dropped",
      (await rows("event-list")(b)).length === 1
    );
    await a.shot("5-today");
    await a.evaluate(`chrome.storage.local.set({
      tasksFeed: { error: "", at: Date.now(), source: "", data:
        Array.from({ length: 8 }, (_, n) => ({
          title: "Task " + n, url: "https://app.todoist.com/app/task/" + n, priority: 2,
        })) },
    })`);
    const count = async (page) => (await rows("task-list")(page)).length;
    await agree("a long list starts at five", a, b, count, 5);
    await a.click("#tasks-more");
    check(
      "and expands in that tab only",
      (await count(a)) === 8 && (await count(b)) === 5
    );
    await a.shot("7-expanded");
    await a.click("#open-settings");
    await a.fill("#calendars", "https://example.com/private.ics");
    await a.click("#settings-form [type=submit]");
    await sleep(300);
    check(
      "an address outside Google Calendar is refused",
      await a.evaluate(`document.querySelector("#settings").open`)
    );
    await a.shot("6-settings");
    await a.fill("#calendars", "");
    await a.fill("#todoist-token", "not-a-real-token");
    await a.fill("#place", "Göteborg");
    await a.click("#settings-form [type=submit]");
    check(
      "a new place changes the weather",
      await until(
        async () => /^Göteborg.*\d/.test(await b.text("#weather")),
        15_000
      ),
      await b.text("#weather")
    );
    check(
      "a refused token is explained",
      await until(
        async () => (await b.text("#tasks-note")).includes("refused"),
        15_000
      )
    );
    const synced = async () =>
      a.evaluate("chrome.storage.sync.get().then(JSON.stringify)");
    check(
      "preferences reach Chrome sync",
      await until(async () => (await synced()).includes('"place"'), 6000)
    );
    check("the token does not", !(await synced()).includes("not-a-real"));
    await a.evaluate(`chrome.storage.sync.set({
      focus: { value: "From the other Mac", at: Date.now() + 1000 },
    })`);
    await agree(
      "a change from another computer appears",
      a,
      b,
      (page) => page.value("#focus"),
      "From the other Mac"
    );
    check(
      "no page errors",
      !chrome.consoleErrors.length,
      chrome.consoleErrors.join("; ")
    );
  },

  async sync({ start, check, agree }) {
    let chrome = await start();
    let a = await chrome.openWindow();
    const b = await chrome.openWindow();
    const windowOf = (page) =>
      chrome.cdp("Browser.getWindowForTarget", { targetId: page.targetId });
    const ids = (await both(a, b, windowOf)).map(({ windowId }) => windowId);
    check("two separate Chrome windows", ids[0] !== ids[1], ids.join(" / "));
    await agree("timer starts at 25:00", a, b, clock, "25:00");
    await a.shot("1-idle");

    const focus = (page) => page.value("#focus");
    await a.fill("#focus", "Finish the focus tab");
    await agree("focus typed in A", a, b, focus, "Finish the focus tab");
    await a.evaluate("document.activeElement.blur()");
    await b.fill("#focus", "Second thoughts");
    await agree("focus replaced from B", a, b, focus, "Second thoughts");
    await b.evaluate("document.activeElement.blur()");

    await setSettings(
      a,
      [["Bad", "https://example.com/watch?v=jn1PIHAp1UM"]],
      25
    );
    await a.click("#settings-form [type=submit]");
    await sleep(300);
    check(
      "an address outside YouTube is refused",
      (await a.evaluate(`document.querySelector("#settings").open`)) &&
        (await a.text("#settings-error")).length > 0
    );
    await a.shot("2-settings");
    await a.click("#cancel-settings");
    const edited = [
      ["Shore", "https://youtu.be/6jW4CZ-AoOg"],
      ["Lists", "youtube.com/playlist?list=PLC77007E23FF423C6"],
    ];
    const isEdited = async (page) =>
      (await stations(page)).slice(0, 2).join() ===
      "Shore https://youtu.be/6jW4CZ-AoOg,Lists youtube.com/playlist?list=PLC77007E23FF423C6";
    await setSettings(b, edited, 1);
    await b.click("#settings-form [type=submit]");
    await agree("sounds edited in B", a, b, isEdited, true);
    await agree("new session length reaches both", a, b, clock, "01:00");

    const pages = async () =>
      (await chrome.targets()).filter(({ type }) => type === "page");
    const before = (await pages()).map(({ targetId }) => targetId);
    await a.click("#projects a");
    const opened = await until(async () =>
      (await pages()).find(({ targetId }) => !before.includes(targetId))
    );
    check(
      "link opens in a new tab, Focus Tab stays",
      Boolean(opened),
      opened?.url
    );
    await chrome.cdp("Target.closeTarget", { targetId: opened.targetId });

    const startLabel = (page) => page.text("#start");
    const isRunning = (page) => page.visible("#pause");
    await both(a, b, (page) => page.click("#start"));
    await agree("start, clicked in both at once", a, b, isRunning, true);
    await sleep(2500);
    const running = (await both(a, b, clock)).map(seconds);
    check(
      "remaining time agrees while running",
      Math.abs(running[0] - running[1]) <= 1 && running[0] < 59,
      running.join(" / ")
    );
    await a.shot("3-running");
    if (SHOTS) {
      await a.call("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-color-scheme", value: "dark" }],
      });
      await a.shot("4-dark");
      await a.call("Emulation.setEmulatedMedia", { features: [] });
    }
    await b.click("#pause");
    await agree("paused in B", a, b, startLabel, "Resume");
    const pausedAt = await clock(a);
    await sleep(1500);
    await agree("paused time holds", a, b, clock, pausedAt);
    await both(a, b, (page) => page.reload());
    await agree("paused time survives reload", a, b, clock, pausedAt);
    await agree("focus survives reload", a, b, focus, "Second thoughts");
    await agree("sounds survive reload", a, b, isEdited, true);
    await a.click("#start");
    await sleep(1200);
    await both(a, b, (page) => page.reload());
    const resumed = (await both(a, b, clock)).map(seconds);
    check(
      "running timer survives reload",
      Math.abs(resumed[0] - resumed[1]) <= 1 &&
        resumed[0] < seconds(pausedAt) &&
        (await isRunning(a)),
      resumed.join(" / ")
    );
    await a.click("#reset");
    await agree("reset in A", a, b, clock, "01:00");
    await agree("reset stops both", a, b, startLabel, "Start");

    await a.click("#sound");
    await until(async () => (await a.text("#sound")) === "Stop");
    await chrome.quit();
    chrome = await start();
    a = await chrome.openWindow();
    check(
      "focus and sounds survive a Chrome restart",
      (await focus(a)) === "Second thoughts" && (await isEdited(a))
    );
    await sleep(500);
    check(
      "sound stays off after a Chrome restart",
      (await a.text("#sound")) === "Play"
    );
  },

  async session({ start, check, agree }) {
    const chrome = await start();
    const a = await chrome.openWindow();
    const b = await chrome.openWindow();
    await setSettings(a, [], 1);
    await a.click("#settings-form [type=submit]");
    await agree("one-minute session", a, b, clock, "01:00");
    await a.click("#start");
    await sleep(50_000);
    check("still running", await b.visible("#pause"));
    await until(() => a.visible("#start"), 15_000);
    await agree("both move to break at zero", a, b, clock, "05:00");
    check(
      "one chime",
      await until(async () => (await audioTargets(chrome)).length === 1)
    );
  },

  async closed({ start, check }) {
    const chrome = await start();
    let a = await chrome.openWindow();
    await setSettings(a, [], 1);
    await a.click("#settings-form [type=submit]");
    await until(async () => (await clock(a)) === "01:00");
    await a.click("#start");
    await until(() => a.visible("#pause"));
    await a.close();
    await sleep(55_000);
    check(
      "no audio page before the end",
      (await audioTargets(chrome)).length === 0
    );
    const chimed = await until(
      async () => (await audioTargets(chrome)).length === 1,
      8000
    );
    check("chime plays with no Focus Tab open", chimed);
    a = await chrome.openWindow();
    check(
      "timer has moved to break",
      (await clock(a)) === "05:00",
      await clock(a)
    );
  },
};

// --- Runner ----------------------------------------------------------------

async function runScenario(name) {
  const profile = mkdtempSync(join(tmpdir(), "focus-tab-"));
  const lines = [];
  const browsers = [];
  let failed = 0;
  const check = (title, ok, detail = "") => {
    if (!ok) failed++;
    lines.push(
      `${ok ? "PASS" : "FAIL"}  ${title}${detail ? `  [${detail}]` : ""}`
    );
  };
  const agree = async (title, a, b, probe, expected) => {
    let values;
    const ok = await until(async () => {
      values = (await both(a, b, probe)).map((v) => JSON.stringify(v));
      return values[0] === values[1] && values[0] === JSON.stringify(expected);
    });
    check(title, ok, ok ? "" : values.join(" / "));
  };
  const start = async () => {
    const chrome = await launch(profile);
    browsers.push(chrome);
    return chrome;
  };
  try {
    await scenarios[name]({ start, check, agree });
  } catch (error) {
    check("scenario ran to the end", false, error.stack);
  }
  const errors = browsers.flatMap(({ consoleErrors }) => consoleErrors);
  check("no page errors", errors.length === 0, errors.join(" | "));
  await browsers.at(-1)?.quit();
  rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  console.log(`\n${name} (${browsers[0]?.product})\n${lines.join("\n")}`);
  return failed;
}

const chosen = args.length ? args : Object.keys(scenarios);
const failures = (await Promise.all(chosen.map(runScenario))).reduce(
  (sum, failed) => sum + failed,
  0
);
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
