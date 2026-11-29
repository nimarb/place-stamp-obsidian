import { expect, test } from "bun:test";
import { createMappingTextEditor } from "../src/wifi-text";

const munich = { countryCode: "DE", cityId: 2867714 };
const berlin = { countryCode: "DE", cityId: 2950159 };
test("bulk text accepts city names offline, preserves order, and accepts native clipboard line endings", () => {
  const editor = createMappingTextEditor();
  expect(
    editor.parse("Home: munich, de\r\n\r\nOffice: Berlin, DE\r\n", []),
  ).toEqual([
    { ssid: "Home", ...munich },
    { ssid: "Office", ...berlin },
  ]);
  expect(editor.parse("", [])).toEqual([]);
  expect(editor.format([])).toBe("");
});

test("copy and paste round-trip exact SSIDs and same-name cities", () => {
  const editor = createMappingTextEditor();
  const names = [
    "\uFEFFHome",
    "Office",
    "office",
    " Home ",
    "  ",
    "null",
    "0123",
    "__proto__",
    "#Cafe: Guest",
    "[Lobby]",
    "Café 📶",
    'Ali\'s "5G"',
  ];
  const entries = [
    ...names.map((ssid) => ({ ssid, ...munich })),
    { ssid: "A", countryCode: "US", cityId: 4250542 },
    { ssid: "B", countryCode: "US", cityId: 4409896 },
  ];
  const copied = editor.format(entries);
  expect(copied).toContain("Springfield, US (4250542)");
  expect(copied).toContain("Springfield, US (4409896)");
  expect(editor.parse(copied, [])).toEqual(entries);
});

test("invalid edits identify the bad row and reject the whole draft", () => {
  const editor = createMappingTextEditor();
  for (const [bad, message] of [
    ["Home: Berlin, DE", "Line 2"],
    ["Work: Munich", "Line 2"],
    ["Work: Munich, US (2867714)", "Line 2"],
    ["Work: Berlin, DE (2867714)", "Line 2"],
    ["Work: Springfield, US", "Illinois (4250542)"],
    ['"": Munich, DE', "Line 2"],
    ["a".repeat(33) + ": Berlin, DE", "Line 2"],
    ["Work: [Berlin, DE]", "Line 2"],
  ] as const)
    expect(() => editor.parse("Home: Munich, DE\n" + bad, [])).toThrow(message);
});

test("a saved but unavailable city can survive editing other rows", () => {
  const editor = createMappingTextEditor();
  const missing = { ssid: "Missing", countryCode: "DE", cityId: 1 };
  const text = editor.format([missing]);
  expect(editor.parse(text + "\nHome: Munich, DE", [missing])).toEqual([
    missing,
    { ssid: "Home", ...munich },
  ]);
  expect(() => editor.parse(text, [])).toThrow("Line 1");
});

test("bulk text and flow YAML enforce 100 entries and bound input before parsing", () => {
  const editor = createMappingTextEditor();
  const rows = Array.from({ length: 100 }, (_, i) => ({
    ssid: "N" + i,
    ...munich,
  }));
  const yaml = editor.format(rows);
  expect(editor.parse(yaml)).toEqual(rows);
  expect(() => editor.parse(yaml + "\nExtra: Berlin, DE")).toThrow("101");
  expect(() => editor.format([...rows, { ssid: "Extra", ...munich }])).toThrow(
    "100",
  );
  expect(() =>
    editor.parse(
      "{" +
        Array.from({ length: 101 }, (_, i) => "N" + i + ': "Munich, DE"').join(
          ", ",
        ) +
        "}",
    ),
  ).toThrow("101");
  expect(() => editor.parse("#" + "é".repeat(32 * 1024))).toThrow("64 KiB");
  expect(() => editor.parse("x".repeat(700_000))).toThrow("64 KiB");
  expect(() => editor.parse("Home: {custom: A, custom: B}")).toThrow(
    "custom and country",
  );
});
