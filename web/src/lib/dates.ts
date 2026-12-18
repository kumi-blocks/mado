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

export function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(undefined, {timeZone});
}

export function listTimeZones(): string[] {
  const zones = Intl.supportedValuesOf("timeZone");
  return zones.includes("UTC") ? zones : ["UTC", ...zones];
}
