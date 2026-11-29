import type { ChosenPlace } from "./chosen-place";
import { coordinateNames } from "./boundaries";
import type { LocationEstimate } from "./geojs";
import { resolveNames, type ResolvedPlace } from "./geonames";
import { readOverride } from "./override";
import { mappedCity, type WifiMapping } from "./wifi";

type Manual = ReturnType<typeof readOverride>;
export type Resolution =
  | {
      source: "Note coordinates" | "Approximate IP guess";
      place: ResolvedPlace;
    }
  | {
      source: "Device override";
      place: ChosenPlace;
      manual: Extract<Manual, { status: "active" }>;
    }
  | { source: "Wi-Fi mapping"; place: ChosenPlace; ssid: string }
  | {
      source: "No override";
      manual: Manual;
      checkedWifi: boolean;
      ssid?: string;
    };

interface Sources {
  manual(): Manual;
  mappings(): WifiMapping[];
  mappingError?(): string | undefined;
  refreshMappings?(): Promise<void> | undefined;
  connectedSsid(): Promise<string | undefined>;
  ipAllowed(): boolean;
  locate(): Promise<LocationEstimate>;
}

interface NoteContext {
  point?: [number, number];
  needCity: boolean;
}
interface Request<T extends NoteContext> {
  mode: "fill" | "suggest" | "override";
  context(): T | undefined;
  askPermission?(): Promise<boolean>;
  // Consume the result in the same turn as the final context and consent checks.
  accept(result: Resolution, context: T): void;
}

export async function resolvePlace<T extends NoteContext>(
  sources: Sources,
  request: Request<T>,
) {
  let checkedWifi = false,
    ssid: string | undefined;
  let refreshedMappings = false;
  let permission: boolean | undefined;
  let ip: PromiseSettledResult<LocationEstimate> | undefined;
  for (;;) {
    const context = request.context();
    if (!context) return;
    if (context.point) {
      return request.accept(
        {
          source: "Note coordinates",
          place: coordinateNames(...context.point, context.needCity),
        },
        context,
      );
    }
    const manual = sources.manual();
    if (manual.status === "active")
      return request.accept(
        { source: "Device override", manual, place: manual.place },
        context,
      );
    if (!refreshedMappings) {
      refreshedMappings = true;
      const pending = sources.refreshMappings?.();
      if (pending) {
        await pending;
        continue;
      }
    }
    const mappings = sources.mappings();
    const mappingError = sources.mappingError?.();
    if ((mappings.length || mappingError) && !checkedWifi) {
      checkedWifi = true;
      ssid = await sources.connectedSsid();
      continue;
    }
    if (mappingError && (ssid || request.mode === "override"))
      throw new Error(mappingError);
    const place = mappedCity(mappings, ssid);
    if (place && ssid)
      return request.accept({ source: "Wi-Fi mapping", ssid, place }, context);
    if (request.mode === "override")
      return request.accept(
        { source: "No override", manual, ssid, checkedWifi },
        context,
      );
    if (permission === false) return;
    if (!sources.ipAllowed()) {
      if (
        request.mode !== "fill" ||
        !request.askPermission ||
        permission !== undefined ||
        ip
      )
        return;
      permission = await request.askPermission();
      continue;
    }
    if (!ip) {
      try {
        ip = { status: "fulfilled", value: await sources.locate() };
      } catch (reason) {
        ip = { status: "rejected", reason };
      }
      continue;
    }
    if (ip.status === "rejected") throw ip.reason;
    return request.accept(
      {
        source: "Approximate IP guess",
        place: resolveNames(ip.value, context.needCity),
      },
      context,
    );
  }
}
