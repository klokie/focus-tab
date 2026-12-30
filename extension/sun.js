// Sunrise, sunset and civil twilight, by the standard sunrise equation.
// Good to a minute or two, except near the poles.

const DAY = 86_400_000;
const rad = (degrees) => (degrees * Math.PI) / 180;
const sin = (degrees) => Math.sin(rad(degrees));
const cos = (degrees) => Math.cos(rad(degrees));

const HORIZON = -0.833; // The sun's upper edge, seen through the atmosphere.
const CIVIL = -6; // First and last light.

// `midnightUtc` is the calendar date at the place, as Date.UTC(year, month, day).
// Times are epoch milliseconds, or null when the sun never gets there that day.
export function sunTimes(midnightUtc, latitude, longitude) {
  const day = midnightUtc / DAY - 10_957 - longitude / 360; // Since noon, 2000-01-01.
  const anomaly = 357.5291 + 0.98560028 * day;
  const center =
    1.9148 * sin(anomaly) + 0.02 * sin(2 * anomaly) + 0.0003 * sin(3 * anomaly);
  const ecliptic = anomaly + center + 282.9372;
  const noon = day + 0.0053 * sin(anomaly) - 0.0069 * sin(2 * ecliptic);
  const sinDeclination = sin(ecliptic) * sin(23.4397);
  const cosDeclination = Math.sqrt(1 - sinDeclination ** 2);
  const crossing = (altitude, side) => {
    const cosHour =
      (sin(altitude) - sin(latitude) * sinDeclination) /
      (cos(latitude) * cosDeclination);
    if (Math.abs(cosHour) > 1) return null;
    const turn = Math.acos(cosHour) / (2 * Math.PI);
    return Math.round((noon + side * turn + 10_957.5) * DAY);
  };
  return {
    firstLight: crossing(CIVIL, -1),
    sunrise: crossing(HORIZON, -1),
    sunset: crossing(HORIZON, 1),
    lastLight: crossing(CIVIL, 1),
  };
}
