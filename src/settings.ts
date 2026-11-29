import { createCityIdLookup } from "./geonames";
import { placeRef, resolveRef, type ChosenPlace } from "./chosen-place";
import type { MappingNotes } from "./mapping-note";
import { defaultLinkFormat, linkFormatError } from "./tokens";
import {
  checkMappingCount,
  maxWifiMappings,
  readMappings,
  validSsid,
  type WifiMapping,
} from "./wifi";

type Data = Record<string, unknown>;
const notePath = (data: Data) =>
  typeof data.wifiNote === "string" && data.wifiNote
    ? data.wifiNote
    : undefined;
const mappingFields = ["wifiNote", "wifiMappings"];
const changedSource =
  "The mapping source changed. Reopen the editor to use the current list.";

export class VaultSettings {
  autoFillDailyNotes = true;
  linkFormat = defaultLinkFormat;
  wifiMappings: WifiMapping[] = [];
  wifiNote?: string;
  mappingError?: string;
  wifiText?: string;
  // A synced oversized settings list stays on disk until the user removes entries.
  overflowSsids: string[] = [];
  private queue = Promise.resolve();
  private queuedReload?: Promise<void>;

  constructor(
    private load: () => Promise<Data | null>,
    private save: (data: Data) => Promise<void>,
    private notes?: MappingNotes,
  ) {}

  reload() {
    return this.sync();
  }
  setAutoFillDailyNotes(enabled: boolean) {
    return this.sync(
      (data) => {
        data.autoFillDailyNotes = enabled;
        return true;
      },
      ["autoFillDailyNotes"],
    );
  }
  setLinkFormat(format: string) {
    const error = linkFormatError(format);
    if (error) return Promise.reject(new Error(error));
    return this.sync(
      (data) => {
        data.linkFormat = format;
        return true;
      },
      ["linkFormat"],
    );
  }

  setMapping(ssid: string, city?: ChosenPlace, source = this.wifiNote ?? null) {
    if (!validSsid(ssid))
      return Promise.reject(
        new Error("Enter a Wi-Fi name of 1–32 UTF-8 bytes."),
      );
    if (!city && !source && this.mappingError && this.overflowSsids.length) {
      return this.sync((data) => {
        if (notePath(data)) throw new Error(changedSource);
        const raw = data.wifiMappings;
        if (!Array.isArray(raw) || raw.length <= maxWifiMappings)
          throw new Error(
            "The mapping list changed. Review the current list and retry.",
          );
        const index = raw.findIndex((row) => row?.ssid === ssid);
        if (index < 0) throw new Error("The mapping was already removed.");
        data.wifiMappings = [...raw.slice(0, index), ...raw.slice(index + 1)];
        return true;
      });
    }
    return this.editMappings(source ?? undefined, (rows) => {
      const next = rows.filter((row) => row.ssid !== ssid);
      if (city) next.push({ ssid, ...placeRef(city) });
      return next;
    });
  }
  replaceMappings(
    expected: WifiMapping[],
    mappings: WifiMapping[],
    source = this.wifiNote ?? null,
    draft?: { before: string; after: string },
  ) {
    return this.editMappings(
      source ?? undefined,
      (saved) => {
        if (JSON.stringify(saved) !== JSON.stringify(expected))
          throw new Error(
            "The saved mappings changed. Copy your edits, then reopen the text editor to see the latest list.",
          );
        return mappings;
      },
      draft,
    );
  }
  private editMappings(
    source: string | undefined,
    change: (rows: WifiMapping[]) => WifiMapping[],
    draft?: { before: string; after: string },
  ) {
    return this.sync(async (data) => {
      if (source !== notePath(data)) throw new Error(changedSource);
      if (source) {
        await this.notes!.update(source, change, false, draft);
        return false;
      }
      const next = change(this.checkedRows(data));
      checkMappingCount(next.length);
      data.wifiMappings = next;
      return true;
    });
  }

