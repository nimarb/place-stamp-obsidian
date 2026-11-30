import { expect, test } from "bun:test";
import { overrideDurations } from "../src/override";

test("weekday presets use local midnight after the selected day, including today and across years", () => {
  const friday = new Date(2027, 11, 31, 23, 55);
  const options = overrideDurations(friday);
  expect(options.map(({ label, expiresAt }) => [label, expiresAt])).toEqual([
    ["Until cleared", null],
    ["Until tomorrow", new Date(2028, 0, 1).getTime()],
    ["Until Friday", new Date(2028, 0, 1).getTime()],
    ["Until Sunday", new Date(2028, 0, 3).getTime()],
    ["Until Friday next week", new Date(2028, 0, 8).getTime()],
    ["Until Sunday next week", new Date(2028, 0, 10).getTime()],
    ["Custom date…", undefined],
  ]);
});

test("all four weekday options stay available on Sunday, including over a daylight-saving change", () => {
  const sunday = new Date(2026, 2, 29, 0, 15);
  const options = overrideDurations(sunday).filter((option) => option.detail);
  expect(options.map((option) => option.expiresAt)).toEqual([
    new Date(2026, 3, 4).getTime(),
    new Date(2026, 2, 30).getTime(),
    new Date(2026, 3, 4).getTime(),
    new Date(2026, 3, 6).getTime(),
  ]);
});
