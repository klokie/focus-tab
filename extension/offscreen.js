// The single audio player for the whole Chrome profile.

import { createRain } from "./ambient.js";

const FADE = 0.4; // seconds
const ctx = new AudioContext();
let rain = null;
let chimeEndsAt = 0;

// Squared, because loudness is not linear in gain.
const gainFor = (volume) => volume * volume;

const wait = (seconds) =>
  new Promise((resolve) => setTimeout(resolve, seconds * 1000));

async function audioReady() {
  // resume() never settles if Chrome blocks autoplay, so cap the wait.
  await Promise.race([ctx.resume(), wait(1)]);
  return ctx.state === "running";
}

function fadeTo(gain, seconds) {
  const param = rain.output.gain;
  param.cancelScheduledValues(ctx.currentTime);
  param.setTargetAtTime(gain, ctx.currentTime, seconds / 4);
}

async function play({ volume }) {
  if (!(await audioReady())) return { playing: false };
  if (!rain) {
    rain = createRain(ctx, ctx.destination);
    rain.output.gain.value = 0;
  }
  fadeTo(gainFor(volume), FADE);
  return { playing: true };
}

async function stop() {
  if (rain) {
    fadeTo(0, FADE);
    await wait(FADE);
    rain.stop();
    rain = null;
  }
  return { idle: ctx.currentTime >= chimeEndsAt };
}

async function chime() {
  if (!(await audioReady())) return {};
  const now = ctx.currentTime;
  [528, 792].forEach((frequency, index) => {
    const start = now + index * 0.35;
    const tone = ctx.createOscillator();
    const gain = ctx.createGain();
    tone.frequency.value = frequency;
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(0.16, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0005, start + 1.8);
    tone.connect(gain).connect(ctx.destination);
    tone.start(start);
    tone.stop(start + 1.8);
  });
  chimeEndsAt = now + 2.2;
  return {};
}

function volume(message) {
  if (rain) fadeTo(gainFor(message.volume), 0.1);
  return {};
}

const commands = { play, stop, chime, volume };

chrome.runtime.onMessage.addListener((message, _sender, respond) => {
  if (message.target !== "audio") return;
  Promise.resolve(commands[message.command](message)).then(respond);
  return true;
});
