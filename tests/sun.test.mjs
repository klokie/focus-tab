// node --test tests/sun.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { sunTimes } from "../extension/sun.js";

test("the far north has days without sunrise or sunset", () => {
  const winter = sunTimes(Date.UTC(2026, 11, 21), 69.65, 18.96);
  assert.equal(winter.sunrise, null);
  assert.ok(winter.firstLight < winter.lastLight);
  assert.equal(sunTimes(Date.UTC(2026, 5, 21), 69.65, 18.96).sunset, null);
});

test("Stockholm at midsummer", () => {
  const { sunrise, sunset } = sunTimes(Date.UTC(2026, 5, 21), 59.33, 18.07);
  assert.ok(Math.abs(sunrise - Date.UTC(2026, 5, 21, 1, 31)) < 180_000);
  assert.ok(Math.abs(sunset - Date.UTC(2026, 5, 21, 20, 8)) < 180_000);
});
