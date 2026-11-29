import { expect, test } from "bun:test";
import type { TFile } from "obsidian";
import { MappingNotes } from "../src/mapping-note";
import { VaultSettings } from "../src/settings";
import { customCity, readPlaceRef } from "../src/chosen-place";
import { createMappingTextEditor } from "../src/wifi-text";
import { readOverride } from "../src/override";
import { mappedCity } from "../src/wifi";

const cabin = {
  ssid: "Cabin",
  countryCode: "DE",
  customCity: "Mitterdarching",
};
const home = { ssid: "Home", countryCode: "DE", cityId: 2867714 };
const path = "Private/Networks.md";
const fence = "```place-stamp-wifi\n";
const entry = "Cabin: { custom: Mitterdarching, country: DE }";
function fixture(note: string, initial: Record<string, unknown> = {}) {
  const files = new Map([[path, note]]);
  const io: { beforeRead?: () => void; beforeWrite?: () => void } = {};
  const notes = new MappingNotes({
    getFileByPath: (key) =>
      files.has(key)
        ? ({
            path: key,
            extension: "md",
            stat: { size: new TextEncoder().encode(files.get(key)!).length },
          } as TFile)
        : null,
    read: async (file) => {
      io.beforeRead?.();
      return files.get(file.path)!;
    },
    process: async (file, change) => {
      io.beforeWrite?.();
      const next = change(files.get(file.path)!);
      files.set(file.path, next);
      return next;
    },
  });
  let data = initial;
  const settings = new VaultSettings(
    async () => data,
    async (next) => {
      data = next;
    },
    notes,
  );
  return {
    files,
    io,
    settings,
    get disk() {
      return data;
    },
  };
}

test("custom cities round-trip across text, device overrides and connected networks", () => {
  const codec = createMappingTextEditor();
  expect(codec.parse(entry)).toEqual([cabin]);
  const rows = [
    cabin,
    { ...cabin, ssid: "Guest", customCity: "Žďár nad Sázavou" },
  ];
  expect(codec.format(rows).split("\n")).toHaveLength(2);
  expect(codec.parse(codec.format(rows))).toEqual(rows);
  const place = {
    city: cabin.customCity,
    country: "Germany",
    countryCode: "DE",
  };
  expect(mappedCity(rows, "Cabin")).toEqual(place);
  expect(readOverride({ ...cabin, expiresAt: null })).toMatchObject({
    status: "active",
    place,
  });
  expect(readPlaceRef({ ...cabin, cityId: 42 })).toBeUndefined();
  expect(customCity(" L’Isle-sur-la-Sorgue ", "fr").city).toBe(
    "L’Isle-sur-la-Sorgue",
  );
  for (const name of [
    "",
    "  ",
    "[[other]]",
    "../secret",
    "A#B",
    "A|B",
    "A\\B",
    "A\nB",
    "..",
  ])
    expect(() => customCity(name, "DE")).toThrow();
  expect(() => customCity("Town", "XX")).toThrow("country");
  for (const bad of [
    "{ custom: Town }",
    "{ country: DE, custom: [City] }",
    "{ custom: Town, country: XX }",
    "{ custom: Town, country: DE, extra: ignored }",
    "Muncih, DE",
    "Town, XX",
  ])
    expect(() => codec.parse("Home: Munich, DE\nCabin: " + bad)).toThrow(
      "Line 2",
    );
});

test("link merges mappings, keeps Markdown and YAML comments, and unlink copies the current list back", async () => {
  const before = "---\r\nabout: Wi-Fi\r\n---\r\n\r\n## List\r\n";
  const tail = "```\r\n\r\nFooter.\r\n";
  const f = fixture(
    before + fence.replace("\n", "\r\n") + entry + " # keep\r\n" + tail,
    { wifiMappings: [home], unrelated: 7 },
  );
  await f.settings.linkNote(path);
  expect(f.disk).toEqual({ wifiNote: path, unrelated: 7 });
  expect(f.files.get(path)).toStartWith(before);
  expect(f.files.get(path)).toEndWith(tail);
  expect(f.files.get(path)).toContain("# keep");
  expect(f.settings.wifiMappings).toEqual([cabin, home]);
  expect(await f.settings.validateMappings()).toBe(2);
  await f.settings.setMapping("Guest", customCity("Aßling", "DE"));
  expect(f.files.get(path)).toContain("Aßling");
  const saved = f.files.get(path);
  await f.settings.unlinkNote(path);
  expect(f.files.get(path)).toBe(saved);
  expect(f.disk.wifiMappings).toEqual([
    cabin,
    home,
    { ssid: "Guest", countryCode: "DE", customCity: "Aßling" },
  ]);
});

