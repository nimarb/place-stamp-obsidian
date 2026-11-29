import { readPlaceRef, resolveRef, type ChosenPlace } from "./chosen-place";

type OverrideStatus =
  | { status: "none" | "expired" | "unavailable" }
  | { status: "active"; place: ChosenPlace; expiresAt: number | null };

export function readOverride(raw: unknown, now = Date.now()): OverrideStatus {
  if (raw == null) return { status: "none" };
  if (typeof raw !== "object") return { status: "unavailable" };
  const { expiresAt } = raw as Record<string, unknown>;
  const ref = readPlaceRef(raw);
  if (
    !ref ||
    (expiresAt != null &&
      (typeof expiresAt !== "number" ||
        !Number.isFinite(new Date(expiresAt).getTime())))
  )
    return { status: "unavailable" };
  if (expiresAt != null && expiresAt <= now) return { status: "expired" };
  const place = resolveRef(ref);
  return place
    ? { status: "active", place, expiresAt: expiresAt ?? null }
    : { status: "unavailable" };
}

export function describeOverride(override: OverrideStatus): string {
  switch (override.status) {
    case "none":
      return "No place override is set on this device for this vault.";
    case "expired":
      return "No active place override. The override on this device has expired.";
    case "unavailable":
      return "The saved place override on this device could not be read.";
    case "active": {
      const { place, expiresAt } = override;
      const name = [place.city, place.region, place.country]
        .filter(Boolean)
        .join(", ");
      const duration =
        expiresAt === null
          ? "Until cleared"
          : "Expires " + new Date(expiresAt).toLocaleString();
      return "Place override on this device\n" + name + "\n" + duration;
    }
  }
}
