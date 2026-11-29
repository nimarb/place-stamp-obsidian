import {
  normalizePath,
  type App,
  type Editor,
  type TFile,
  type TFolder,
} from "obsidian";

// Daily Notes exposes no public creation hook. Keep its two internal methods here.
type DailyDate = { isSame(value: number, unit: "day"): boolean };
interface DailyNotes {
  app: App;
  getDailyNote: (
    this: DailyNotes,
    date?: DailyDate,
  ) => Promise<TFile | null | undefined>;
}
// Inherit the host object, shadowing only the members used for this invocation.
function withMembers<T extends object>(base: T, overrides: Partial<T>): T {
  const derived = Object.create(base) as T;
  for (const [key, value] of Object.entries(overrides))
    Object.defineProperty(derived, key, { value });
  return derived;
}
interface DailyHost extends App {
  internalPlugins?: {
    getPluginById?(id: string): { instance: DailyNotes } | null;
  };
  fileManager: App["fileManager"] & {
    createNewMarkdownFile(
      folder: TFolder,
      name: string,
      text?: string,
    ): Promise<TFile>;
  };
}

export function hookDailyNotes(
  app: App,
  fill: (editor: Editor, file: TFile, stillCurrent: () => boolean) => void,
): (() => void) | undefined {
  const host = app as DailyHost;
  const daily = host.internalPlugins?.getPluginById?.("daily-notes")?.instance;
  const manager = host.fileManager;
  if (
    typeof daily?.getDailyNote !== "function" ||
    typeof manager?.createNewMarkdownFile !== "function"
  )
    return;

  const original = daily.getDailyNote;
  const descriptor = Object.getOwnPropertyDescriptor(daily, "getDailyNote");
  let enabled = true;
  let pending: TFile | undefined;
  let filling: TFile | undefined;
  let timeout: number | undefined;
  function clearPending() {
    window.clearTimeout(timeout);
    pending = undefined;
  }
  function opened(file: TFile | null) {
    if (filling && filling !== file) filling = undefined;
    if (!file || !pending) return;
    if (pending !== file) {
      clearPending();
      return;
    }
    const current = app.workspace.activeEditor;
    if (current?.file !== file || !current.editor) return;
    clearPending();
    filling = file;
    fill(current.editor, file, () => enabled && filling === file);
  }

  function getDailyNote(
    this: DailyNotes,
    ...args: Parameters<DailyNotes["getDailyNote"]>
  ) {
    const [date] = args;
    if (!enabled || (date != null && !date.isSame?.(Date.now(), "day")))
      return original.apply(this, args);
    clearPending();
    // Only this invocation sees the wrapped file manager. Sync and concurrent vault
    // writes keep using the original manager, even while Daily Notes reads its template.
    const scopedManager = withMembers(manager, {
      createNewMarkdownFile: async (
        ...args: Parameters<typeof manager.createNewMarkdownFile>
      ) => {
        const file = await manager.createNewMarkdownFile(...args);
        const [folder, title, template] = args;
        if (
          enabled &&
          typeof template === "string" &&
          template.includes("{{place-stamp:") &&
          file.path ===
            normalizePath((folder?.path ?? "/") + "/" + title + ".md")
        ) {
          clearPending();
          pending = file;
          // A background caller (e.g. daily:read) can create a journal without opening it.
          // Discard that handoff instead of stamping it on a later visit.
          timeout = window.setTimeout(clearPending, 30_000);
          if (app.workspace.activeEditor?.file === file) opened(file);
        }
        return file;
      },
    });
    const scopedApp = withMembers(app, { fileManager: scopedManager });
    const scopedDaily = withMembers(this, { app: scopedApp });
    return original.apply(scopedDaily, args);
  }

  if (!Reflect.set(daily, "getDailyNote", getDailyNote)) return;
  const event = app.workspace.on("file-open", opened);
  return () => {
    enabled = false;
    clearPending();
    filling = undefined;
    app.workspace.offref(event);
    if (daily.getDailyNote !== getDailyNote) return;
    if (descriptor) Object.defineProperty(daily, "getDailyNote", descriptor);
    else Reflect.deleteProperty(daily, "getDailyNote");
  };
}
