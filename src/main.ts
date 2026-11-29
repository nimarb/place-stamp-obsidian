import {
  App,
  Editor,
  MarkdownView,
  moment,
  Modal,
  Platform,
  Notice,
  Plugin,
  requestUrl,
  Setting,
  TFile,
  Vault,
} from "obsidian";
import { geoJSProvider } from "./geojs";
import { createCitySearch, type PlaceNames } from "./geonames";
import { placeRef, type ChosenPlace } from "./chosen-place";
import { CustomCityModal } from "./custom-city-modal";
import { MappingNotes } from "./mapping-note";
import { coordinateNames } from "./boundaries";
import { frontmatter, noteCoordinates } from "./properties";
import { describeOverride, readOverride } from "./override";
import { expandTemplate, insertTemplate } from "./templates";
import { connectedSsid } from "./wifi";
import { Picker } from "./picker";
import { readFillNote, replacements, placeEdits, type Edit } from "./tokens";
import { VaultSettings } from "./settings";
import { PlaceStampSettings, disclosure } from "./settings-tab";
import { permissionKey, templateFolder, overrideKey } from "./device-settings";
import { resolvePlace } from "./resolver";
import { hookDailyNotes } from "./daily-notes";

// Hold only this command's most recent buffer. Reuse its parsed properties and token offsets until it changes.
function readEditor<T>(editor: Editor, parse: (text: string) => T) {
  let snapshot: { text: string; value: T } | undefined;
  return () => {
    const text = editor.getValue();
    if (!snapshot || text !== snapshot.text)
      snapshot = { text, value: parse(text) };
    return snapshot.value;
  };
}

class PermissionDialog extends Modal {
  allowed = false;
  constructor(
    app: App,
    private finish: (allowed: boolean) => void,
  ) {
    super(app);
  }
  onOpen() {
    this.setTitle("Use GeoJS on this device?");
    this.contentEl.createEl("p", { text: disclosure });
    new Setting(this.contentEl)
      .addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()))
      .addButton((b) =>
        b
          .setButtonText("Allow GeoJS")
          .setCta()
          .onClick(() => {
            this.allowed = true;
            this.close();
          }),
      );
  }
  onClose() {
    this.finish(this.allowed);
  }
}

export default class PlaceStampPlugin extends Plugin {
  private busy = false;
  private active = false;
  private dialog?: Modal;
  private provider = geoJSProvider(requestUrl);

  private readonly mappingNotes = new MappingNotes(this.app.vault);
  readonly settings = new VaultSettings(
    () => this.loadData(),
    (data) => this.saveData(data),
    this.mappingNotes,
  );
  private readonly sources = {
    manual: () => readOverride(this.app.loadLocalStorage(overrideKey)),
    refreshMappings: () =>
      this.settings.wifiNote && Platform.isDesktopApp
        ? this.settings.reload()
        : undefined,
    mappings: () => this.settings.wifiMappings,
    mappingError: () =>
      Platform.isDesktopApp ? this.settings.mappingError : undefined,
    connectedSsid: () => connectedSsid(Platform),
    ipAllowed: () => this.app.loadLocalStorage(permissionKey) === true,
    locate: () => this.provider.locate(),
  };

  private settingsTab?: PlaceStampSettings;
  private stopDailyHook?: () => void;
  private mappingRefresh?: number;

  refreshDailyHook() {
    if (!this.active) return;
    if (!this.settings.autoFillDailyNotes) {
      this.stopDailyHook?.();
      this.stopDailyHook = undefined;
    } else {
      this.stopDailyHook ??= hookDailyNotes(
        this.app,
        (editor, file, current) => {
          if (this.editorIsCurrent(editor, file))
            void this.fill(editor, file, undefined, current).catch((error) => {
              if (current()) this.reportCommandError(error);
            });
        },
      );
    }
  }
  get dailyHookAvailable() {
    return !!this.stopDailyHook;
  }
  async onExternalSettingsChange() {
    await this.settings.reload();
    this.refreshDailyHook();
    this.settingsTab?.refresh();
  }

  async chooseMappingCity(ssid: string) {
    await this.run(async () => {
      const source = this.settings.wifiNote ?? null;
      const city = await this.pickCity();
      if (city && this.active)
        await this.settings.setMapping(ssid, city, source);
    });
  }

