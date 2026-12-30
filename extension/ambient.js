// Rain, synthesized from random numbers. No audio files and no network.
// Three layers: a wash of filtered noise, a low rumble, and scattered drops.
// The loops have unrelated lengths, so the mix does not audibly repeat.

function noiseBuffer(ctx, seconds) {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

// Short decaying ticks at random times, pitches and stereo positions. A drop
// near the end wraps to the start, so the loop point is silent.
function dropsBuffer(ctx, seconds, perSecond) {
  const rate = ctx.sampleRate;
  const length = Math.floor(rate * seconds);
  const buffer = ctx.createBuffer(2, length, rate);
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);
  for (let n = 0; n < seconds * perSecond; n++) {
    const start = Math.floor(Math.random() * length);
    const pitch = 900 + Math.random() ** 2 * 3600;
    const decay = rate * (0.002 + Math.random() * 0.006);
    const level = 0.05 + Math.random() ** 4 * 0.5;
    const pan = Math.random();
    for (let i = 0; i < decay * 6; i++) {
      const attack = Math.min(1, i / 20);
      const sample =
        level *
        attack *
        Math.exp(-i / decay) *
        Math.sin((2 * Math.PI * pitch * i) / rate);
      const at = (start + i) % length;
      left[at] += sample * Math.sqrt(1 - pan);
      right[at] += sample * Math.sqrt(pan);
    }
  }
  return buffer;
}

export function createRain(ctx, destination) {
  const output = ctx.createGain();
  output.connect(destination);
  const sources = [];

  function layer(buffer, level, filters) {
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    sources.push(source);
    let node = source;
    for (const [type, frequency] of filters) {
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = frequency;
      filter.Q.value = 0.5;
      node = node.connect(filter);
    }
    const gain = ctx.createGain();
    gain.gain.value = level;
    node.connect(gain).connect(output);
    return gain;
  }

  // Slow swells, so the wash moves like weather instead of a flat hiss.
  function swell(param, frequency, depth) {
    const lfo = ctx.createOscillator();
    lfo.frequency.value = frequency;
    const amount = ctx.createGain();
    amount.gain.value = depth;
    lfo.connect(amount).connect(param);
    sources.push(lfo);
  }

  const wash = layer(noiseBuffer(ctx, 11.3), 0.2, [
    ["highpass", 700],
    ["lowpass", 5200],
  ]);
  swell(wash.gain, 0.071, 0.045);
  swell(wash.gain, 0.043, 0.035);
  layer(noiseBuffer(ctx, 17.9), 0.9, [
    ["lowpass", 160],
    ["lowpass", 260],
    ["highpass", 30],
  ]);
  layer(dropsBuffer(ctx, 23.7, 28), 0.5, [["lowpass", 6000]]);

  for (const source of sources) source.start();
  return {
    output,
    stop() {
      for (const source of sources) source.stop();
      output.disconnect();
    },
  };
}
