import {
  normalizePath,
  Platform,
  Notice,
  PluginSettingTab,
  Setting,
  type SettingDefinition,
} from "obsidian";
import type PlaceStampPlugin from "./main";
import { formatPlaceName, linkFormatError } from "./tokens";
import { mappingExamples } from "./place-mappings";
import { detectSignals, signalKinds } from "./signals";
import { permissionKey, folderKey, templateFolder } from "./device-settings";

function reportSaveFailure(error?: unknown) {
  new Notice(
    error instanceof Error
      ? error.message
      : "Could not save the Place Stamp settings to this vault.",
  );
}

export class PlaceStampSettings extends PluginSettingTab {
  constructor(private readonly placeStamp: PlaceStampPlugin) {
    super(placeStamp.app, placeStamp);
  }

  private readonly refreshers = new Set<() => void>();

  refresh() {
    this.refreshDomState();
    for (const update of this.refreshers) update();
  }

  private onRefresh(update: () => void) {
    this.refreshers.add(update);
    return () => {
      this.refreshers.delete(update);
    };
  }
  hide() {
    this.refreshers.clear();
  }

  getSettingDefinitions() {
    return [
      {
        name: "Fill location in new daily notes",
        render: (row) => this.daily(row),
      },
      {
        name: "Enable GeoJS on this device",
        desc: "When note coordinates, a device override and a matching place rule are unavailable, use GeoJS.io to estimate your location from your public IP. When off, location lookup stays offline.",
        render: (row) => this.geojs(row),
      },
      {
        name: "Path to place notes",
        aliases: ["link format", "city", "country"],
        render: (row) => this.format(row),
      },
      { name: "Template folder", render: (row) => this.folder(row) },
      {
        name: "Place mappings",
        aliases: ["monitor", "DNS search suffix"],
        render: (row) => this.mappings(row),
      },
      {
        name: "Location data credits",
        render: (row) => this.credits(row.descEl),
      },
    ] satisfies SettingDefinition[];
  }

  private daily(daily: Setting) {
    let refreshDaily!: () => void;
    daily.addToggle((toggle) => {
      refreshDaily = () => {
        const enabled = this.placeStamp.settings.autoFillDailyNotes;
        toggle.setValue(enabled);
        daily.setDesc(
          enabled && !this.placeStamp.dailyHookAvailable
            ? "Daily Notes integration is unavailable. Use Fill place placeholders."
            : "Fill placeholders when Daily Notes creates and opens today’s note on this device. This setting is shared across the vault.",
        );
      };
      refreshDaily();
      toggle.onChange(async (value) => {
        try {
          await this.placeStamp.settings.setAutoFillDailyNotes(value);
          this.placeStamp.refreshDailyHook();
        } catch (error) {
          reportSaveFailure(error);
        }
        refreshDaily();
      });
    });
    return this.onRefresh(refreshDaily);
  }

  private geojs(row: Setting) {
    const { app } = this;
    row.addToggle((t) =>
      t
        .setValue(app.loadLocalStorage(permissionKey) === true)
        .onChange((value) => app.saveLocalStorage(permissionKey, value)),
    );
  }

