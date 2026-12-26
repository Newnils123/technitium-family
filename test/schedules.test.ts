import assert from "node:assert/strict";
import { test } from "node:test";
import { isRunning } from "../src/schedules.ts";

// 21 December 2026 is a Monday.
const at = (day: number, time: string) => new Date(`2026-12-${20 + day}T${time}:00`);
const slot = (days: number[], start: string, end: string) => ({ name: "H", active: true, profiles: [], applications: [], days, start, end });

test("a night slot started on Monday lasts until Tuesday morning", () => {
  const s = slot([1], "22:30", "07:00");
  for (const [j, time, expected] of [[1, "22:29", false], [1, "22:30", true], [2, "00:00", true], [2, "06:59", true], [2, "07:00", false], [2, "23:00", false], [1, "03:00", false]] as const) {
    assert.equal(isRunning(s, at(j, time)), expected, `${j} ${time}`);
  }
});

test("Saturday night runs into Sunday, and Sunday night into Monday", () => {
  assert.ok(isRunning(slot([6], "23:00", "08:00"), at(7, "01:00")));
  assert.ok(isRunning(slot([0], "22:30", "08:00"), at(1, "07:00")));
});

test("a day slot, a whole day and a paused schedule", () => {
  assert.ok(isRunning(slot([], "12:00", "14:00"), at(3, "13:59")));
  assert.ok(!isRunning(slot([], "12:00", "14:00"), at(3, "14:00")));
  assert.ok(isRunning(slot([3], "00:00", "00:00"), at(3, "23:59")));
  assert.ok(!isRunning(slot([3], "00:00", "00:00"), at(4, "00:00")));
  assert.ok(!isRunning({ ...slot([], "00:00", "00:00"), active: false }, at(3, "12:00")));
});