  linkNote(path: string) {
    let undo: (() => Promise<void>) | undefined;
    return this.sync(
      async (data) => {
        if (notePath(data))
          throw new Error("Unlink the current mapping note first.");
        const saved = this.validateSettingsRows(data);
        undo = await this.notes!.update(
          path,
          (rows) => {
            const merged = [...rows];
            for (const row of saved) {
              const other = rows.find((entry) => entry.ssid === row.ssid);
              if (!other) merged.push(row);
              else if (
                row.cityId !== other.cityId ||
                row.countryCode !== other.countryCode ||
                row.customCity !== other.customCity
              )
                throw new Error(
                  "The note already maps “" +
                    row.ssid +
                    "” to a different city. Resolve the difference before linking.",
                );
            }
            return merged;
          },
          true,
        );
        data.wifiNote = path;
        delete data.wifiMappings;
        return true;
      },
      mappingFields,
      async (latest) => {
        if (notePath(latest) !== path) await undo?.();
      },
    );
  }
  unlinkNote(source: string, detachInvalid = false) {
    return this.sync(async (data) => {
      if (notePath(data) !== source) throw new Error(changedSource);
      try {
        data.wifiMappings = await this.notes!.read(source);
      } catch (error) {
        if (!detachInvalid) throw error;
        data.wifiMappings = [];
      }
      delete data.wifiNote;
      return true;
    });
  }
  renameNote(oldPath: string, newPath: string) {
    return this.sync((data) => {
      const path = notePath(data);
      if (!path || (path !== oldPath && !path.startsWith(oldPath + "/")))
        return false;
      data.wifiNote = newPath + path.slice(oldPath.length);
      return true;
    });
  }
  private checkedRows(data: Data) {
    const raw = data.wifiMappings === undefined ? [] : data.wifiMappings;
    if (!Array.isArray(raw)) throw new Error("Wi-Fi mappings must be a list.");
    const rows = readMappings(raw);
    if (rows.length !== raw.length)
      throw new Error(
        "The saved Wi-Fi settings contain an invalid or duplicate entry.",
      );
    return rows;
  }
  private validateSettingsRows(data: Data) {
    const rows = this.checkedRows(data);
    const lookup = createCityIdLookup();
    for (const row of rows)
      if (!resolveRef(row, lookup))
        throw new Error("Choose an available city for “" + row.ssid + "”.");
    return rows;
  }
  async validateMappings() {
    await this.sync((data) => {
      if (!notePath(data)) this.validateSettingsRows(data);
      return false;
    });
    if (this.mappingError) throw new Error(this.mappingError);
    return this.wifiMappings.length;
  }

  private async publish(data: Data) {
    this.autoFillDailyNotes = data.autoFillDailyNotes !== false;
    const format = data.linkFormat;
    this.linkFormat =
      typeof format === "string" && !linkFormatError(format)
        ? format
        : defaultLinkFormat;
    const path = notePath(data);
    let rows: WifiMapping[] = [];
    let error: string | undefined;
    let raw: string | undefined;
    this.overflowSsids = [];
    try {
      if (path) ({ rows, raw } = await this.notes!.snapshot(path));
      else rows = readMappings(data.wifiMappings);
    } catch (cause) {
      error = (path ? path + " — " : "") + (cause as Error).message;
      const stored = data.wifiMappings;
      if (!path && Array.isArray(stored) && stored.length > maxWifiMappings)
        this.overflowSsids = stored
          .slice(0, maxWifiMappings)
          .map((row) => row?.ssid)
          .filter(validSsid);
    }
    this.wifiNote = path;
    this.wifiMappings = rows;
    this.mappingError = error;
    this.wifiText = raw;
  }
  private sync(
    change?: (data: Data) => boolean | Promise<boolean>,
    keys = mappingFields,
    onFailure?: (latest: Data) => Promise<void>,
  ) {
    if (!change && this.queuedReload) return this.queuedReload;
    // A write separates reads. Events arriving during a read share one trailing reload.
    this.queuedReload = undefined;
    const task: Promise<void> = this.queue.then(async () => {
      if (this.queuedReload === task) this.queuedReload = undefined;
      let current = { ...(await this.load()) };
      if (change) {
        const draft = { ...current };
        const base = keys.map((key) => JSON.stringify(current[key]));
        try {
          const save = await change(draft);
          // Note I/O may yield long enough for Sync to replace data.json.
          // Commit only our fields against the latest settings, checking the whole mapping source together.
          const latest = { ...(await this.load()) };
          if (save) {
            for (const [index, key] of keys.entries()) {
              if (JSON.stringify(latest[key]) !== base[index])
                throw new Error(
                  "The saved settings changed during this operation. Review the current values and retry.",
                );
            }
            for (const key of keys) {
              if (key in draft) latest[key] = draft[key];
              else delete latest[key];
            }
            await this.save(latest);
          }
          current = latest;
        } catch (error) {
          const latest = { ...(await this.load()) };
          try {
            await onFailure?.(latest);
          } finally {
            await this.publish(latest);
          }
          throw error;
        }
      }
      await this.publish(current);
    });
    if (!change) this.queuedReload = task;
    this.queue = task.catch(() => {});
    return task;
  }
}
