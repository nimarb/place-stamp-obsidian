import type { ChosenPlace } from "./chosen-place";
import { coordinateNames } from "./boundaries";
import type { LocationEstimate } from "./geojs";
import { resolveNames, type ResolvedPlace } from "./geonames";
import { readOverride } from "./override";
import type { PlaceMapping } from "./place-mappings";
import type { Signal, SignalKind } from "./signals";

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
  | { source: "Place mapping"; place: ChosenPlace; signal: Signal }
  | {
      source: "No override";
      manual: Manual;
      checkedMappings: boolean;
    };

interface Sources {
  manual(): Manual;
  mappings(): PlaceMapping[];
  mappingError?(): string | undefined;
  detect(kinds: SignalKind[]): Promise<Signal[]>;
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
  // Consume the result in the same turn as the final context and consent checks.
  accept(result: Resolution, context: T): void;
}

export async function resolvePlace<T extends NoteContext>(
  sources: Sources,
  request: Request<T>,
) {
  const checked = new Set<SignalKind>();
  const signals: Signal[] = [];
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
    const mappingError = sources.mappingError?.();
    if (mappingError) throw new Error(mappingError);
    const mappings = sources.mappings();
    const missing = [...new Set(mappings.map((row) => row.kind))].filter(
      (kind) => !checked.has(kind),
    );
    if (missing.length) {
      for (const kind of missing) checked.add(kind);
      signals.push(...(await sources.detect(missing)));
      continue;
    }
    const match = mappings.find((row) =>
      signals.some(
        (signal) => signal.kind === row.kind && signal.id === row.id,
      ),
    );
    if (match)
      return request.accept(
        {
          source: "Place mapping",
          signal: { kind: match.kind, id: match.id },
          place: match.place,
        },
        context,
      );
    const offline = request.mode === "override" || !sources.ipAllowed();
    if (offline) {
      if (request.mode === "suggest" || ip) return;
      return request.accept(
        { source: "No override", manual, checkedMappings: checked.size > 0 },
        context,
      );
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
