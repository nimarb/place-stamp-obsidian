import { cityById, countryName, type CityChoice } from "./geonames";

export type ChosenPlace = Omit<CityChoice, "id"> & { id?: number };
export type PlaceRef = { countryCode: string } & (
  | { cityId: number; customCity?: never }
  | { customCity: string; cityId?: never }
);

export function validPlaceNoteName(name: string): boolean {
  return (
    !!name.trim() &&
    !/[\p{Cc}\u2028\u2029/\\[\]|#^<>:"?*]/u.test(name) &&
    !/^\.+$/.test(name.trim())
  );
}

export function customCity(name: unknown, code: unknown): ChosenPlace {
  if (typeof name !== "string" || !name.trim())
    throw new Error("Enter a city name.");
  if (!validPlaceNoteName(name))
    throw new Error(
      "Enter a city name that can be used as an Obsidian note name. Remove line breaks, path separators and link or filename punctuation.",
    );
  const countryCode = typeof code === "string" ? code.trim().toUpperCase() : "";
  const country = countryName(countryCode);
  if (!country)
    throw new Error("Choose a known two-letter country code, like DE.");
  return { city: name.trim(), countryCode, country };
}

export function placeRef(place: ChosenPlace): PlaceRef {
  const { countryCode, id, city } = place;
  return id === undefined
    ? { countryCode, customCity: city }
    : { countryCode, cityId: id };
}

export function readPlaceRef(value: unknown): PlaceRef | undefined {
  if (!value || typeof value !== "object") return;
  const {
    countryCode,
    cityId,
    customCity: name,
  } = value as Record<string, unknown>;
  if (typeof countryCode !== "string" || !countryName(countryCode)) return;
  if (name !== undefined) {
    if (cityId !== undefined) return;
    try {
      return placeRef(customCity(name, countryCode));
    } catch {
      return;
    }
  }
  if (typeof cityId === "number" && Number.isSafeInteger(cityId) && cityId > 0)
    return { countryCode, cityId };
}

export function resolveRef(
  ref: PlaceRef,
  lookup = cityById,
): ChosenPlace | undefined {
  return ref.cityId === undefined
    ? customCity(ref.customCity, ref.countryCode)
    : lookup(ref.countryCode, ref.cityId);
}
