// Plays the end-of-session chime. It lives here so it sounds with no tab open;
// Chrome closes this page by itself after 30 seconds of silence.

const ctx = new AudioContext();

async function chime() {
  await ctx.resume();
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
}

chrome.runtime.onMessage.addListener((message) => {
  if (message.target === "audio") chime();
});
