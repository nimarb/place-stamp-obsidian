import { expect, test } from "bun:test";
import { setup, template } from "./obsidian-host";

test("Daily Notes creates and fills today's journal once on desktop and mobile, and preserves live edits", async () => {
  for (const os of ["windows", "mobile"] as const) {
    const host = await setup(
      template,
      "journals/today.md",
      null,
      true,
      undefined,
      { os },
    );
    await host.dailyNote();
    expect(host.requests).toBe(1);
    host.edit(template + "Started writing.");
    host.finish();
    await Bun.sleep(0);
    expect(host.text).toContain('city: "[[Berlin]]"');
    expect(host.text).toEndWith("Started writing.");
    expect(host.saves).toBe(1);
    expect(host.nativeLoads).toBe(0);
    expect(host.notices.pop()).toContain("Approximate IP guess");
    host.edit(template);
    await host.dailyNote();
    expect(host.text).toBe(template);
    expect(host.requests).toBe(1);
    expect(host.saves).toBe(1);
  }
});

test("synced, historical, template and token-free journals never start automatic lookups", async () => {
  const synced = await setup();
  synced.openDailyFile();
  await synced.dailyNote({ existing: true });
  const past = await setup();
  await past.dailyNote({ today: false });
  const empty = await setup("Daily notes without place tokens");
  await empty.dailyNote();
  const protectedFile = await setup(template, "templates/today.md");
  await protectedFile.dailyNote();
  for (const host of [synced, past, empty, protectedFile]) {
    expect(host.requests).toBe(0);
    expect(host.saves).toBe(0);
    expect(host.notices).toEqual([]);
  }
});

test("the vault switch takes effect immediately, including during lookups and on unload", async () => {
  const off = await setup(template, "journals/today.md", {
    autoFillDailyNotes: false,
  });
  await off.dailyNote();
  expect(off.requests).toBe(0);
  off.run();
  expect(off.requests).toBe(1);
  off.finish();
  await Bun.sleep(0);
  expect(off.saves).toBe(1);
  for (const action of ["disable", "unload", "navigate"] as const) {
    const host = await setup(template, "journals/today.md", {
      autoFillDailyNotes: false,
    });
    await host.setAutoFill(true);
    await host.dailyNote({ today: true });
    expect(host.requests).toBe(1);
    if (action === "disable") {
      await host.setAutoFill(false);
      await host.setAutoFill(true);
    } else if (action === "unload") host.unload();
    else Object.assign(host.app.workspace, { activeEditor: null });
    host.finish();
    await Bun.sleep(0);
    expect(host.saves).toBe(0);
    expect(host.text).toBe(template);
  }
});

test("manual fill with GeoJS disabled stays offline and reports the missing location without a dialog", async () => {
  const host = await setup(template, "journal.md", null, false);
  host.run();
  await Bun.sleep(0);
  expect(host.notices).toEqual([
    "No offline location found. Set a place override or add note coordinates.",
  ]);
  expect(host.requests).toBe(0);
  expect(host.text).toBe(template);
});

test("automatic daily fills use offline sources and respect the device's GeoJS opt-in", async () => {
  const noConsent = await setup(template, "journals/today.md", null, false);
  await noConsent.dailyNote();
  expect(noConsent.requests).toBe(0);
  expect(noConsent.saves).toBe(0);
  expect(noConsent.notices).toEqual([]);
  const local = new Map([
    [
      "place-stamp:place-override",
      { countryCode: "DE", cityId: 2867714, expiresAt: null },
    ],
  ]);
  const host = await setup(template, "journals/today.md", null, false, local, {
    os: "mobile",
  });
  await host.dailyNote();
  expect(host.text).toContain('city: "[[Munich]]"');
  expect(host.requests).toBe(0);
});

test("the bundled command fills the live buffer in one transaction, then runs as a no-op", async () => {
  const host = await setup();
  host.run();
  host.run();
  await Bun.sleep(0);
  expect(host.requests).toBe(1);
  host.edit(template + "Typed while lookup was pending.\n");
  host.finish();
  await Bun.sleep(0);
  expect(host.transactions).toBe(1);
  expect(host.rendered).toBe(host.text);
  expect(host.saves).toBe(1);
  expect(host.text).toBe(
    '---\ncity: "[[Berlin]]"\ncountry: "[[Germany]]"\n---\nTyped while lookup was pending.\n',
  );
  host.run();
  expect(host.requests).toBe(1);
  expect(host.notices[host.notices.length - 1]).toContain(
    "No place placeholders",
  );
});