test("linking appends one real fence, ignores frontmatter and nested examples, and retries safely", async () => {
  const before =
    "---\nexample: |\n  " +
    fence +
    "  sample\n  ```\n---\n\n````md\n" +
    fence +
    "fiction\n```\n````";
  const f = fixture(before, { wifiMappings: [home] });
  await f.settings.linkNote(path);
  expect(f.files.get(path)).toStartWith(before + "\n\n" + fence);
  expect(f.settings.wifiMappings).toEqual([home]);
  for (const [initial, message] of [
    [fence + "Home: Berlin, DE\n```", "different city"],
    [fence + "Home: Munich, DE", "Close"],
    [fence + "```\n" + fence + "```", "just one"],
    ["```js\nconst a = 1;", "code fences"],
  ] as const) {
    const other = fixture(initial, { wifiMappings: [home] });
    await expect(other.settings.linkNote(path)).rejects.toThrow(message);
    expect(other.files.get(path)).toBe(initial);
    expect(other.disk).toEqual({ wifiMappings: [home] });
  }
});

test("linked note errors identify real line numbers, never expose partial mappings and recover on repair", async () => {
  const f = fixture("Intro\n\n" + fence + entry + "\nHome: Muncih, DE\n```", {
    wifiNote: path,
  });
  await expect(f.settings.validateMappings()).rejects.toThrow("Line 5");
  expect(f.settings.wifiMappings).toEqual([]);
  await expect(
    f.settings.setMapping("Test", customCity("Place", "DE")),
  ).rejects.toThrow("Line 5");
  f.files.set(path, "Intro\n\n" + fence + entry + "\nCabin: Munich, DE\n```");
  await expect(f.settings.validateMappings()).rejects.toThrow("Line 5");
  f.files.set(path, fence + entry + "\n```");
  expect(await f.settings.validateMappings()).toBe(1);
  f.files.set("Moved/Networks.md", f.files.get(path)!);
  f.files.delete(path);
  await f.settings.renameNote("Private", "Moved");
  expect(f.settings.wifiNote).toBe("Moved/Networks.md");
  expect(await f.settings.validateMappings()).toBe(1);
  f.files.clear();
  await expect(f.settings.validateMappings()).rejects.toThrow("unavailable");
  await expect(f.settings.unlinkNote("Moved/Networks.md")).rejects.toThrow(
    "unavailable",
  );
  await f.settings.unlinkNote("Moved/Networks.md", true);
  expect(f.disk).toEqual({ wifiMappings: [] });
});

test("bulk edits preserve literal YAML, detect concurrent note edits and storage switches", async () => {
  const before = "Intro\n\n" + fence;
  const f = fixture(before + entry + "\n```\n", { wifiNote: path });
  await f.settings.reload();
  const rows = f.settings.wifiMappings;
  const draft = { before: entry, after: "# my mapping\n" + entry };
  await f.settings.replaceMappings(rows, rows, path, draft);
  expect(f.files.get(path)).toBe(before + draft.after + "\n```\n");
  await expect(
    f.settings.replaceMappings(rows, [], path, { before: entry, after: "" }),
  ).rejects.toThrow("note changed");
  await f.settings.unlinkNote(path);
  await expect(f.settings.replaceMappings(rows, [], path)).rejects.toThrow(
    "source changed",
  );
  await f.settings.linkNote(path);
  await expect(f.settings.replaceMappings(rows, [], null)).rejects.toThrow(
    "source changed",
  );
});

