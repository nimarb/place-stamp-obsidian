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
      attr: {
        "aria-label": "Wi-Fi mappings",
        rows: "8",
        spellcheck: "false",
        placeholder: "Home: Munich, DE",
      },
    });
    field.setCssStyles({ width: "100%", fontFamily: "var(--font-monospace)" });
    field.value = raw ?? codec.format(original);
    const status = contentEl.createDiv({ attr: { role: "status" } });
    const clipboard = field.ownerDocument.defaultView?.navigator.clipboard;
    const actions = contentEl.createDiv({ cls: "modal-button-container" });
    const copy = new ButtonComponent(actions)
      .setButtonText("Copy all")
      .onClick(async () => {
        try {
          if (!clipboard) throw Error();
          await clipboard.writeText(field.value);
          status.setText("Copied all mappings.");
        } catch {
          field.focus();
          field.select();
          status.setText("Text selected. Use your device’s Copy command.");
        }
      });
    const paste = new ButtonComponent(actions)
      .setButtonText("Paste all")
      .onClick(async () => {
        const before = field.value;
        try {
          if (!clipboard) throw Error();
          const text = await clipboard.readText();
          if (!field.isConnected || field.readOnly || field.value !== before)
            return;
          if (!text) {
            status.setText("The clipboard has no text to paste.");
            return;
          }
          field.value = text;
          status.setText("Pasted. Choose Save mappings to apply your edits.");
        } catch {
          field.focus();
          field.select();
          status.setText("Use your device’s Paste command in the text box.");
        }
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
          const rows = codec.parse(field.value, original);
          field.readOnly = true;
          for (const button of [copy, paste, validate, cancel, save])
            button.setDisabled(true);
          await this.settings.replaceMappings(
            original,
            rows,
            source,
            raw === undefined ? undefined : { before: raw, after: field.value },
          );
        } catch (error) {
          field.readOnly = false;
          for (const button of [copy, paste, validate, cancel, save])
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
