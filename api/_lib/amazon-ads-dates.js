// The first and last day of a campaign. Amazon keeps moments, but people choose days, and
// Amazon counts US ad days in Pacific time. A change holds both days as "2026-01-05/2026-02-10", with nothing after
// the slash when there is no last day.
import { addDays, isDay } from "./amazon-ads-report.js";

const DAY_FORMAT = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" });
const HOUR_FORMAT = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", hourCycle: "h23" });
// Amazon does not take an end date away again, so a far one stands for none.
const NO_END_TIME = "2099-12-31T00:00:00Z";
const NO_END_FROM = "2099";

export const pacificDay = (date) => DAY_FORMAT.format(date);
const dayOf = (time) => (time && !Number.isNaN(Date.parse(time)) ? pacificDay(new Date(time)) : null);
const plainTime = (date) => date.toISOString().replace(/\.\d+Z$/, "Z");
/** Midnight at the start of a Pacific day, in summer and winter time. */
function startOfDay(day) {
  const [seven, eight] = [7, 8].map((hours) => new Date(Date.parse(`${day}T00:00:00Z`) + hours * 3_600_000));
  return Number(HOUR_FORMAT.format(seven)) === 0 ? seven : eight;
}

export function datesFrom({ startDateTime, endDateTime }) {
  const endDate = dayOf(endDateTime);
  return { startDate: dayOf(startDateTime), endDate: endDate && endDate < NO_END_FROM ? endDate : null };
}
export const datesText = ({ startDate, endDate }) => `${startDate || ""}/${endDate || ""}`;
function parseDates(text) {
  const [startDate, endDate] = text.split("/");
  return { startDate: startDate || null, endDate: endDate || null };
}

/** The days in a request, or null when they can't be read. One that is left out stays as it is. */
export function readDates(value) {
  const given = typeof value === "string" && /^[\d-]*\/[\d-]*$/.test(value) ? parseDates(value) : value;
  if (!given || typeof given !== "object" || Array.isArray(given)) return null;
  const { startDate, endDate } = given;
  const isGood = (day) => isDay(day) && day < NO_END_FROM;
  // A start that Amazon never gave comes back from the log as null.
  if ((startDate === undefined || startDate === null) && endDate === undefined) return null;
  if (!(startDate === undefined || startDate === null || isGood(startDate)) || !(endDate === undefined || endDate === null || isGood(endDate))) return null;
  return { ...(startDate ? { startDate } : {}), ...(endDate === undefined ? {} : { endDate }) };
}
export const mergeDates = (before, given) => datesText({ ...parseDates(before), ...given });

/** Why Amazon would not take these dates, or empty. */
export function datesProblem({ before, after, now }) {
  const [old, next] = [parseDates(before), parseDates(after)];
  const today = pacificDay(now);
  if (next.startDate !== old.startDate) {
    if (!old.startDate || old.startDate <= today) return "This campaign has already started, so Amazon does not let its start date change.";
    if (next.startDate < today) return "The start date has passed. Choose today or a later day.";
  }
  if (next.endDate !== old.endDate && next.endDate && next.endDate < today) return "The end date has passed. Choose today or a later day.";
  if (next.startDate && next.endDate && next.endDate < next.startDate) return "The end date is before the start date.";
  return "";
}

/** Only the moments that change, for Amazon. The last day counts in full. */
export function timesToSend({ before, after, now }) {
  const [old, next] = [parseDates(before), parseDates(after)];
  const start = next.startDate === pacificDay(now) ? now : next.startDate && startOfDay(next.startDate);
  return {
    ...(next.startDate !== old.startDate ? { startDateTime: plainTime(start) } : {}),
    ...(next.endDate !== old.endDate ? { endDateTime: next.endDate ? plainTime(new Date(startOfDay(addDays(next.endDate, 1)).getTime() - 1000)) : NO_END_TIME } : {}),
  };
}