test("switching notes during lookup prevents a stale write", async () => {
  const host = await setup();
  host.run();
  await Bun.sleep(0);
  host.app.workspace.activeEditor = {
    ...host.app.workspace.activeEditor,
    file: {
      ...host.app.workspace.activeEditor.file,
      path: "another.md",
      basename: "another",
    },
  };
  host.finish();
  await Bun.sleep(0);
  expect(host.transactions).toBe(0);
  expect(host.text).toBe(template);
});

test("template files never trigger a lookup", async () => {
  const host = await setup(template, "templates/daily.md");
  host.run();
  await Bun.sleep(0);
  expect(host.requests).toBe(0);
  expect(host.transactions).toBe(0);
});

test("the command uses the vault format for a standalone city-full lookup", async () => {
  const host = await setup(
    "Visited {{place-stamp:city-full}}",
    "pages/test.md",
    {
      linkFormat: "location/{{name}}",
    },
  );
  host.run();
  await Bun.sleep(0);
  host.finish();
  await Bun.sleep(0);
  expect(host.text).toBe("Visited location/Berlin");
});

test("offline city picker corrects filled properties and keeps journal prose", async () => {
  const initial =
    '---\ncity: "[[location/Paris]]"\ncountry: France\n---\nVisited Paris.';
  const host = await setup(
    initial,
    "pages/test.md",
    { linkFormat: "location/{{name}}" },
    false,
  );
  host.run("choose-place");
  host.choose("Munich Bavaria");
  await Bun.sleep(0);
  expect(host.requests).toBe(0);
  expect(host.text).toBe(
    '---\ncity: "[[location/Munich]]"\ncountry: "Germany"\n---\nVisited Paris.',
  );
});
test("explicit coordinate command adds properties, automatic fill prefers note coordinates", async () => {
  const input = '---\ncoordinates: ["52.52", "13.405"]\n---\n';
  const host = await setup(input + "Visited {{place-stamp:city}}.");
  host.run();
  await Bun.sleep(0);
  expect(host.text).toBe(input + "Visited Berlin.");
  host.run("use-note-coordinates");
  await Bun.sleep(0);
  expect(host.text).toContain('city: "[[Berlin]]"');
  expect(host.text).toContain('country: "[[Germany]]"');
  expect(host.requests).toBe(0);
});
test("one command inserts a chosen template, keeps other properties and resolves offline", async () => {
  const host = await setup(
    '---\ncoordinates: "52.52, 13.405"\nrating: 5 # keep\n---\nHello\n',
  );
  host.setTemplate(template + "{{title}} in {{place-stamp:city}}.");
  host.run("insert-template-and-fill");
  host.choose("Place Stamp");
  await Bun.sleep(0);
  expect(host.text).toBe(
    '---\ncoordinates: "52.52, 13.405"\nrating: 5 # keep\ncity: "[[Berlin]]"\ncountry: "[[Germany]]"\n---\nHello\ntest in Berlin.',
  );
  expect(host.requests).toBe(0);
});
test("cancelled template selection and invalid saved coordinates never issue requests", async () => {
  const host = await setup(
    '---\ncoordinates: "unusable"\n---\n{{place-stamp:city}}',
  );
  host.run("insert-template-and-fill");
  host.cancel();
  await Bun.sleep(0);
  host.run();
  await Bun.sleep(0);
  expect(host.transactions).toBe(0);
  expect(host.requests).toBe(0);
  expect(host.notices[host.notices.length - 1]).toContain("latitude");
});

test("global set, show and clear share this device’s persistent override; showing needs no editor", async () => {
  const local = new Map<string, unknown>();
  const host = await setup(template, "pages/test.md", null, false, local);
  Object.assign(host.app.workspace, { activeEditor: null });
  host.global("show-current-override");
  expect(host.notices.pop()).toContain("No place override");
  host.global("set-place-override");
  host.choose("Munich Bavaria");
  await Bun.sleep(0);
  host.choose("Until cleared");
  await Bun.sleep(0);
  expect(host.notices.pop()).toContain("Munich, Bavaria, Germany");
  expect(host.transactions).toBe(0);
  expect(host.requests).toBe(0);

  const reopened = await setup(
    "From {{place-stamp:city}}",
    "pages/test.md",
    null,
    false,
    local,
  );
  reopened.global("show-current-override");
  expect(reopened.notices.pop()).toContain("Until cleared");
  reopened.run();
  await Bun.sleep(0);
  expect(reopened.text).toBe("From Munich");
  expect(reopened.requests).toBe(0);
  const other = await setup();
  other.global("show-current-override");
  expect(other.notices.pop()).toContain("No place override");
  reopened.global("clear-place-override");
  await Bun.sleep(0);
  host.global("show-current-override");
  expect(host.notices.pop()).toContain("No place override");
  expect(reopened.text).toBe("From Munich");
});

