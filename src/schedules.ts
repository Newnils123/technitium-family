import type { Schedule } from "./configuration.ts";

/**
 * A ticked day is the one on which the slot starts. An end earlier than or equal to the start is therefore
 * the next day: "Monday 22:30 → 07:00" covers the night from Monday to Tuesday, without a gap at midnight.
 */
export function isRunning(s: Schedule, now: Date): boolean {
  if (!s.active) return false;
  const start = minutes(s.start);
  const end = minutes(s.end);
  const time = now.getHours() * 60 + now.getMinutes();
  const today = now.getDay();
  const planned = (day: number): boolean => s.days.length === 0 || s.days.includes(day);
  if (end > start) return planned(today) && time >= start && time < end;
  return (planned(today) && time >= start) || (planned((today + 6) % 7) && time < end);
}

function minutes(time: string): number {
  const [h = 0, m = 0] = time.split(":").map(Number);
  return h * 60 + m;
}
