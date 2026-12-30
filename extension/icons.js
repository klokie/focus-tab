// Weather and sun icons, drawn as lines on a 24 by 24 grid.

const HIGH_CLOUD =
  "M7 14.5a4 4 0 0 1-.3-8A5.5 5.5 0 0 1 17.3 8a3.3 3.3 0 0 1-.3 6.5z";
const HORIZON = "M3 19h18";
const HALF_SUN = "M7 19a5 5 0 0 1 10 0M3.8 12.8l1.4 1M20.2 12.8l-1.4 1";
const GLOW = "M8.5 15.5h7";
const UP = "M12 3v7M9.5 5.5L12 3l2.5 2.5";
const DOWN = "M12 3v7M9.5 7.5L12 10l2.5-2.5";

const PATHS = {
  sun: "M8 12a4 4 0 1 0 8 0a4 4 0 1 0-8 0M12 2.5v2M12 19.5v2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M2.5 12h2M19.5 12h2M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4",
  moon: "M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z",
  partly:
    "M11 2.5V4M4.6 5.1l1.1 1.1M2 11.5h1.5M17.4 5.1l-1.1 1.1M7 12.2a4 4 0 0 1 7.6-2.4M9.5 20.5a3.6 3.6 0 0 1-.2-7.2 4.8 4.8 0 0 1 8.9 1.3 3 3 0 0 1-.4 5.9z",
  cloud: "M7 18a4.5 4.5 0 0 1-.4-9A6 6 0 0 1 18 10.5a3.8 3.8 0 0 1-.5 7.5z",
  fog: `${HIGH_CLOUD}M5 18h14M7.5 21h9`,
  drizzle: `${HIGH_CLOUD}M8 18v1M12 19.5v1M16 18v1`,
  rain: `${HIGH_CLOUD}M8.5 17.5l-1.2 3.5M12.5 17.5l-1.2 3.5M16.5 17.5l-1.2 3.5`,
  snow: `${HIGH_CLOUD}M8 18h.01M12 19.5h.01M16 18h.01M8 21.5h.01M16 21.5h.01`,
  thunder: `${HIGH_CLOUD}M12.5 14.5l-2.5 4h3.5l-2 3.5`,
  firstLight: HORIZON + GLOW + UP,
  sunrise: HORIZON + HALF_SUN + UP,
  sunset: HORIZON + HALF_SUN + DOWN,
  lastLight: HORIZON + GLOW + DOWN,
};

export function icon(name) {
  const make = (tag) =>
    document.createElementNS("http://www.w3.org/2000/svg", tag);
  const svg = make("svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  const path = make("path");
  path.setAttribute("d", PATHS[name]);
  svg.append(path);
  return svg;
}
