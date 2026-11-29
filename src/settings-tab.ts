import {
  normalizePath,
  Notice,
  PluginSettingTab,
  Setting,
  type SettingDefinition,
} from "obsidian";
import type PlaceStampPlugin from "./main";
import { createCityIdLookup } from "./geonames";
import { resolveRef } from "./chosen-place";
import { formatPlaceName, linkFormatError } from "./tokens";
import { maxWifiMappings, validSsid } from "./wifi";
import { WifiTextModal } from "./wifi-text-modal";
import { permissionKey, folderKey, templateFolder } from "./device-settings";

export const disclosure =
  "Use GeoJS.io to estimate your location from your public IP. The order of precedence becomes: note coordinates, your manual override, mapped Wi-Fi then GeoJS.";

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

  private wifiEditor?: WifiTextModal;
  private pendingNotePath = "";

  // The file control edits a draft. Only the Link note action may write to the vault.
  getControlValue(key: string): unknown {
    if (key === "pendingNotePath") return this.pendingNotePath;
    return super.getControlValue(key);
  }

  setControlValue(key: string, value: unknown) {
    if (key !== "pendingNotePath") return super.setControlValue(key, value);
    this.pendingNotePath = typeof value === "string" ? value : "";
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
    this.wifiEditor?.close();
    this.wifiEditor = undefined;
    this.pendingNotePath = "";
    this.refreshers.clear();
  }

  getSettingDefinitions() {
    return [
      {
        name: "Fill location in new daily notes",
        render: (row) => this.daily(row),
      },
      {
        name: "Allow GeoJS on this device",
        desc: disclosure,
        render: (row) => this.geojs(row),
      },
      {
        name: "Path to place notes",
        aliases: ["link format", "city", "country"],
        render: (row) => this.format(row),
      },
      { name: "Template folder", render: (row) => this.folder(row) },
      {
        name: "Wi-Fi mapping note",
        desc: "Choose a Markdown note to store your Wi-Fi mappings.",
        visible: () => !this.placeStamp.settings.wifiNote,
        control: {
          type: "file",
          key: "pendingNotePath",
          placeholder: "Choose a note",
          filter: (file) => file.extension === "md",
        },
      },
      {
        name: "Link note",
        desc: "Merge your current Wi-Fi mappings into the selected note.",
        visible: () => !this.placeStamp.settings.wifiNote,
        disabled: () => !this.pendingNotePath,
        action: () => void this.linkSelectedNote(),
      },
      {
        name: "Wi-Fi mappings",
        aliases: [
          "SSID",
          "mapping storage",
          "mapping list",
          "link a note",
          "edit as text",
          "validate mappings",
        ],
        render: (row) => this.mappings(row),
      },
      { name: "Add Wi-Fi network", render: (row) => this.addNetwork(row) },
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

  private async linkSelectedNote() {
    try {
      await this.placeStamp.settings.linkNote(this.pendingNotePath);
    } catch (error) {
      reportSaveFailure(error);
    }
    this.refresh();
  }

  private mappings(row: Setting) {
    const { app } = this;
    row.setHeading();
    row.settingEl.addClass("place-stamp-mapping-section");
    const containerEl = row.settingEl.createDiv();
    const storage = containerEl.createDiv();
    const list = containerEl.createDiv();
    const renderMappings = () => {
      storage.empty();
      const { wifiNote, mappingError } = this.placeStamp.settings;
      if (wifiNote) {
        new Setting(storage)
          .setName("Mapping storage")
          .setDesc(wifiNote)
          .addButton((b) =>
            b.setButtonText("Open note").onClick(async () => {
              const file = app.vault.getFileByPath(wifiNote);
              if (!file) {
                new Notice("Mapping note unavailable: " + wifiNote);
                return;
              }
              await app.workspace.getLeaf(false).openFile(file);
            }),
          )
          .addButton((b) =>
            b
              .setButtonText(
                mappingError ? "Unlink with empty list" : "Unlink note",
              )
              .onClick(async () => {
                try {
                  await this.placeStamp.settings.unlinkNote(
                    wifiNote,
                    !!mappingError,
                  );
                } catch (error) {
                  reportSaveFailure(error);
                }
                this.refresh();
              }),
          );
      }
      const controls = new Setting(storage)
        .setName("Mapping list")
        .addButton((b) =>
          b
            .setButtonText("Validate mappings")
            .onClick(() => this.placeStamp.validateMappings()),
        )
        .addButton((b) =>
          b
            .setButtonText("Edit as text")
            .setDisabled(!!mappingError)
            .onClick(() => {
              this.wifiEditor = new WifiTextModal(
                app,
                this.placeStamp.settings,
                () => this.refresh(),
              );
              this.wifiEditor.open();
            }),
        );
      controls.setDesc(
        mappingError
          ? mappingError +
              (wifiNote
                ? " Edit the linked note and validate again."
                : " Remove unwanted networks below or edit wifiMappings in the plugin’s data.json.")
          : `${this.placeStamp.settings.wifiMappings.length} of ${maxWifiMappings} mappings.`,
      );
      list.empty();
      for (const ssid of this.placeStamp.settings.overflowSsids) {
        new Setting(list).setName(ssid).addButton((b) =>
          b.setButtonText("Remove").onClick(async () => {
            try {
              await this.placeStamp.settings.setMapping(ssid, undefined, null);
            } catch (error) {
              reportSaveFailure(error);
            }
            renderMappings();
          }),
        );
      }
      const lookup = createCityIdLookup();
      for (const mapping of this.placeStamp.settings.wifiMappings) {
        const city = resolveRef(mapping, lookup);
        new Setting(list)
          .setName(mapping.ssid)
          .setDesc(
            city
              ? [city.city, city.region, city.country]
                  .filter(Boolean)
                  .join(", ")
              : "City unavailable in bundled GeoNames",
          )
          .addButton((b) =>
            b.setButtonText("Change city").onClick(async () => {
              await this.placeStamp.chooseMappingCity(mapping.ssid);
              renderMappings();
            }),
          )
          .addExtraButton((b) =>
            b
              .setIcon("trash-2")
              .setTooltip("Remove mapping")
              .onClick(async () => {
                try {
                  await this.placeStamp.settings.setMapping(mapping.ssid);
                } catch (error) {
                  reportSaveFailure(error);
                }
                renderMappings();
              }),
          );
      }
    };
    renderMappings();
    const unsubscribe = this.onRefresh(renderMappings);
    return () => {
      unsubscribe();
      containerEl.remove();
    };
  }

  private addNetwork(row: Setting) {
    let ssid = "";
    row
      .setDesc(
        "Enter the exact, case-sensitive Wi-Fi name, then choose a city or enter your own.",
      )
      .addText((t) =>
        t.setPlaceholder("Wi-Fi name (SSID)").onChange((value) => {
          ssid = value;
        }),
      )
      .addButton((b) =>
        b.setButtonText("Choose city").onClick(async () => {
          if (!validSsid(ssid)) {
            new Notice("Enter a Wi-Fi name of 1–32 UTF-8 bytes.");
            return;
          }
          await this.placeStamp.chooseMappingCity(ssid);
          this.refresh();
        }),
      );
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