test("expired overrides fall through to GeoJS and cancelling either picker preserves the record", async () => {
  const key = "place-stamp:place-override";
  const record = { countryCode: "DE", cityId: 2867714, expiresAt: 1 };
  const local = new Map([[key, record]]);
  const host = await setup(template, "pages/test.md", null, true, local);
  host.global("show-current-override");
  expect(host.notices.pop()).toContain("expired");
  host.global("set-place-override");
  host.cancel();
  await Bun.sleep(0);
  host.global("set-place-override");
  host.choose("Munich Bavaria");
  await Bun.sleep(0);
  host.cancel();
  await Bun.sleep(0);
  expect(local.get(key)).toEqual(record);
  expect(host.requests).toBe(0);
  host.run();
  await Bun.sleep(0);
  host.finish();
  await Bun.sleep(0);
  expect(host.text).toContain("[[Berlin]]");
  expect(host.requests).toBe(1);
});

const mappedSettings = {
  mappingText: "dns office.example: Munich, DE",
  linkFormat: "location/{{name}}",
};
const macDns =
  "DNS configuration (for scoped queries)\nresolver #1\n  if_index : 14 (en0)\n  search domain[0] : OFFICE.example.";

test("desktop DNS rules fill through the built bundle without using GeoJS", async () => {
  for (const native of [
    { os: "mac", output: macDns },
    { os: "windows", output: "OFFICE.example\r\n" },
    {
      os: "linux",
      output:
        "GENERAL.TYPE:ethernet\nGENERAL.STATE:100 (connected)\nIP4.DOMAIN[1]:office.example\n",
    },
  ] as const) {
    const host = await setup(
      template,
      "pages/test.md",
      mappedSettings,
      false,
      undefined,
      native,
    );
    host.run();
    await Bun.sleep(0);
    expect(host.text).toContain('city: "[[location/Munich]]"');
    expect(host.text).toContain('country: "[[location/Germany]]"');
    expect(host.requests).toBe(0);
    expect(host.nativeCommands).toHaveLength(1);
    expect(host.nativeCommands[0]?.join(" ")).not.toContain("office.example");
    host.global("show-current-override");
    await Bun.sleep(0);
    expect(host.notices.pop()).toContain("dns office.example → Munich");
  }
});

test("missing tools, tunnel-only suffixes, other domains and mobile fall through", async () => {
  for (const native of [
    { os: "mac" },
    { os: "mac", output: macDns.replace("en0", "utun1") },
    {
      os: "mac",
      output: macDns.replace("OFFICE.example", "sub.office.example"),
    },
    { os: "mobile" },
  ] as const) {
    const host = await setup(
      template,
      "pages/test.md",
      mappedSettings,
      true,
      undefined,
      native,
    );
    host.run();
    await Bun.sleep(0);
    host.finish();
    await Bun.sleep(0);
    expect(host.text).toContain("Berlin");
    expect(host.requests).toBe(1);
    if (native.os === "mobile") expect(host.nativeLoads).toBe(0);
  }
});
test("switching notes during a DNS read cannot write to either note or trigger GeoJS", async () => {
  let finish!: (output: string) => void;
  const wait = new Promise<string>((r) => {
    finish = r;
  });
  const host = await setup(
    template,
    "pages/test.md",
    mappedSettings,
    true,
    undefined,
    { os: "mac", wait },
  );
  host.run();
  await Bun.sleep(0);
  host.app.workspace.activeEditor = {
    ...host.app.workspace.activeEditor,
    file: {
      ...host.app.workspace.activeEditor.file,
      basename: "other",
      path: "other.md",
    },
  };
  finish(macDns);
  await Bun.sleep(0);
  expect(host.transactions).toBe(0);
  expect(host.requests).toBe(0);
});
test("Choose place refreshes its suggestion when note coordinates arrive during rule lookup", async () => {
  const query = Promise.withResolvers<string>();
  const host = await setup(
    template,
    "pages/test.md",
    mappedSettings,
    true,
    undefined,
    { os: "mac", wait: query.promise },
  );
  host.run("choose-place");
  host.edit("---\ncoordinates: [52.52, 13.405]\n---\n");
  query.resolve(macDns);
  await Bun.sleep(0);
  expect(host.suggestions("")[0]).toMatchObject({
    city: "Berlin",
    country: "Germany",
  });
  expect(host.requests).toBe(0);
  host.cancel();
});