  async chooseMappingNote() {
    await this.run(async () => {
      const files = this.app.vault.getMarkdownFiles();
      const picker = new Picker<TFile>(
        this.app,
        "Choose a Wi-Fi mapping note",
        (query) =>
          files
            .filter((f) => f.path.toLowerCase().includes(query.toLowerCase()))
            .sort((a, b) => a.path.localeCompare(b.path)),
        (f) => [f.basename, f.path],
      );
      this.dialog = picker;
      const file = await picker.pick();
      if (file && this.active) await this.settings.linkNote(file.path);
    });
  }
  async validateMappings() {
    try {
      const open = this.app.workspace.activeEditor;
      const count =
        open?.editor && open.file && open.file.path === this.settings.wifiNote
          ? this.mappingNotes.parseText(open.editor.getValue()).rows.length
          : await this.settings.validateMappings();
      new Notice(
        count +
          (count === 1 ? " valid Wi-Fi mapping." : " valid Wi-Fi mappings."),
      );
    } catch (error) {
      new Notice((error as Error).message, 9000);
    } finally {
      this.settingsTab?.refresh();
    }
  }

  async onload() {
    await this.onExternalSettingsChange();
    this.active = true;
    this.refreshDailyHook();
    this.app.workspace.onLayoutReady(() => this.refreshDailyHook());
    this.settingsTab = new PlaceStampSettings(this);
    this.addSettingTab(this.settingsTab);
    const vault = this.app.vault;
    const refreshNote = (file: { path: string }) => {
      const path = this.settings.wifiNote;
      if (path !== file.path && !path?.startsWith(file.path + "/")) return;
      window.clearTimeout(this.mappingRefresh);
      this.mappingRefresh = window.setTimeout(() => {
        this.mappingRefresh = undefined;
        void this.onExternalSettingsChange().catch(
          (error) => new Notice(String(error)),
        );
      }, 150);
    };
    this.registerEvent(vault.on("modify", refreshNote));
    this.registerEvent(vault.on("create", refreshNote));
    this.registerEvent(vault.on("delete", refreshNote));
    this.registerEvent(
      vault.on("rename", (file, oldPath) => {
        const path = this.settings.wifiNote;
        if (path === oldPath || path?.startsWith(oldPath + "/"))
          void this.settings
            .renameNote(oldPath, file.path)
            .then(() => this.settingsTab?.refresh())
            .catch((error) => new Notice(String(error)));
        else refreshNote(file);
      }),
    );
    this.addCommand({
      id: "validate-wifi-mappings",
      name: "Validate Wi-Fi mappings",
      callback: () => void this.validateMappings(),
    });
    this.addCommand({
      id: "show-current-override",
      name: "Show current override",
      callback: () =>
        void this.showOverride().catch((error) =>
          this.reportCommandError(error),
        ),
    });
    this.addCommand({
      id: "set-place-override",
      name: "Set place override",
      callback: () => void this.run(() => this.setOverride()),
    });
    this.addCommand({
      id: "clear-place-override",
      name: "Clear place override",
      callback: () =>
        void this.run(() => {
          this.app.saveLocalStorage(overrideKey, null);
          return this.showOverride();
        }),
    });
    const commands = [
      ["fill-place-placeholders", "Fill place placeholders", "fill"],
      ["choose-place", "Choose place…", "choosePlace"],
      ["insert-template-and-fill", "Insert template and fill", "insertAndFill"],
      ["use-note-coordinates", "Use this note’s coordinates", "useCoordinates"],
    ] as const;
    for (const [id, name, action] of commands) {
      this.addCommand({
        id,
        name,
        editorCallback: (editor, ctx) => {
          const file = ctx.file;
          if (!file) return;
          if (this.isTemplate(file)) {
            new Notice("Insert this template into a note first.");
            return;
          }
          void this.run(() => this[action](editor, file));
        },
      });
    }
  }

  onunload() {
    window.clearTimeout(this.mappingRefresh);
    this.active = false;
    this.stopDailyHook?.();
    this.stopDailyHook = undefined;
    this.settingsTab?.hide();
    this.dialog?.close();
  }

  private isTemplate(file: TFile) {
    return file.path.startsWith(templateFolder(this.app) + "/");
  }

  private editorIsCurrent(editor: Editor, file: TFile) {
    const current = this.app.workspace.activeEditor;
    return (
      this.active &&
      current?.editor === editor &&
      current.file === file &&
      this.app.vault.getAbstractFileByPath(file.path) === file &&
      !this.isTemplate(file)
    );
  }

  private async allowLookup() {
    if (this.app.loadLocalStorage(permissionKey) === true) return true;
    const allowed = await new Promise<boolean>((resolve) => {
      this.dialog = new PermissionDialog(this.app, resolve);
      this.dialog.open();
    });
    this.dialog = undefined;
    if (allowed && this.active) this.app.saveLocalStorage(permissionKey, true);
    return allowed;
  }

