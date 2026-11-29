import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { gzipSync, strFromU8, strToU8, unzipSync } from "fflate";

const input = process.argv[2];
if (!input)
  throw new Error(
    "Usage: bun run data:generate <directory containing the four pinned source files>",
  );
async function readPinned(name: string, expected: string) {
  const bytes = await Bun.file(join(input!, name)).bytes();
  const actual = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
  if (actual !== expected)
    throw new Error(`Unexpected SHA-256 for ${name}: ${actual}`);
  return bytes;
}

const zip = await readPinned(
  "cities5000.zip",
  "6a28a2cadbb4b74f4bd415b56c248c43c52154f81d1c4fcdcd78c8596aefa211",
);
const info = await readPinned(
  "countryInfo.txt",
  "79f8f59ea01cbb40438bf1856dd6c2ff201f03f8fc72d0530b2646aaf603ef04",
);
const countries: Record<string, string> = {};
for (const line of strFromU8(info).split(/\r?\n/)) {
  if (!line || line.startsWith("#")) continue;
  const [code, , , , name] = line.split("\t");
  if (!code || !/^[A-Z]{2}$/.test(code) || !name || countries[code])
    throw new Error("Invalid country row");
  countries[code] = name;
}

const raw = unzipSync(zip, { filter: (f) => f.name === "cities5000.txt" })[
  "cities5000.txt"
];
if (!raw) throw new Error("Missing cities5000.txt");
const admin1 = await readPinned(
  "admin1CodesASCII.txt",
  "2e4867f5397acb056ea26377601b57af37cb4c81399770225018e9e439e91ad3",
);
const regions: Record<string, string> = {};
for (const line of strFromU8(admin1).split(/\r?\n/)) {
  const [code, name] = line.split("\t");
  if (code && name) regions[code] = name;
}
const groups = new Map<string, [number, string, number, number, string][]>();
const ids = new Set<number>();
for (const line of strFromU8(raw).split(/\r?\n/)) {
  const [
    idText,
    name,
    ,
    ,
    latText,
    lonText,
    category,
    feature,
    code,
    ,
    adminCode,
  ] = line.split("\t");
  if (category !== "P" || !/^(PPL|PPLC|PPLG|PPLA[2-5]?)$/.test(feature ?? ""))
    continue;
  const id = Number(idText),
    lat = Number(latText),
    lon = Number(lonText);
  if (
    !code ||
    !countries[code] ||
    !name ||
    !Number.isSafeInteger(id) ||
    id <= 0 ||
    ids.has(id) ||
    !latText ||
    !lonText ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    Math.abs(lat) > 90 ||
    Math.abs(lon) > 180
  )
    throw new Error(`Invalid city ${idText}`);
  ids.add(id);
  const group = groups.get(code) ?? [];
  group.push([
    id,
    name,
    Math.round(lat * 1e5),
    Math.round(lon * 1e5),
    adminCode ?? "",
  ]);
  groups.set(code, group);
}

const cities: Record<string, string> = {};
for (const code of [...groups.keys()].sort()) {
  const rows = groups.get(code)!.sort((a, b) => a[0] - b[0]);
  const bytes = gzipSync(strToU8(JSON.stringify(rows)), { level: 9, mtime: 0 });
  cities[code] = Buffer.from(bytes).toString("base64");
}
const dir = new URL("../data/", import.meta.url);
await mkdir(dir, { recursive: true });
await Bun.write(
  new URL("geonames.json", dir),
  JSON.stringify({ countries, regions, cities }) + "\n",
);
console.log(
  `Generated ${ids.size} cities, ${Object.keys(countries).length} countries`,
);

const geometry = await readPinned(
  "map-units.geojson",
  "b8d421aca6e9e08e8cdf09cc26af111cc3e0deba4fe915611d58ade71e8a4db0",
);
type Polygon = [number, number][][];
type Feature = {
  properties: { ISO_A2_EH: string };
  geometry:
    | { type: "Polygon"; coordinates: Polygon }
    | { type: "MultiPolygon"; coordinates: Polygon[] };
};
type Box = [number, number, number, number];
const bounds: Record<string, Box[]> = {};
const rings = new Map<string, number[][][]>();
for (const feature of JSON.parse(strFromU8(geometry)).features as Feature[]) {
  const iso = feature.properties.ISO_A2_EH;
  const code = Object.prototype.hasOwnProperty.call(countries, iso) ? iso : "?";
  const polygons =
    feature.geometry.type === "Polygon"
      ? [feature.geometry.coordinates]
      : feature.geometry.coordinates;
  for (const polygon of polygons) {
    const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
    const deltas = polygon.map((ring) => {
      let prevX = 0,
        prevY = 0;
      const coords: number[] = [];
      for (const [lng, lat] of ring) {
        const x = Math.round(lng * 1e4),
          y = Math.round(lat * 1e4);
        if (coords.length && Math.abs(x - prevX) > 180e4)
          throw new Error(
            "Split polygons at the antimeridian before encoding.",
          );
        box[0] = Math.min(box[0], x);
        box[1] = Math.min(box[1], y);
        box[2] = Math.max(box[2], x);
        box[3] = Math.max(box[3], y);
        coords.push(x - prevX, y - prevY);
        prevX = x;
        prevY = y;
      }
      return coords;
    });
    (bounds[code] ??= []).push(box);
    if (!rings.has(code)) rings.set(code, []);
    rings.get(code)!.push(deltas);
  }
}
const shapes: Record<string, string> = {};
for (const [code, polygons] of rings)
  shapes[code] = Buffer.from(
    gzipSync(strToU8(JSON.stringify(polygons)), { level: 9, mtime: 0 }),
  ).toString("base64");
await Bun.write(
  new URL("boundaries.json", dir),
  JSON.stringify({ bounds, shapes }) + "\n",
);