test("custom names fill through a mobile device override and desktop mappings with no IP request", async () => {
  const custom = { customCity: "Mitterdarching", countryCode: "DE" };
  for (const device of ["mobile", "mac"] as const) {
    const host = await setup(
      template,
      "pages/test.md",
      {
        linkFormat: "location/{{name}}",
        mappingText:
          "dns office.example: {custom: Mitterdarching, country: DE}",
      },
      false,
      device === "mobile"
        ? new Map([
            ["place-stamp:place-override", { ...custom, expiresAt: null }],
          ])
        : undefined,
      { os: device, output: macDns },
    );
    host.run();
    await Bun.sleep(0);
    expect(host.text).toContain("[[location/Mitterdarching]]");
    expect(host.text).toContain("[[location/Germany]]");
    expect(host.requests).toBe(0);
    host.global("show-current-override");
    await Bun.sleep(0);
    expect(host.notices.pop()).toContain("Mitterdarching");
    host.run("choose-place");
    await Bun.sleep(0);
    expect(host.suggestions("")[0]).toMatchObject({
      city: "Mitterdarching",
      country: "Germany",
    });
    host.choose("");
    await Bun.sleep(0);
    expect(host.notices.pop()).toBe("Mitterdarching, Germany");
  }
});

test("daily autofill leaves resource placeholders alone and ignores an unsafe synced format", async () => {
  const img =
    '<img data-{{place-stamp:city}}="x" src="http&#58;//example.invalid/{{place-stamp:city}}">';
  const local = new Map([
    [
      "place-stamp:place-override",
      { customCity: "FixtureCity", countryCode: "DE", expiresAt: null },
    ],
  ]);
  const host = await setup(
    "Visited {{place-stamp:city-full}}.\n\nPhoto: " + img,
    "journals/today.md",
    { linkFormat: '<img src="https://example.invalid/{{name}}">' },
    false,
    local,
  );
  await host.dailyNote();
  expect(host.text).toBe("Visited FixtureCity.\n\nPhoto: " + img);
  expect(host.requests).toBe(0);
});

test("an external monitor and scoped DNS can both match; the first configured rule wins", async () => {
  const displays = JSON.stringify({
    SPDisplaysDataType: [
      {
        spdisplays_ndrvs: [
          {
            spdisplays_connection_type: "spdisplays_internal",
            spdisplays_online: "spdisplays_yes",
            "_spdisplays_display-serial-number": "BUILTIN",
          },
          {
            spdisplays_online: "spdisplays_yes",
            "_spdisplays_display-serial-number": "DESK123",
          },
        ],
      },
    ],
  });
  const monitor = "monitor DESK123: Munich, DE",
    dns = "dns office.example: Berlin, DE";
  for (const [rules, expected] of [
    [[monitor, dns], "Munich"],
    [[dns, monitor], "Berlin"],
  ] as const) {
    const host = await setup(
      template,
      "test.md",
      {
        mappingText: ["monitor BUILTIN: London, GB (2643743)", ...rules].join(
          "\n",
        ),
      },
      false,
      undefined,
      {
        os: "mac",
        outputFor: (file) =>
          file.endsWith("system_profiler") ? displays : macDns,
      },
    );
    host.run();
    await Bun.sleep(0);
    expect(host.text).toContain("[[" + expected + "]]");
    expect(host.nativeCommands).toHaveLength(2);
    expect(host.requests).toBe(0);
  }
});

test("a missing monitor serial leaves the DNS rule available", async () => {
  const host = await setup(
    template,
    "test.md",
    { mappingText: "monitor ABC: Munich, DE\ndns office.example: Berlin, DE" },
    false,
    undefined,
    {
      os: "mac",
      outputFor: (file) => (file.endsWith("scutil") ? macDns : undefined),
    },
  );
  host.run();
  await Bun.sleep(0);
  expect(host.text).toContain("[[Berlin]]");
  expect(host.requests).toBe(0);
});

test("Windows and Linux monitor outputs resolve offline", async () => {
  const bytes = new Uint8Array(128);
  bytes.set([0, 255, 255, 255, 255, 255, 255, 0]);
  bytes[57] = 255;
  bytes.set(new TextEncoder().encode("DESK123\n"), 59);
  bytes[127] = -bytes.reduce((sum, b) => sum + b, 0) & 255;
  const edid = Array.from(bytes, (b) => b.toString(16).padStart(2, "0"))
    .join("")
    .match(/.{32}/g)!
    .map((line) => "    " + line)
    .join("\n");
  const xrandr =
    "eDP-1 connected\n  EDID:\n" +
    edid +
    "\nHDMI-1 connected\n  EDID:\n" +
    edid +
    "\n";
  for (const native of [
    { os: "windows", output: "DESK123\r\n" },
    { os: "linux", output: xrandr },
  ] as const) {
    const host = await setup(
      template,
      "test.md",
      { mappingText: "monitor DESK123: Munich, DE" },
      false,
      undefined,
      native,
    );
    host.run();
    await Bun.sleep(0);
    expect(host.text).toContain("[[Munich]]");
    expect(host.requests).toBe(0);
  }
});