  private async run(action: () => void | Promise<void>) {
    if (this.busy) {
      new Notice("Another Place Stamp command is in progress.");
      return;
    }
    this.busy = true;
    try {
      await action();
    } catch (e) {
      this.reportCommandError(e);
    } finally {
      this.busy = false;
      this.dialog = undefined;
    }
  }

  private reportCommandError(e: unknown) {
    if (this.active)
      new Notice(
        e instanceof Error
          ? e.message
          : "Place Stamp could not complete the command.",
      );
  }

  private apply(editor: Editor, file: TFile, edits: Edit[]) {
    if (!edits.length || !this.editorIsCurrent(editor, file)) return false;
    const before = editor.getValue();
    if (edits.every((e) => before.slice(e.from, e.to) === e.text)) return false;
    // Live Preview protects YAML from ordinary input. Refresh its Properties widget and save.
    editor.transaction(
      {
        changes: edits.map((e) => ({
          from: editor.offsetToPos(e.from),
          to: editor.offsetToPos(e.to),
          text: e.text,
        })),
      },
      "set",
    );
    const after = editor.getValue();
    if (after === before)
      throw new Error(
        "Obsidian did not apply the edit. Switch to Source mode and retry.",
      );
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (view?.editor === editor && view.file === file) {
      view.setViewData(after, false);
      view.requestSave();
    }
    return true;
  }

  private showOverride() {
    return resolvePlace(this.sources, {
      mode: "override",
      context: () => (this.active ? { needCity: true } : undefined),
      accept: (result) => {
        let message: string;
        if (result.source === "Wi-Fi mapping") {
          const { place, ssid } = result;
          message =
            "Connected Wi-Fi mapping\n" +
            ssid +
            " → " +
            [place.city, place.region, place.country]
              .filter(Boolean)
              .join(", ");
        } else if (
          result.source === "Device override" ||
          result.source === "No override"
        ) {
          message = describeOverride(result.manual);
          if (result.source === "No override" && result.checkedWifi)
            message += result.ssid
              ? "\nNo mapping for connected Wi-Fi: " + result.ssid
              : "\nConnected Wi-Fi name unavailable on this device.";
        } else return;
        new Notice(message, 8000);
      },
    });
  }

  private async setOverride() {
    const place = await this.pickCity();
    if (!place || !this.active) return;
    const durations = ["Until cleared", "Until tomorrow"] as const;
    const picker = new Picker<(typeof durations)[number]>(
      this.app,
      "Remember " + place.city + " on this device",
      (query) =>
        durations.filter((d) => d.toLowerCase().includes(query.toLowerCase())),
      (d) => [d],
    );
    this.dialog = picker;
    const duration = await picker.pick();
    if (!duration || !this.active) return;
    const today = new Date();
    const expiresAt =
      duration === "Until tomorrow"
        ? new Date(
            today.getFullYear(),
            today.getMonth(),
            today.getDate() + 1,
          ).getTime()
        : null;
    this.app.saveLocalStorage(overrideKey, {
      ...placeRef(place),
      expiresAt,
    });
    await this.showOverride();
  }

  private async fill(
    editor: Editor,
    file: TFile,
    emptyMessage = "No place placeholders to fill.",
    autoFillCurrent?: () => boolean,
  ) {
    const read = readEditor(editor, readFillNote);
    if (!read().tokens.length) {
      if (!autoFillCurrent) new Notice(emptyMessage);
      return;
    }
    return resolvePlace(this.sources, {
      mode: "fill",
      context: () => {
        if (
          (autoFillCurrent && !autoFillCurrent()) ||
          !this.editorIsCurrent(editor, file)
        )
          return;
        const note = read();
        return note.tokens.length ? note : undefined;
      },
      askPermission: async () => {
        if (!autoFillCurrent) return this.allowLookup();
        new Notice(
          "Daily note location is empty. Set a place override or allow GeoJS, then run Fill place placeholders.",
        );
        return false;
      },
      accept: (result, { tokens }) => {
        if (result.source === "No override") return;
        const edits = replacements(
          editor.getValue(),
          tokens,
          result.place,
          this.settings.linkFormat,
        );
        const changed = this.apply(editor, file, edits);
        new Notice(
          !changed
            ? "No placeholders filled. Use Choose place to select a city."
            : edits.length < tokens.length
              ? "Filled available place names. Some placeholders remain."
              : "Filled place placeholders using " + result.source + ".",
        );
      },
    });
  }

