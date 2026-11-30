import { expect } from "bun:test";
import type { CityChoice } from "../src/geonames";
import type { TFile } from "obsidian";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import type {
  Command,
  Editor,
  EditorTransaction,
  MarkdownFileInfo,
} from "obsidian";

let bundle: string | undefined;
function loadBundle() {
  if (bundle) return bundle;
  const root = new URL("../", import.meta.url);
  const build = Bun.spawnSync([process.execPath, "run", "build"], {
    cwd: fileURLToPath(root),
  });
  if (build.exitCode !== 0) throw new Error(build.stderr.toString());
  bundle = readFileSync(new URL("main.js", root), "utf8");
  return bundle;
}

export const template =
  '---\ncity: "[[{{place-stamp:city}}]]"\ncountry: "[[{{place-stamp:country}}]]"\n---\n';
type TestSettings = {
  autoFillDailyNotes?: boolean;
  linkFormat?: string;
  mappingText?: string;
};
type NativeFixture = {
  os: "mac" | "windows" | "linux" | "mobile";
  output?: string;
  outputFor?: (file: string) => string | undefined;
  wait?: Promise<string>;
};
export async function setup(
  initial = template,
  path = "pages/test.md",
  data: TestSettings | null = null,
  consent = true,
  local = new Map<string, unknown>(),
  native?: NativeFixture,
) {
  let text = initial,
    requests = 0,
    transactions = 0;
  const nativeCommands: string[][] = [];
  let nativeLoads = 0;
  let finish!: (value: unknown) => void;
  const pending = new Promise((resolve) => {
    finish = resolve;
  });
  const notices: string[] = [];
  const editor = {
    getValue: () => text,
    getCursor: () => ({ line: 0, ch: text.length }),
    posToOffset: (pos: { ch: number }) => pos.ch,
    offsetToPos: (offset: number) => ({ line: 0, ch: offset }),
    transaction(tx: EditorTransaction, origin?: string) {
      // Live Preview may reject frontmatter edits made with ordinary input events.
      if (origin !== "set") return;
      transactions++;
      for (const e of [...(tx.changes ?? [])].reverse())
        text = text.slice(0, e.from.ch) + e.text + text.slice(e.to!.ch);
    },
  };
  const file = {
    path,
    basename: "test",
    extension: "md",
    stat: { size: new TextEncoder().encode(initial).length },
  };
  class MockFile {}
  const templateFile = Object.assign(new MockFile(), {
    extension: "md",
    path: "templates/Place Stamp.md",
    basename: "Place Stamp",
  });
  let templateText = template;
  const ctx = { file, editor };
  let rendered = initial;
  let saves = 0;
  const view = {
    ...ctx,
    setViewData(value: string, clear: boolean) {
      expect(clear).toBe(false);
      rendered = value;
    },
    requestSave() {
      saves++;
    },
  };
  const openListeners = new Set<(opened: typeof file | null) => void>();
  let dailyExists = false;
  const fileManager = {
    async createNewMarkdownFile(
      _folder: unknown,
      _title: string,
      content: string,
    ) {
      dailyExists = true;
      text = content;
      return file;
    },
  };
  const daily = {
    app: { fileManager },
    async getDailyNote(_date?: { isSame(): boolean }) {
      if (dailyExists) return file;
      const slash = path.lastIndexOf("/");
      return this.app.fileManager.createNewMarkdownFile(
        { path: slash < 0 ? "/" : path.slice(0, slash) },
        path.slice(slash + 1, -3),
        initial,
      );
    },
  };
  const app = {
    internalPlugins: { getPluginById: () => ({ instance: daily }) },
    fileManager,
    workspace: {
      activeEditor: ctx,
      getActiveViewOfType: () => view,
      onLayoutReady: (callback: () => void) => callback(),
      on: (
        _name: "file-open",
        callback: (file: typeof ctx.file | null) => void,
      ) => {
        openListeners.add(callback);
        return callback;
      },
      offref: (callback: (file: typeof ctx.file | null) => void) =>
        openListeners.delete(callback),
    },
    vault: {
      on: () => ({}),
      getFileByPath: (key: string) => (key === path ? file : null),
      getAbstractFileByPath: () => file,
      getFolderByPath: (path: string) =>
        path === "templates" ? { children: [templateFile] } : null,
      read: async (target: typeof file) =>
        target === file ? initial : templateText,
    },
    loadLocalStorage: (key: string) =>
      local.get(key) ?? (key === "place-stamp:allow-geojs" ? consent : null),
    saveLocalStorage: (key: string, value: unknown) =>
      value === null ? local.delete(key) : local.set(key, value),
  };
  const commands = new Map<string, Command>();
  type Item = CityChoice | TFile | string;
  let picker: {
    getSuggestions: (query: string) => Item[];
    onChooseSuggestion: (item: Item) => void;
    onClose: () => void;
  };
  class SuggestModal {
    inputEl = { value: "", dispatchEvent() {} };
    setPlaceholder() {}
    open() {
      picker = this as unknown as typeof picker;
    }
    onClose() {}
    close() {
      this.onClose();
    }
  }
  class Plugin {
    app = app;
    async loadData() {
      return data;
    }
    async saveData(value: TestSettings) {
      data = value;
    }
    registerEvent() {}
    addSettingTab() {}
    addCommand(value: Command) {
      commands.set(value.id, value);
    }
  }
  class Notice {
    constructor(message: string) {
      notices.push(message);
    }
  }
  const hostModule = {
    exports: {} as {
      default: new () => {
        onload(): Promise<void>;
        onunload(): void;
        onExternalSettingsChange(): Promise<void>;
      };
    },
  };
  runInNewContext(loadBundle(), {
    module: hostModule,
    exports: hostModule.exports,
    require: (id: string) => {
      if (native?.os === "mobile" && id.startsWith("node:")) {
        nativeLoads++;
        throw new Error("Native module unavailable on mobile: " + id);
      }
      if (id === "node:process") return { env: { SystemRoot: "C:\\Windows" } };
      if (id === "node:child_process") {
        nativeLoads++;
        return {
          execFile: (
            file: string,
            args: string[],
            opts: { shell?: boolean },
            cb: (error: Error | null, output?: string) => void,
          ) => {
            expect(opts.shell).toBeUndefined();
            nativeCommands.push([file, ...args]);
            if (native?.wait) void native.wait.then((out) => cb(null, out));
            else {
              const output = native?.outputFor
                ? native.outputFor(file)
                : native?.output;
              if (output === undefined) cb(new Error("unavailable"));
              else cb(null, output);
            }
          },
        };
      }
      expect(id).toBe("obsidian");
      return {
        normalizePath: (path: string) =>
          path.split("/").filter(Boolean).join("/"),
        TFile: MockFile,
        Vault: {
          recurseChildren: (
            folder: { children: MockFile[] },
            visit: (child: MockFile) => void,
          ) => folder.children.forEach(visit),
        },
        Platform: {
          isDesktopApp: native?.os !== "mobile",
          isMacOS: native?.os === "mac" || native?.os === "mobile",
          isWin: native?.os === "windows",
          isLinux: native?.os === "linux",
        },
        Plugin,
        Notice,
        Modal: class {},
        SuggestModal,
        moment: {
          utc: () => ({ local: () => ({ format: () => "2026-11-28" }) }),
        },
        PluginSettingTab: class {
          refreshDomState() {}
        },
        requestUrl: () => {
          requests++;
          return pending;
        },
      };
    },
    Event,
    queueMicrotask,
    atob,
    window: { setTimeout, clearTimeout },
    TextDecoder,
    TextEncoder,
  });
  const plugin = new hostModule.exports.default();
  await plugin.onload();
  function openDailyFile() {
    app.workspace.activeEditor = ctx;
    for (const callback of openListeners) callback(file);
  }
  return {
    async dailyNote(options: { existing?: boolean; today?: boolean } = {}) {
      if (options.existing) dailyExists = true;
      Object.assign(app.workspace, { activeEditor: null });
      await daily.getDailyNote(
        options.today === undefined
          ? undefined
          : { isSame: () => options.today! },
      );
      openDailyFile();
    },
    openDailyFile,
    setAutoFill: (value: boolean) => {
      data = { ...data, autoFillDailyNotes: value };
      return plugin.onExternalSettingsChange();
    },
    unload: () => plugin.onunload(),
    run: (id = "fill-place-placeholders") =>
      commands.get(id)!.editorCallback!(
        editor as unknown as Editor,
        ctx as unknown as MarkdownFileInfo,
      ),
    global: (id: string) => commands.get(id)!.callback!(),
    suggestions: (query: string) => picker.getSuggestions(query),
    choose(query: string) {
      const item = picker.getSuggestions(query)[0];
      if (!item) throw new Error("No suggestions for " + query);
      picker.onClose();
      picker.onChooseSuggestion(item);
    },
    cancel: () => picker.onClose(),
    setTemplate: (value: string) => {
      templateText = value;
    },
    notices,
    nativeCommands,
    get nativeLoads() {
      return nativeLoads;
    },
    app,
    finish: () =>
      finish({
        status: 200,
        json: {
          country_code: "DE",
          city: "Berlin",
          latitude: "52.52",
          longitude: "13.405",
          accuracy: 20,
        },
      }),
    edit: (value: string) => {
      text = value;
    },
    get text() {
      return text;
    },
    get rendered() {
      return rendered;
    },
    get saves() {
      return saves;
    },
    get requests() {
      return requests;
    },
    get transactions() {
      return transactions;
    },
  };
}