  private format(formatSetting: Setting) {
    const help = formatSetting.descEl;
    help.appendText("Use ");
    help.createEl("code", { text: "{{name}}" });
    help.appendText(
      " for the city or country name. For notes in the location folder, enter ",
    );
    help.createEl("code", { text: "location/{{name}}" });
    help.appendText(".");
    const preview = help.createDiv({
      attr: { "aria-live": "polite" },
    });
    const examples = help.createDiv();
    const examplesLabel = examples.createDiv();
    const example = (token: string) => {
      const line = examples.createDiv();
      line.createEl("code", { text: token });
      line.appendText(" → ");
      return line.createEl("code");
    };
    const linkExample = example("[[{{place-stamp:city}}]]");
    const pathExample = example("{{place-stamp:city-full}}");
    example("{{place-stamp:city}}").setText("Munich");
    let refreshFormat!: () => void;
    formatSetting.addText((input) => {
      const showPreview = (value: string) => {
        const error = linkFormatError(value);
        input.inputEl.setAttribute("aria-invalid", String(!!error));
        examplesLabel.setText(
          error ? "Template examples (last valid path)" : "Template examples",
        );
        preview.empty();
        if (error) {
          preview.setText(error);
          return;
        }
        const path = formatPlaceName(value, "Munich");
        const link = `[[${path}]]`;
        preview.appendText("Link for Munich → ");
        preview.createEl("code", { text: link });
        linkExample.setText(link);
        pathExample.setText(path);
      };
      input
        .setPlaceholder("location/{{name}}")
        .setValue(this.placeStamp.settings.linkFormat);
      showPreview(this.placeStamp.settings.linkFormat);
      let revision = 0,
        editing = false;
      refreshFormat = () => {
        const saved = this.placeStamp.settings.linkFormat;
        if (editing || input.getValue() === saved) return;
        input.setValue(saved);
        showPreview(saved);
      };
      input.onChange(async (value) => {
        const edit = ++revision;
        editing = true;
        showPreview(value);
        if (linkFormatError(value)) return;
        try {
          await this.placeStamp.settings.setLinkFormat(value);
        } catch {
          reportSaveFailure();
        } finally {
          if (edit === revision) {
            editing = false;
            refreshFormat();
          }
        }
      });
    });
    return this.onRefresh(refreshFormat);
  }

  private folder(row: Setting) {
    const { app } = this;
    row
      .setDesc(
        "Choose templates from this folder. Place Stamp protects the template files.",
      )
      .addText((t) =>
        t
          .setValue(templateFolder(app))
          .onChange((value) =>
            app.saveLocalStorage(
              folderKey,
              value.trim() ? normalizePath(value.trim()) : null,
            ),
          ),
      );
  }

  private mappings(row: Setting) {
    const settings = this.placeStamp.settings;
    row.settingEl.addClass("place-stamp-mapping-section");
    row.setDesc(
      "Enter one rule per line. The first matching rule wins. Monitor serials are case-sensitive. DNS search suffixes match exactly, ignoring case. These rules are shared across this vault and checked on desktop.",
    );
    row.descEl.createEl("pre", { text: mappingExamples });
    row.descEl.createEl("code", {
      text: "monitor CABIN123: { custom: Mitterdarching, country: DE }",
    });
    const panel = row.settingEl.createDiv();
    const field = panel.createEl("textarea", {
      cls: "place-stamp-mappings",
      attr: { rows: "6", spellcheck: "false", "aria-label": "Place mappings" },
    });
    let base = settings.mappingText;
    field.value = base;
    const status = panel.createDiv({
      attr: { role: "status" },
      text: settings.mappingError,
    });
    const actions = new Setting(panel);
    actions.addButton((button) =>
      button.setButtonText("Save mappings").onClick(async () => {
        button.setDisabled(true);
        const draft = field.value;
        try {
          await settings.saveMappings(base, draft);
          base = draft;
          status.setText(settings.mappings.length + " place mappings saved.");
        } catch (error) {
          status.setText((error as Error).message);
        } finally {
          button.setDisabled(false);
        }
      }),
    );
    if (Platform.isDesktopApp) {
      const detected = panel.createEl("pre", {
        attr: { "aria-live": "polite" },
      });
      actions.addButton((button) =>
        button.setButtonText("Show detected identifiers").onClick(async () => {
          button.setDisabled(true);
          try {
            const signals = await detectSignals(Platform, signalKinds);
            detected.setText(
              signals
                .map((signal) => JSON.stringify(signal.kind + " " + signal.id))
                .join("\n") ||
                "No external monitor serial or DNS search suffix detected.",
            );
          } finally {
            button.setDisabled(false);
          }
        }),
      );
    }
    return this.onRefresh(() => {
      if (field.value !== base) return;
      field.value = base = settings.mappingText;
      status.setText(settings.mappingError ?? "");
    });
  }

  private credits(containerEl: HTMLElement) {
    containerEl.createEl("p", {
      text: "Place names from GeoNames (CC BY 4.0). Filtered cities, region and country names. Country boundaries from Natural Earth (public domain).",
    });
    containerEl.createEl("a", {
      text: "GeoNames",
      href: "https://www.geonames.org/",
    });
    containerEl.createSpan({ text: " · " });
    containerEl.createEl("a", {
      text: "CC BY 4.0",
      href: "https://creativecommons.org/licenses/by/4.0/",
    });
  }
}