  private correctPlace(
    editor: Editor,
    file: TFile,
    names: PlaceNames,
    properties = frontmatter(editor.getValue()),
  ) {
    if (!names.country) {
      new Notice("Could not identify a country at those coordinates.");
      return;
    }
    const edits = placeEdits(
      editor.getValue(),
      names,
      this.settings.linkFormat,
      properties,
    );
    this.apply(editor, file, edits);
    new Notice(
      names.city
        ? [names.city, names.country].join(", ")
        : "Country only: " +
            names.country +
            ". No nearby city in the bundled data.",
    );
  }

  private useCoordinates(editor: Editor, file: TFile) {
    const properties = frontmatter(editor.getValue());
    const point = noteCoordinates(properties);
    if (!point) {
      new Notice("Add a coordinates property to this note first.");
      return;
    }
    this.correctPlace(editor, file, coordinateNames(...point), properties);
  }

  private async pickCity(note?: { editor: Editor; file: TFile }) {
    let source: string | undefined;
    let guess: ChosenPlace | undefined;
    const search = createCitySearch();
    const picker = new Picker<ChosenPlace | { custom: string }>(
      this.app,
      "Search cities by name, region or country",
      (query) => {
        const matches = query.trim() ? search(query) : guess ? [guess] : [];
        const [first, ...rest] = matches;
        const custom = { custom: query.trim() };
        return first ? [first, custom, ...rest] : [custom];
      },
      (item) =>
        "custom" in item
          ? [
              "Use a custom city…",
              item.custom || "Enter a name and choose a country",
            ]
          : [
              item.city,
              [
                item.region,
                item.country,
                guess &&
                (item === guess ||
                  (item.id !== undefined && item.id === guess.id))
                  ? source
                  : undefined,
              ]
                .filter(Boolean)
                .join(" · "),
            ],
    );
    picker.emptyStateText = "Type a city name to search offline.";
    this.dialog = picker;
    const picked = picker.pick();
    if (note) {
      const read = readEditor(note.editor, (text) => ({
        point: noteCoordinates(frontmatter(text)),
        needCity: true,
      }));
      void resolvePlace(this.sources, {
        mode: "suggest",
        context: () => {
          if (
            !picker.isPicking ||
            this.dialog !== picker ||
            !this.editorIsCurrent(note.editor, note.file)
          )
            return;
          return read();
        },
        accept: (result) => {
          if (result.source === "No override" || !result.place.city) return;
          guess = result.place;
          source = result.source;
          if (!picker.inputEl.value)
            picker.inputEl.dispatchEvent(new Event("input", { bubbles: true }));
        },
      }).catch(() => {}); // Offline city search still works if the suggestion source fails.
    }
    const selected = await picked;
    if (!selected || !this.active) return;
    if (!("custom" in selected)) return selected;
    return new Promise<ChosenPlace | undefined>((resolve) => {
      this.dialog = new CustomCityModal(this.app, selected.custom, resolve);
      this.dialog.open();
    });
  }

  private async choosePlace(editor: Editor, file: TFile) {
    const selected = await this.pickCity({ editor, file });
    if (selected && this.editorIsCurrent(editor, file))
      this.correctPlace(editor, file, selected);
  }

  private async insertAndFill(editor: Editor, file: TFile) {
    const folder = this.app.vault.getFolderByPath(templateFolder(this.app));
    const files: TFile[] = [];
    if (folder)
      Vault.recurseChildren(folder, (child) => {
        if (
          child instanceof TFile &&
          child.extension === "md" &&
          this.isTemplate(child)
        )
          files.push(child);
      });
    files.sort((a, b) => a.path.localeCompare(b.path));
    if (!files.length)
      throw new Error(
        "No Markdown templates in the configured Place Stamp template folder.",
      );
    const picker = new Picker<TFile>(
      this.app,
      "Choose a template",
      (query) =>
        files.filter((f) => f.path.toLowerCase().includes(query.toLowerCase())),
      (f) => [f.basename, f.path],
    );
    this.dialog = picker;
    const selected = await picker.pick();
    if (
      !selected ||
      !this.editorIsCurrent(editor, file) ||
      !this.isTemplate(selected)
    )
      return;
    const raw = await this.app.vault.read(selected);
    if (!this.editorIsCurrent(editor, file)) return;
    const now = moment.utc().local();
    const template = expandTemplate(raw, file.basename, (fmt) =>
      now.format(fmt),
    );
    const from = editor.posToOffset(editor.getCursor("from")),
      to = editor.posToOffset(editor.getCursor("to"));
    const edits = insertTemplate(editor.getValue(), template, from, to);
    this.apply(editor, file, edits);
    await this.fill(
      editor,
      file,
      "Template inserted. No place placeholders to fill.",
    );
  }
}
