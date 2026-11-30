import { parseMappings, type PlaceMapping } from "./place-mappings";
import { defaultLinkFormat, linkFormatError } from "./tokens";

type Data = Record<string, unknown>;

export class VaultSettings {
  autoFillDailyNotes = true;
  linkFormat = defaultLinkFormat;
  mappingText = "";
  mappings: PlaceMapping[] = [];
  mappingError?: string;
  private queue = Promise.resolve();
  private queuedReload?: Promise<void>;

  constructor(
    private load: () => Promise<Data | null>,
    private save: (data: Data) => Promise<void>,
  ) {}

  reload() {
    return this.sync();
  }
  setAutoFillDailyNotes(enabled: boolean) {
    return this.sync((data) => {
      data.autoFillDailyNotes = enabled;
    });
  }
  setLinkFormat(format: string) {
    const error = linkFormatError(format);
    if (error) return Promise.reject(new Error(error));
    return this.sync((data) => {
      data.linkFormat = format;
    });
  }
  async saveMappings(expected: string, text: string) {
    parseMappings(text);
    await this.sync((data) => {
      if (
        (typeof data.mappingText === "string" ? data.mappingText : "") !==
        expected
      )
        throw new Error(
          "The saved mappings changed. Copy your draft and reopen the settings before retrying.",
        );
      data.mappingText = text;
    });
  }
  private publish(data: Data) {
    this.autoFillDailyNotes = data.autoFillDailyNotes !== false;
    this.linkFormat =
      typeof data.linkFormat === "string" && !linkFormatError(data.linkFormat)
        ? data.linkFormat
        : defaultLinkFormat;
    const text = typeof data.mappingText === "string" ? data.mappingText : "";
    if (
      data.mappingText !== undefined &&
      typeof data.mappingText !== "string"
    ) {
      this.mappingText = "";
      this.mappings = [];
      this.mappingError =
        "Place mappings must be text. Save a new list to replace them.";
    } else if (text !== this.mappingText || this.mappingError) {
      this.mappingText = text;
      try {
        this.mappings = parseMappings(text);
        this.mappingError = undefined;
      } catch (error) {
        this.mappings = [];
        this.mappingError = (error as Error).message;
      }
    }
  }
  private sync(change?: (data: Data) => void) {
    if (!change && this.queuedReload) return this.queuedReload;
    this.queuedReload = undefined;
    const task: Promise<void> = this.queue.then(async () => {
      if (this.queuedReload === task) this.queuedReload = undefined;
      const current = { ...(await this.load()) };
      if (change) {
        this.publish(current);
        change(current);
        await this.save(current);
      }
      this.publish(current);
    });
    if (!change) this.queuedReload = task;
    this.queue = task.catch(() => {});
    return task;
  }
}
