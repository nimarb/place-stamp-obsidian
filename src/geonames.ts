import { gunzipSync, strFromU8 } from "fflate";
import snapshot from "../data/geonames.json";
import type { LocationEstimate } from "./geojs";

export interface PlaceNames {
  country?: string;
  city?: string;
}

export interface CityChoice {
  id: number;
  countryCode: string;
  city: string;
  country: string;
  region?: string;
}

export type ResolvedPlace = CityChoice | { country?: string; city?: undefined };

type City = [
  id: number,
  name: string,
  latitudeE5: number,
  longitudeE5: number,
  regionCode: string,
];
const countries: Record<string, string> = snapshot.countries;
const cityGroups: Record<string, string> = snapshot.cities;
const regions: Record<string, string> = snapshot.regions;
const radians = Math.PI / 180;

export function unpack<T>(encoded: string): T {
  const bytes = Uint8Array.from(atob(encoded), (ch) => ch.charCodeAt(0));
  // The build generates these bundled tables from the typed GeoNames and boundary rows.
  return JSON.parse(strFromU8(gunzipSync(bytes))) as T;
}
function choice(code: string, [id, city, , , admin]: City): CityChoice {
  return {
    id,
    countryCode: code,
    city,
    country: countries[code]!,
    region: regions[code + "." + admin],
  };
}
function countryRows(code: string): City[] {
  return Object.prototype.hasOwnProperty.call(cityGroups, code)
    ? unpack<City[]>(cityGroups[code]!)
    : [];
}

export function citiesInCountry(code: string) {
  return countryRows(code).map((row) => choice(code, row));
}

export function cityById(countryCode: string, cityId: number) {
  const row = countryRows(countryCode).find(([id]) => id === cityId);
  return row && choice(countryCode, row);
}

// A settings list can contain many networks in the same country.
export function createCityIdLookup() {
  const countries = new Map<string, Map<number, CityChoice>>();
  return (code: string, id: number) => {
    let cities = countries.get(code);
    if (!cities) {
      cities = new Map(citiesInCountry(code).map((city) => [city.id, city]));
      countries.set(code, cities);
    }
    return cities.get(id);
  };
}

export function fold(text: string) {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
}

// Keep the index for the lifetime of one picker, separate from ordinary single-country lookups.
export function createCitySearch() {
  type SearchRow = { item: CityChoice; name: string; label: string };
  let rows: SearchRow[] | undefined;
  return (query: string): CityChoice[] => {
    const words = fold(query.trim())
      .split(/[\s,]+/)
      .filter(Boolean);
    if (!words.length) return [];
    rows ??= Object.entries(cityGroups).flatMap(([code, encoded]) =>
      unpack<City[]>(encoded).map((row) => {
        const item = choice(code, row);
        const name = fold(item.city);
        return {
          item,
          name,
          label:
            name +
            " " +
            fold([item.region, item.country, code].filter(Boolean).join(" ")),
        };
      }),
    );
    const nameQuery = words.join(" ");
    const rank = (name: string) =>
      name === nameQuery
        ? 0
        : nameQuery.startsWith(name + " ")
          ? 1
          : name.startsWith(words[0]!)
            ? 2
            : 3;
    type Match = { item: CityChoice; name: string; rank: number };
    const best: Match[] = [];
    const compare = (a: Match, b: Match) =>
      a.rank - b.rank ||
      a.name.localeCompare(b.name) ||
      a.item.country.localeCompare(b.item.country) ||
      a.item.id - b.item.id;
    function matches(row: SearchRow) {
      if (words.length === 1) return row.name.includes(words[0]!);
      for (const word of words) if (!row.label.includes(word)) return false;
      for (const word of words) if (row.name.includes(word)) return true;
      return false;
    }
    for (const row of rows) {
      if (!matches(row)) continue;
      const match = { item: row.item, name: row.name, rank: rank(row.name) };
      if (best.length === 50 && compare(match, best[49]!) >= 0) continue;
      let lo = 0,
        hi = best.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (compare(match, best[mid]!) < 0) hi = mid;
        else lo = mid + 1;
      }
      best.splice(lo, 0, match);
      if (best.length > 50) best.pop();
    }
    return best.map((row) => row.item);
  };
}

function distanceKm(a: number, b: number, lat: number, lon: number) {
  const h =
    Math.sin(((lat - a) * radians) / 2) ** 2 +
    Math.cos(a * radians) *
      Math.cos(lat * radians) *
      Math.sin(((lon - b) * radians) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)));
}
export function nearestCity(
  code: string,
  latitude: number,
  longitude: number,
  reported?: string,
) {
  const encoded = cityGroups[code];
  if (!encoded) return;
  const label = reported?.normalize("NFC").toLowerCase();
  let best: City | undefined,
    bestDistance = Infinity,
    bestMatches = false;
  for (const row of unpack<City[]>(encoded)) {
    const km = distanceKm(latitude, longitude, row[2] / 1e5, row[3] / 1e5);
    if (km > 25) continue;
    const matches = row[1].normalize("NFC").toLowerCase() === label;
    if (
      (matches && !bestMatches) ||
      (matches === bestMatches && km < bestDistance)
    ) {
      best = row;
      bestDistance = km;
      bestMatches = matches;
    }
  }
  return best && choice(code, best);
}
export function estimatedCity({ countryCode, cityCenter }: LocationEstimate) {
  if (cityCenter && cityCenter.accuracyKm <= 50)
    return nearestCity(
      countryCode,
      cityCenter.latitude,
      cityCenter.longitude,
      cityCenter.reportedCity,
    );
}
export function countryOptions() {
  return Object.entries(countries).sort((a, b) => a[1].localeCompare(b[1]));
}
export function countryName(code: string) {
  return Object.prototype.hasOwnProperty.call(countries, code)
    ? countries[code]
    : undefined;
}
export function resolveNames(
  estimate: LocationEstimate,
  needCity: boolean,
): ResolvedPlace {
  const country = countryName(estimate.countryCode);
  if (!country) return {};
  const selected = needCity && estimatedCity(estimate);
  return selected || { country };
}
