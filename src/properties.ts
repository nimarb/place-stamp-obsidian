import { isMap, isSeq, parseDocument } from "yaml";

export function frontmatterRegion(text: string) {
  const open = /^\uFEFF?---[ \t]*\r?\n/.exec(text);
  if (!open) return;
  const start = open[0].length;
  const rest = text.slice(start);
  const close = /^---[ \t]*\r?$(?:\n)?/m.exec(rest);
  if (!close)
    throw new Error("Close the note’s YAML properties with --- first.");
  const source = rest.slice(0, close.index);
  return {
    start,
    end: start + close.index,
    body: start + close.index + close[0].length,
    source,
  };
}

export function frontmatter(text: string) {
  const region = frontmatterRegion(text);
  if (!region) return;
  return { ...region, ...parseProperties(region.source) };
}

export function parseProperties(source: string) {
  const doc = parseDocument(source);
  if (doc.errors.length || (doc.contents && !isMap(doc.contents)))
    throw new Error("Fix the note’s YAML properties before continuing.");
  const map = isMap(doc.contents) ? doc.contents : undefined;
  return { doc, map };
}

export type Properties = ReturnType<typeof frontmatter>;

// Insert a block of new YAML entries without reserializing the user's existing properties.
export function appendProperties(
  target: NonNullable<Properties>,
  entries: string,
) {
  if (target.map?.flow)
    throw new Error("Use block-style YAML to add properties.");
  const source = target.source;
  const firstKey = target.map?.range?.[0] ?? 0;
  const lineStart = source.lastIndexOf("\n", firstKey - 1) + 1;
  const indent = /^ */.exec(source.slice(lineStart, firstKey))![0];
  // doc.range[1] ends the YAML value, before trailing comments and an explicit "..." marker.
  const offset = target.doc.directives?.docEnd
    ? target.doc.range![1]
    : source.length;
  const text = entries.replace(/^(?=[^\r\n])/gm, indent);
  parseProperties(source.slice(0, offset) + text + source.slice(offset));
  return { from: target.start + offset, to: target.start + offset, text };
}

export function noteCoordinates(
  properties: Properties,
): [number, number] | undefined {
  const map = properties?.map;
  if (!map?.has("coordinates")) return;
  const raw: unknown = map.get("coordinates");
  const pair =
    typeof raw === "string"
      ? raw.split(",")
      : isSeq(raw)
        ? raw.toJSON()
        : undefined;
  if (Array.isArray(pair) && pair.length === 2) {
    const [lat, lon] = pair.map((v) =>
      typeof v === "number"
        ? v
        : typeof v === "string" &&
            /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(v.trim())
          ? Number(v)
          : NaN,
    );
    if (
      Number.isFinite(lat) &&
      Number.isFinite(lon) &&
      Math.abs(lat!) <= 90 &&
      Math.abs(lon!) <= 180
    )
      return [lat!, lon!];
  }
  throw new Error(
    "Set coordinates to a latitude, longitude pair or a two-item list.",
  );
}
