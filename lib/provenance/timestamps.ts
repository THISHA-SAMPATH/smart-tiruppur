/** Parsed ISO 8601 date-time with an explicit timezone. */
export interface StrictIsoTimestamp {
  epochMs: number;
  normalizedIso: string;
}

const ISO_DATE_TIME_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})$/i;

/**
 * Parse a full ISO 8601 date-time only when its calendar and timezone
 * components are valid. Unlike Date.parse alone, this rejects overflow dates.
 */
export function parseStrictIsoTimestamp(value: unknown): StrictIsoTimestamp | null {
  if (typeof value !== "string") return null;
  const match = ISO_DATE_TIME_PATTERN.exec(value.trim());
  if (!match) return null;

  const [, yearText, monthText, dayText, hourText, minuteText, secondText, fraction = "", zone] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

  if (
    month < 1 || month > 12 || day < 1 || day > daysInMonth[month - 1] ||
    hour > 23 || minute > 59 || second > 59
  ) {
    return null;
  }

  let offsetMinutes = 0;
  if (zone.toUpperCase() !== "Z") {
    const sign = zone[0] === "+" ? 1 : -1;
    const offsetHours = Number(zone.slice(1, 3));
    const offsetRemainder = Number(zone.slice(4, 6));
    if (
      offsetHours > 14 || offsetRemainder > 59 ||
      (offsetHours === 14 && offsetRemainder !== 0) || zone === "-00:00"
    ) {
      return null;
    }
    offsetMinutes = sign * (offsetHours * 60 + offsetRemainder);
  }

  const milliseconds = Number((fraction + "000").slice(0, 3));
  const utcParts = new Date(0);
  utcParts.setUTCFullYear(year, month - 1, day);
  utcParts.setUTCHours(hour, minute, second, milliseconds);
  const epochMs = utcParts.getTime() - offsetMinutes * 60_000;
  const normalized = new Date(epochMs);
  if (!Number.isFinite(epochMs) || !Number.isFinite(normalized.getTime())) return null;

  return { epochMs, normalizedIso: normalized.toISOString() };
}

export function isValidStrictIsoTimestamp(value: unknown): value is string {
  return parseStrictIsoTimestamp(value) !== null;
}
