import { expect, test } from "bun:test";
import { VaultSettings } from "../src/settings";
const city = {
  id: 2867714,
  countryCode: "DE",
  country: "Germany",
  city: "Munich",
};
const mapping = {
  ssid: "Office",
  cityId: city.id,
  countryCode: city.countryCode,
};

test("daily autofill defaults on, persists across reloads and preserves other settings", async () => {
  let disk = {
    linkFormat: "locations/{{name}}",
    wifiMappings: [mapping],
  } as Record<string, unknown>;
  const store = new VaultSettings(
    async () => disk,
    async (data) => {
      disk = data;
    },
  );
  await store.reload();
  expect(store.autoFillDailyNotes).toBe(true);
  await store.setAutoFillDailyNotes(false);
  expect(disk).toEqual({
    autoFillDailyNotes: false,
    linkFormat: "locations/{{name}}",
    wifiMappings: [mapping],
  });
  await store.setLinkFormat("places/{{name}}");
  expect(store.autoFillDailyNotes).toBe(false);
  disk = { ...disk, autoFillDailyNotes: true };
  await store.reload();
  expect(store.autoFillDailyNotes).toBe(true);
});

test("failed format and mapping writes leave committed state intact, and a retry loads current vault data", async () => {
  let disk: Record<string, unknown> = {
    futureOption: 42,
    linkFormat: "places/{{name}}",
    wifiMappings: [mapping],
  };
  let fail = true;
  const settings = new VaultSettings(
    async () => disk,
    async (next) => {
      if (fail) throw Error("disk full");
      disk = next;
    },
  );
  await settings.reload();
  await expect(settings.setLinkFormat("new/{{name}}")).rejects.toThrow(
    "disk full",
  );
  await expect(settings.setMapping(mapping.ssid)).rejects.toThrow("disk full");
  await expect(settings.setMapping("Guest", city)).rejects.toThrow("disk full");
  expect(settings.linkFormat).toBe("places/{{name}}");
  expect(settings.wifiMappings).toEqual([mapping]);
  fail = false;
  disk.otherDevice = "new key";
  await Promise.all([
    settings.setMapping("Guest", city),
    settings.setMapping(mapping.ssid),
    settings.setLinkFormat("new/{{name}}"),
  ]);
  expect(disk).toEqual({
    futureOption: 42,
    otherDevice: "new key",
    linkFormat: "new/{{name}}",
    wifiMappings: [{ ...mapping, ssid: "Guest" }],
  });
  expect(settings.wifiMappings).toEqual([{ ...mapping, ssid: "Guest" }]);
});

test("pending saves, rapid format edits, and external reloads publish in order", async () => {
  let disk: Record<string, unknown> = { linkFormat: "start/{{name}}" };
  const gate = Promise.withResolvers<void>(),
    writing = Promise.withResolvers<void>();
  const writes: unknown[] = [];
  const store = new VaultSettings(
    async () => disk,
    async (next) => {
      writing.resolve();
      await gate.promise;
      writes.push(next.linkFormat);
      disk = next;
    },
  );
  await store.reload();
  const first = store.setLinkFormat("a/{{name}}");
  await writing.promise;
  const reload = store.reload(),
    second = store.setLinkFormat("ab/{{name}}");
  expect(store.linkFormat).toBe("start/{{name}}");
  gate.resolve();
  await Promise.all([first, reload, second]);
  expect(writes).toEqual(["a/{{name}}", "ab/{{name}}"]);
  expect(store.linkFormat).toBe("ab/{{name}}");
  disk = { linkFormat: "bad value", wifiMappings: [null, mapping] };
  await store.reload();
  expect(store.linkFormat).toBe("{{name}}");
  expect(store.wifiMappings).toEqual([mapping]);
});

test("bulk saves are atomic, retryable and detect a concurrent mapping edit", async () => {
  let disk: Record<string, unknown> = {
    wifiMappings: [mapping],
    futureOption: 7,
  };
  let writes = 0,
    fail = false;
  const store = new VaultSettings(
    async () => disk,
    async (next) => {
      if (fail) throw Error("disk full");
      writes++;
      disk = next;
    },
  );
  await store.reload();
  const base = store.wifiMappings;
  const guest = { ...mapping, ssid: "Guest" };
  fail = true;
  await expect(store.replaceMappings(base, [guest])).rejects.toThrow(
    "disk full",
  );
  expect(store.wifiMappings).toEqual(base);
  expect(disk.wifiMappings).toEqual(base);
  fail = false;
  disk.linkFormat = "places/{{name}}";
  await store.replaceMappings(base, [guest]);
  expect(disk).toEqual({
    wifiMappings: [guest],
    futureOption: 7,
    linkFormat: "places/{{name}}",
  });
  const synced = { ...mapping, ssid: "From phone" };
  disk.wifiMappings = [guest, synced];
  await expect(store.replaceMappings(store.wifiMappings, [])).rejects.toThrow(
    "saved mappings changed",
  );
  expect(writes).toBe(1);
  expect(disk.wifiMappings).toEqual([guest, synced]);
  expect(store.wifiMappings).toEqual([guest, synced]);
  await store.replaceMappings(store.wifiMappings, []);
  expect(store.wifiMappings).toEqual([]);
  expect(disk.wifiMappings).toEqual([]);
});

test("row edits reject malformed or duplicate stored mappings without deleting entries", async () => {
  for (const broken of [
    null,
    { ...mapping, ssid: "Hotel", cityId: -2 },
    { ...mapping },
  ]) {
    const disk = { wifiMappings: [mapping, broken] };
    let writes = 0;
    const settings = new VaultSettings(
      async () => disk,
      async () => {
        writes++;
      },
    );
    await settings.reload();
    await expect(settings.setMapping("Cafe", city)).rejects.toThrow(
      "invalid or duplicate",
    );
    await expect(settings.setMapping("Office")).rejects.toThrow(
      "invalid or duplicate",
    );
    await expect(
      settings.replaceMappings(settings.wifiMappings, []),
    ).rejects.toThrow("invalid or duplicate");
    expect(writes).toBe(0);
    expect(disk.wifiMappings).toEqual([mapping, broken]);
  }
});
