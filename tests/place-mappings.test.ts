import { expect, test } from "bun:test";
import { parseMappings } from "../src/place-mappings";

test("categorised rules preserve order, distinct categories, serial case and custom cities", () => {
  const rules = parseMappings(
    "# work\r\nmonitor desk: Munich, DE\r\ndns DESK.: Berlin, de\r\nmonitor Desk: {custom: Cabin, country: DE}",
  );
  expect(rules.map((r) => [r.kind, r.id, r.place.city])).toEqual([
    ["monitor", "desk", "Munich"],
    ["dns", "desk", "Berlin"],
    ["monitor", "Desk", "Cabin"],
  ]);
  expect(parseMappings("")).toEqual([]);
});

test("validation reports the offending rule and bounds parser work", () => {
  for (const [line, message] of [
    ["dns HOME.: Berlin, DE", "Duplicate rule"],
    ["city xxx: Berlin, DE", "Line 2"],
    ["monitor xxx: Lostville, DE", "Line 2"],
    ["dns home..test: Berlin, DE", "Line 2"],
    ["dns *.test: Berlin, DE", "Line 2"],
    ["monitor xxx: Springfield, US", "Illinois (4250542)"],
    ["monitor 0000: Berlin, DE", "Line 2"],
    ["monitor X: { custom: ../bad, country: DE }", "Line 2"],
  ] as const)
    expect(() => parseMappings("dns home: Munich, DE\n" + line)).toThrow(
      message,
    );
  const hundred = Array.from(
    { length: 100 },
    (_, i) => "monitor " + (i + 1) + ": Munich, DE",
  ).join("\n");
  expect(parseMappings(hundred)).toHaveLength(100);
  expect(() => parseMappings(hundred + "\nmonitor X: Berlin, DE")).toThrow(
    "100",
  );
  expect(() => parseMappings("#" + "é".repeat(32768))).toThrow("64 KiB");
  expect(
    parseMappings("monitor desk: Springfield, US (4250542)")[0]?.place.id,
  ).toBe(4250542);
});
