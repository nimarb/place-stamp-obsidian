import { App, ButtonComponent, Modal, Notice } from "obsidian";
import type { VaultSettings } from "./settings";
import { createMappingTextEditor } from "./wifi-text";

export class WifiTextModal extends Modal {
  constructor(
    app: App,
    private settings: VaultSettings,
    private saved: () => void,
  ) {
    super(app);
  }

  onOpen() {
    this.setTitle("Edit Wi-Fi mappings as text");
    const { contentEl } = this;
    const source = this.settings.wifiNote ?? null;
    const original = this.settings.wifiMappings;
    const raw = this.settings.wifiText;
    const codec = createMappingTextEditor();
    const help = contentEl.createEl("p");
    help.appendText(
      "Enter one Wi-Fi network per line with its city and two-letter country code, like ",
    );
    help.createEl("code", { text: "Home: Munich, DE" });
    help.appendText(". For a custom city, use ");
    help.createEl("code", {
      text: "Cabin: { custom: Mitterdarching, country: DE }",
    });
    help.appendText(
      ". Saving replaces the whole list. An empty list clears it.",
    );

    const field = contentEl.createEl("textarea", {
      cls: "place-stamp-mappings",
      attr: {
        "aria-label": "Wi-Fi mappings",
        rows: "8",
        spellcheck: "false",
        placeholder: "Home: Munich, DE",
      },
    });
    field.value = raw ?? codec.format(original);
    const status = contentEl.createDiv({ attr: { role: "status" } });
    const actions = contentEl.createDiv({ cls: "modal-button-container" });
    const selectAll = new ButtonComponent(actions)
      .setButtonText("Select all")
      .onClick(() => {
        field.focus();
        field.select();
        status.setText("Use your device’s Copy or Paste command.");
      });
    const validate = new ButtonComponent(actions)
      .setButtonText("Validate")
      .onClick(() => {
        try {
          const count = codec.parse(field.value).length;
          status.setText(
            count + (count === 1 ? " valid mapping." : " valid mappings."),
          );
        } catch (error) {
          status.setText((error as Error).message);
        }
      });
    const cancel = new ButtonComponent(actions)
      .setButtonText("Cancel")
      .onClick(() => this.close());
    const save = new ButtonComponent(actions)
      .setButtonText("Save mappings")
      .setCta()
      .onClick(async () => {
        try {
          const rows = codec.parse(field.value);
          field.readOnly = true;
          for (const button of [selectAll, validate, cancel, save])
            button.setDisabled(true);
          await this.settings.replaceMappings(
            original,
            rows,
            source,
            raw === undefined ? undefined : { before: raw, after: field.value },
          );
        } catch (error) {
          field.readOnly = false;
          for (const button of [selectAll, validate, cancel, save])
            button.setDisabled(false);
          status.setText(
            error instanceof Error
              ? error.message
              : "Could not save Wi-Fi mappings.",
          );
          field.focus();
          return;
        }
        this.saved();
        this.close();
        new Notice("Wi-Fi mappings saved.");
      });
    field.addEventListener("input", () => status.empty());
  }

  onClose() {
    this.contentEl.empty();
  }
}
