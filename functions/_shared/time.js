export function osloDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Oslo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function osloOffset(date = new Date()) {
  const zone = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Oslo",
    timeZoneName: "longOffset",
  }).formatToParts(date).find(({ type }) => type === "timeZoneName")?.value;
  return zone?.replace(/^GMT/, "") || "+00:00";
}
