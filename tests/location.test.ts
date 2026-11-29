import { afterAll, beforeAll, expect, test } from "bun:test";
import { geoJSProvider, parseGeoJS } from "../src/geojs";
import { resolveNames } from "../src/geonames";

beforeAll(() => {
  Object.defineProperty(globalThis, "window", {
    value: { setTimeout, clearTimeout },
    configurable: true,
  });
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "window");
});

const berlin = {
  country_code: "DE",
  latitude: "52.5200",
  longitude: "13.4050",
  city: "Berlin",
  accuracy: 50,
};
test("GeoJS self lookup uses the fixed account-free endpoint and local names", async () => {
  const provider = geoJSProvider(async (options) => {
    expect(options).toEqual({
      url: "https://get.geojs.io/v1/ip/geo.json",
      throw: false,
    });
    return { status: 200, json: { ...berlin, country: "untrusted label" } };
  });
  expect(resolveNames(await provider.locate(), true)).toMatchObject({
    city: "Berlin",
    country: "Germany",
  });
});

test("country survives coarse, incomplete, and out-of-range evidence", () => {
  for (const change of [
    { accuracy: 1000 },
    { accuracy: null },
    { accuracy: -1 },
    { accuracy: 0 },
    { latitude: 91 },
    { latitude: "" },
    { longitude: Infinity },
    { city: "" },
    { latitude: "0", longitude: "0" },
  ]) {
    expect(resolveNames(parseGeoJS({ ...berlin, ...change }), true)).toEqual({
      country: "Germany",
    });
  }
  expect(
    resolveNames(parseGeoJS({ ...berlin, country_code: "ZZ" }), true),
  ).toEqual({});
  expect(resolveNames(parseGeoJS(berlin), false)).toEqual({
    country: "Germany",
  });
});

test("coordinates resolve within the reported country and preserve Unicode names", () => {
  expect(
    resolveNames(
      parseGeoJS({
        ...berlin,
        country_code: "BR",
        latitude: -23.5505,
        longitude: -46.6333,
        city: "São Paulo",
      }),
      true,
    ),
  ).toMatchObject({ country: "Brazil", city: "São Paulo" });
});

test("provider surfaces invalid responses and service errors", async () => {
  expect(() => parseGeoJS([])).toThrow("country");
  expect(() => parseGeoJS(null)).toThrow("invalid response");
  await expect(
    geoJSProvider(async () => ({ status: 429, json: {} })).locate(),
  ).rejects.toThrow("rate limit");
  await expect(
    geoJSProvider(async () => {
      throw new Error("offline");
    }).locate(),
  ).rejects.toThrow("connection");
});
