export const DEFAULT_TIME_ZONE = "America/Sao_Paulo";

let timeZone = DEFAULT_TIME_ZONE;

// setTimeZone keeps the tenant's time zone of /bff/me: every screen shows dates in it (ADR 32).
export function setTimeZone(zone: string | undefined) {
  timeZone = zone && isTimeZone(zone) ? zone : DEFAULT_TIME_ZONE;
}

export function readTimeZone(): string {
  return timeZone;
}

export function isTimeZone(zone: string): boolean {
  try {
    return new Intl.DateTimeFormat("en", {timeZone: zone}).resolvedOptions().timeZone !== "";
  } catch {
    return false;
  }
}

function readDate(value: string): Date | undefined {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

// formatDate answers a short date and time in the tenant's zone, such as "Dec 19, 14:10", with the year only when it
// is not this year's.
export function formatDate(value: string): string {
  const date = readDate(value);
  if (!date) return value;
  const sameYear =
    new Intl.DateTimeFormat("en", {timeZone, year: "numeric"}).format(date) ===
    new Intl.DateTimeFormat("en", {timeZone, year: "numeric"}).format(new Date());
  return new Intl.DateTimeFormat("en", {
    timeZone,
    month: "short",
    day: "numeric",
    year: sameYear ? undefined : "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

// formatDay answers a calendar day, such as "Dec 19, 2026", in the tenant's zone.
export function formatDay(value: string): string {
  const date = readDate(value);
  if (!date) return value;
  return new Intl.DateTimeFormat("en", {timeZone, dateStyle: "medium"}).format(date);
}

// formatPlainDay answers a day that has no hour or zone, such as the 2027-03-31 a contract ends on.
export function formatPlainDay(value: string): string {
  const date = readDate(value);
  if (!date) return value;
  return new Intl.DateTimeFormat("en", {timeZone: "UTC", dateStyle: "medium"}).format(date);
}

// formatTime answers the time of day in the tenant's zone, such as "14:10", for something about to happen.
export function formatTime(value: string): string {
  const date = readDate(value);
  if (!date) return value;
  return new Intl.DateTimeFormat("en", {timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23"}).format(date);
}

// formatFullDate answers the exact instant with seconds and the zone, for tooltips and audit records.
export function formatFullDate(value: string): string {
  const date = readDate(value);
  if (!date) return value;
  return new Intl.DateTimeFormat("en", {
    timeZone,
    dateStyle: "full",
    timeStyle: "long",
    hourCycle: "h23",
  }).format(date);
}

const relativeUnits: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 31_536_000],
  ["month", 2_592_000],
  ["week", 604_800],
  ["day", 86_400],
  ["hour", 3_600],
  ["minute", 60],
];

// formatRelative answers how long ago or from now, such as "3 hours ago".
export function formatRelative(value: string, from: Date = new Date()): string {
  const date = readDate(value);
  if (!date) return value;
  const seconds = Math.round((date.getTime() - from.getTime()) / 1000);
  const format = new Intl.RelativeTimeFormat("en", {numeric: "auto"});
  for (const [unit, size] of relativeUnits) {
    if (Math.abs(seconds) >= size) return format.format(Math.round(seconds / size), unit);
  }
  return format.format(seconds, "second");
}

export function listTimeZones(): string[] {
  const zones = Intl.supportedValuesOf("timeZone");
  return zones.includes("UTC") ? zones : ["UTC", ...zones];
}
