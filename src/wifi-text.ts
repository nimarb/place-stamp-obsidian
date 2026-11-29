import {
  type Document,
  isMap,
  isNode,
  isScalar,
  LineCounter,
  parseDocument,
} from "yaml";
import {
  citiesInCountry,
  countryName,
  fold,
  type CityChoice,
} from "./geonames";
import { customCity, placeRef } from "./chosen-place";
import { checkMappingCount, validSsid, type WifiMapping } from "./wifi";

// Bound parser work even for a single large scalar or an input made entirely of comments.
function checkTextSize(text: string) {
  const limit = 64 * 1024;
  if (text.length > limit || new TextEncoder().encode(text).length > limit)
    throw new Error("Keep the Wi-Fi mapping text within 64 KiB.");
}

// Only index countries used in this editor. IDs distinguish cities with the same name.
export function createMappingTextEditor() {
  const countries = new Map<
    string,
    { byId: Map<number, CityChoice>; byName: Map<string, CityChoice[]> }
  >();
  function country(code: string) {
    let index = countries.get(code);
    if (!index) {
      index = { byId: new Map(), byName: new Map() };
      for (const city of citiesInCountry(code)) {
        index.byId.set(city.id, city);
        const name = fold(city.city);
        const matches = index.byName.get(name);
        if (matches) matches.push(city);
        else index.byName.set(name, [city]);
      }
      countries.set(code, index);
    }
    return index;
  }

  function format(
    mappings: WifiMapping[],
    previous = "",
    saved: WifiMapping[] = [],
  ) {
    checkMappingCount(mappings.length);
    checkTextSize(previous);
    const doc: Document = parseDocument(previous, {
      schema: "failsafe",
      uniqueKeys: false,
    });
    if (!isMap(doc.contents)) doc.contents = doc.createNode(new Map());
    const keys = new Set(mappings.map((row) => row.ssid));
    for (const row of saved) if (!keys.has(row.ssid)) doc.delete(row.ssid);
    const original = new Map(saved.map((row) => [row.ssid, row]));
    for (const { ssid, countryCode, cityId, customCity } of mappings) {
      const old = original.get(ssid);
      if (
        old &&
        old.countryCode === countryCode &&
        old.cityId === cityId &&
        old.customCity === customCity
      )
        continue;
      if (customCity !== undefined) {
        const value = doc.createNode({
          custom: customCity,
          country: countryCode,
        });
        value.flow = true;
        doc.set(ssid, value);
        continue;
      }
      const { byId, byName } = country(countryCode);
      const city = byId.get(cityId);
      const label = (city?.city ?? "Unknown city") + ", " + countryCode;
      const unique = city && byName.get(fold(city.city))?.length === 1;
      doc.set(ssid, unique ? label : label + " (" + cityId + ")");
    }
    if (!mappings.length && !previous) return "";
    return doc
      .toString({ lineWidth: 0, defaultKeyType: "QUOTE_DOUBLE" })
      .trimEnd();
  }

  function parse(
    text: string,
    original: WifiMapping[] = [],
    lineOffset = 0,
  ): WifiMapping[] {
    checkTextSize(text);
    if (!text.trim()) return [];
    const lines = new LineCounter();
    const doc = parseDocument(text, {
      schema: "failsafe",
      lineCounter: lines,
      prettyErrors: false,
      uniqueKeys: false,
    });
    const issue = doc.errors[0] ?? doc.warnings[0];
    if (issue)
      throw new Error(
        "Line " +
          (lines.linePos(issue.pos[0]).line + lineOffset) +
          ". " +
          issue.message,
      );
    if (!doc.contents) return [];
    if (!isMap(doc.contents))
      throw new Error(
        "Line " +
          (lineOffset + 1) +
          ". Use one Wi-Fi name and city per line, like Home: Munich, DE.",
      );
    checkMappingCount(doc.contents.items.length);
    // YAML's default duplicate check scans every preceding key. Validate this flat schema in one pass.
    const seen = new Set<string>();
    return doc.contents.items.map(({ key, value }) => {
      const offset = isNode(key) ? key.range?.[0] : 0;
      const line =
        "Line " + (lines.linePos(offset ?? 0).line + lineOffset) + ". ";
      if (!isScalar(key) || !validSsid(key.value))
        throw new Error(line + "Enter a Wi-Fi name of 1–32 UTF-8 bytes.");
      const ssid = key.value;
      if (seen.has(ssid)) throw new Error(line + "Duplicate Wi-Fi name.");
      seen.add(ssid);
      if (isMap(value)) {
        if (
          value.items.length !== 2 ||
          !value.has("custom") ||
          !value.has("country")
        )
          throw new Error(
            line + "A custom city needs exactly the fields custom and country.",
          );
        try {
          return {
            ssid,
            ...placeRef(customCity(value.get("custom"), value.get("country"))),
          };
        } catch (error) {
          throw new Error(line + (error as Error).message);
        }
      }
      const match =
        isScalar(value) &&
        typeof value.value === "string" &&
        /^(.+),\s*([A-Z]{2})(?:\s+\((\d+)\))?$/i.exec(value.value.trim());
      if (!match)
        throw new Error(
          line + "Enter the city and two-letter country code, like Munich, DE.",
        );
      const name = match[1]!.trim(),
        countryCode = match[2]!.toUpperCase();
      if (!countryName(countryCode))
        throw new Error(line + "Unknown country code " + countryCode + ".");
      const matches = country(countryCode).byName.get(fold(name)) ?? [];
      const id = match[3] ? Number(match[3]) : undefined;
      if (id === undefined && matches.length > 1) {
        const choices = matches
          .map((city) => (city.region ?? city.city) + " (" + city.id + ")")
          .join(", ");
        throw new Error(
          line +
            "Several cities match. Add the GeoNames ID in parentheses after " +
            countryCode +
            ". Options: " +
            choices +
            ".",
        );
      }
      const city =
        id === undefined ? matches[0] : matches.find((city) => city.id === id);
      if (city) return { ssid, countryCode, cityId: city.id };
      // Keep unresolved saved entries editable when the snapshot lacks their city.
      if (
        name === "Unknown city" &&
        id !== undefined &&
        original.some(
          (row) =>
            row.ssid === ssid &&
            row.cityId === id &&
            row.countryCode === countryCode,
        )
      )
        return { ssid, countryCode, cityId: id };
      throw new Error(
        line +
          "Could not find “" +
          name +
          "” in " +
          countryCode +
          (id === undefined
            ? ". Check the spelling or use { custom: City name, country: " +
              countryCode +
              " }."
            : " with GeoNames ID " + id + "."),
      );
    });
  }

  return { format, parse };
}