test("link rechecks synced settings, rolls back its note edit on conflict and retries", async () => {
  const initial = "Keep this text.\n";
  const f = fixture(initial, { wifiMappings: [home], linkFormat: "{{name}}" });
  // Mutate the simulated disk while the migration is processing the destination note.
  f.io.beforeWrite = () => {
    delete f.io.beforeWrite;
    f.disk.wifiMappings = [cabin];
    f.disk.linkFormat = "places/{{name}}";
  };
  await expect(f.settings.linkNote(path)).rejects.toThrow("changed during");
  expect(f.files.get(path)).toBe(initial);
  expect(f.disk).toEqual({
    wifiMappings: [cabin],
    linkFormat: "places/{{name}}",
  });
  await f.settings.linkNote(path);
  expect(f.settings.wifiMappings).toEqual([cabin]);
  expect(f.disk.linkFormat).toBe("places/{{name}}");
});

test("link and unlink preserve unrelated settings that arrive during note I/O", async () => {
  const f = fixture("## Mapping note", { wifiMappings: [home] });
  for (const mode of ["link", "unlink"] as const) {
    const hook = mode === "link" ? "beforeWrite" : "beforeRead";
    f.io[hook] = () => {
      delete f.io[hook];
      f.disk.linkFormat = mode + "/{{name}}";
      f.disk.newSetting = mode;
    };
    if (mode === "link") await f.settings.linkNote(path);
    else await f.settings.unlinkNote(path);
    expect(f.disk.linkFormat).toBe(mode + "/{{name}}");
    expect(f.disk.newSetting).toBe(mode);
    expect(f.settings.wifiMappings).toEqual([home]);
  }
});

test("unlink refuses to overwrite a concurrently changed mapping source", async () => {
  const f = fixture(fence + entry + "\n```", { wifiNote: path });
  f.io.beforeRead = () => {
    f.disk.wifiNote = "New source.md";
  };
  await expect(f.settings.unlinkNote(path)).rejects.toThrow("changed during");
  expect(f.disk.wifiNote).toBe("New source.md");
  expect(f.disk.wifiMappings).toBeUndefined();
});

test("rollback preserves edits that sync to the candidate note during a failed link", async () => {
  const f = fixture("My note", { wifiMappings: [home] });
  f.io.beforeWrite = () => {
    f.disk.wifiMappings = [cabin];
    f.io.beforeWrite = () => {
      f.files.set(path, "New text from Sync");
    };
  };
  await expect(f.settings.linkNote(path)).rejects.toThrow(
    "note changed during linking",
  );
  expect(f.files.get(path)).toBe("New text from Sync");
  expect(f.disk).toEqual({ wifiMappings: [cabin] });
});

test("the linked list and a merge both enforce 100 without changing either source", async () => {
  const yaml = Array.from(
    { length: 100 },
    (_, i) => "N" + i + ": Munich, DE",
  ).join("\n");
  const original = fence + yaml + "\n```";
  const f = fixture(original, { wifiMappings: [home] });
  await expect(f.settings.linkNote(path)).rejects.toThrow("101");
  expect(f.files.get(path)).toBe(original);
  expect(f.disk).toEqual({ wifiMappings: [home] });
  const linked = fixture(original, { wifiNote: path });
  await expect(linked.settings.validateMappings()).resolves.toBe(100);
  await expect(
    linked.settings.setMapping("Extra", customCity("Place", "DE")),
  ).rejects.toThrow("101");
  expect(linked.files.get(path)).toBe(original);
  const overflow = fence + yaml + "\nExtra: Munich, DE\n```";
  linked.files.set(path, overflow);
  await linked.settings.reload();
  expect(linked.settings.mappingError).toContain("101");
  expect(linked.settings.wifiMappings).toEqual([]);
  expect(linked.files.get(path)).toBe(overflow);
  linked.files.set(path, original);
  await expect(linked.settings.validateMappings()).resolves.toBe(100);
});

test("oversized mapping notes are rejected before vault reads and unsaved buffers before parsing", async () => {
  const f = fixture("#".repeat(300_000), { wifiNote: path });
  let reads = 0;
  f.io.beforeRead = () => {
    reads++;
  };
  await f.settings.reload();
  expect(f.settings.mappingError).toContain("256 KiB");
  expect(reads).toBe(0);
  const notes = new MappingNotes({
    getFileByPath: () => null,
    read: async () => "",
    process: async () => "",
  });
  expect(() => notes.parseText("é".repeat(150_000))).toThrow("256 KiB");
  expect(() => notes.parseText(fence + "#".repeat(70_000) + "\n```")).toThrow(
    "64 KiB",
  );
});
