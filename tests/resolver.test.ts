import { expect, test } from "bun:test";
import { resolvePlace, type Resolution } from "../src/resolver";
import { readOverride } from "../src/override";
import type { LocationEstimate } from "../src/geojs";

const signal = { kind: "monitor", id: "Office" } as const;
const mapping = {
  ...signal,
  place: { countryCode: "DE", country: "Germany", city: "Munich", id: 2867714 },
};
const manualOverride = { countryCode: "DE", cityId: 2867714, expiresAt: null };
const estimate: LocationEstimate = { countryCode: "FR" };
function fixture() {
  const probe = Promise.withResolvers<{ kind: "monitor"; id: string }[]>();
  const ip = Promise.withResolvers<LocationEstimate>();
  const state = {
    mappings: [mapping],
    manual: undefined as unknown,
    point: undefined as [number, number] | undefined,
    allowed: true,
    current: true,
    needCity: true,
  };
  const calls = { probe: 0, ip: 0 };
  const sources = {
    manual: () => readOverride(state.manual),
    mappings: () => state.mappings,
    detect: () => {
      calls.probe++;
      return probe.promise;
    },
    locate: () => {
      calls.ip++;
      return ip.promise;
    },
    ipAllowed: () => state.allowed,
  };
  const run = async (mode: "fill" | "suggest" | "override") => {
    let result: Resolution | undefined;
    await resolvePlace(sources, {
      mode,
      context: () =>
        state.current
          ? {
              point: mode === "override" ? undefined : state.point,
              needCity: state.needCity,
            }
          : undefined,
      accept: (value) => {
        result = value;
      },
    });
    return result;
  };
  return { state, calls, probe, ip, run };
}

for (const mode of ["fill", "suggest"] as const) {
  test(
    mode + " rechecks coordinates and manual override after a signal read",
    async () => {
      for (const source of ["coordinates", "manual", "probe"] as const) {
        const f = fixture();
        const pending = f.run(mode);
        if (source === "coordinates") f.state.point = [52.52, 13.405];
        if (source === "manual")
          f.state.manual = { ...manualOverride, cityId: 2950159 };
        f.probe.resolve([signal]);
        expect(await pending).toMatchObject({
          source: {
            coordinates: "Note coordinates",
            manual: "Device override",
            probe: "Place mapping",
          }[source],
          place: { city: source === "probe" ? "Munich" : "Berlin" },
        });
        expect(f.calls).toEqual({ probe: 1, ip: 0 });
      }
    },
  );
  test(
    mode +
      " drops stale work after the editor or picker closes or consent changes",
    async () => {
      for (const change of [
        "closed",
        "revoked",
        "mapped",
        "removed",
      ] as const) {
        const f = fixture();
        if (change !== "closed") f.state.mappings = [];
        const pending = f.run(mode);
        if (change === "closed") {
          f.state.current = false;
          f.probe.resolve([signal]);
        }
        if (change === "revoked") {
          f.state.allowed = false;
          f.ip.resolve(estimate);
        }
        if (change === "mapped") {
          f.state.mappings = [mapping];
          f.probe.resolve([signal]);
          f.ip.reject(Error("offline"));
        }
        if (change === "removed") {
          f.state.current = false;
          f.ip.resolve(estimate);
        }
        const result = await pending;
        if (change === "mapped")
          expect(result).toMatchObject({
            source: "Place mapping",
            place: { city: "Munich" },
          });
        else expect(result).toBeUndefined();
        expect(f.calls.ip).toBe(change === "closed" ? 0 : 1);
      }
    },
  );
}
test("coordinates win even with an override, with country-only and ocean results preserved", async () => {
  const f = fixture();
  f.state.manual = manualOverride;
  f.state.needCity = false;
  f.state.point = [52.52, 13.405];
  expect(await f.run("fill")).toMatchObject({
    source: "Note coordinates",
    place: { country: "Germany" },
  });
  f.state.point = [0, 0];
  expect(await f.run("suggest")).toEqual({
    source: "Note coordinates",
    place: {},
  });
  expect(f.calls).toEqual({ probe: 0, ip: 0 });
});
test("override status stays offline and reports expiry, an unreadable record, or unmatched monitor", async () => {
  for (const [raw, status] of [
    [null, "none"],
    [{ ...manualOverride, expiresAt: 1 }, "expired"],
    [mapping, "unavailable"],
    ["malformed", "unavailable"],
  ] as const) {
    const f = fixture();
    f.state.manual = raw;
    f.probe.resolve([{ ...signal, id: "Other" }]);
    expect(await f.run("override")).toMatchObject({
      source: "No override",
      manual: { status },
      checkedMappings: true,
    });
    expect(f.calls).toEqual({ probe: 1, ip: 0 });
  }
  const f = fixture();
  f.state.manual = manualOverride;
  expect(await f.run("override")).toMatchObject({
    source: "Device override",
    place: { city: "Munich" },
  });
  expect(f.calls).toEqual({ probe: 0, ip: 0 });
});
test("Mapping and override misses fall through to GeoJS only with consent", async () => {
  for (const allow of [true, false]) {
    const f = fixture();
    f.state.manual = { ...manualOverride, expiresAt: 1 };
    f.state.allowed = allow;
    f.probe.resolve([{ ...signal, id: "office" }]);
    const pending = f.run("fill");
    f.ip.resolve(estimate);
    const result = await pending;
    if (allow)
      expect(result).toEqual({
        source: "Approximate IP guess",
        place: { country: "France" },
      });
    else expect(result?.source).toBe("No override");
    expect(f.calls).toEqual({ probe: 1, ip: Number(allow) });
  }
});
