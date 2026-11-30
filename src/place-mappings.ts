import { isMap, isNode, isScalar, LineCounter, parseDocument } from "yaml";
import {
  citiesInCountry,
  countryName,
  fold,
  type CityChoice,
} from "./geonames";
import { customCity, type ChosenPlace } from "./chosen-place";
import { normalizeSignal, signalKinds, type Signal } from "./signals";

export interface PlaceMapping extends Signal {
  place: ChosenPlace;
}

export const mappingExamples =
  "monitor ABC123: Munich, DE\ndns office.example.com: Berlin, DE";

// Bound parser work even for a single large scalar or an input made entirely of comments.
function checkTextSize(text: string) {
  const limit = 64 * 1024;
  if (text.length > limit || new TextEncoder().encode(text).length > limit)
    throw new Error("Keep the mapping text within 64 KiB.");
}

export function parseMappings(text: string): PlaceMapping[] {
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
      "Line " + lines.linePos(issue.pos[0]).line + ". " + issue.message,
    );
  if (!doc.contents) return [];
  if (!isMap(doc.contents))
    throw new Error(
      "Line 1. Use one rule per line, like monitor ABC123: Munich, DE.",
    );
  if (doc.contents.items.length > 100)
    throw new Error("Use at most 100 place mappings.");
  const countries = new Map<string, Map<string, CityChoice[]>>();
  // YAML's default duplicate check scans every preceding key. Validate this flat schema in one pass.
  const seen = new Set<string>();
  return doc.contents.items.map(({ key, value }) => {
    const offset = isNode(key) ? key.range?.[0] : 0;
    const line = "Line " + lines.linePos(offset ?? 0).line + ". ";
    const matchKey =
      isScalar(key) &&
      typeof key.value === "string" &&
      /^(\S+)\s+(.+)$/u.exec(key.value);
    const kind = matchKey && signalKinds.find((kind) => kind === matchKey[1]);
    if (!kind || !matchKey)
      throw new Error(
        line +
          "Start the rule with monitor or dns, followed by its identifier.",
      );
    const id = normalizeSignal(kind, matchKey[2]!);
    if (!id) throw new Error(line + "Invalid " + kind + " identifier.");
    const ruleKey = kind + " " + id;
    if (seen.has(ruleKey))
      throw new Error(line + "Duplicate rule for " + ruleKey + ".");
    seen.add(ruleKey);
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
          kind,
          id,
          place: customCity(value.get("custom"), value.get("country")),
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
    let index = countries.get(countryCode);
    if (!index) {
      index = new Map();
      for (const candidate of citiesInCountry(countryCode)) {
        const key = fold(candidate.city);
        const group = index.get(key);
        if (group) group.push(candidate);
        else index.set(key, [candidate]);
      }
      countries.set(countryCode, index);
    }
    const matches = index.get(fold(name)) ?? [];
    const cityId = match[3] ? Number(match[3]) : undefined;
    if (cityId === undefined && matches.length > 1) {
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
      cityId === undefined
        ? matches[0]
        : matches.find((city) => city.id === cityId);
    if (city) return { kind, id, place: city };
    throw new Error(
      line +
        "Could not find “" +
        name +
        "” in " +
        countryCode +
        (cityId === undefined
          ? ". Check the spelling or use { custom: City name, country: " +
            countryCode +
            " }."
          : " with GeoNames ID " + cityId + "."),
    );
  });
}
