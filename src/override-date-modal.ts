import { App, Modal, Setting } from "obsidian";

export class OverrideDateModal extends Modal {
  constructor(
    app: App,
    private finish: (expiresAt?: number) => void,
  ) {
    super(app);
  }

  private expiresAt?: number;

  onOpen() {
    this.setTitle("Choose the last day of the override");
    const row = new Setting(this.contentEl).setName("Last active date");
    const input = row.controlEl.createEl("input", {
      type: "date",
      attr: { "aria-label": "Last active date", required: "" },
    });
    const today = new Date();
    input.min = [
      today.getFullYear(),
      String(today.getMonth() + 1).padStart(2, "0"),
      String(today.getDate()).padStart(2, "0"),
    ].join("-");
    const actions = new Setting(this.contentEl);
    actions.addButton((b) =>
      b.setButtonText("Cancel").onClick(() => this.close()),
    );
    actions.addButton((b) =>
      b
        .setButtonText("Set override")
        .setCta()
        .onClick(() => {
          const date = input.valueAsDate;
          if (!input.reportValidity() || !date) return;
          // Date inputs expose the selected calendar day at UTC midnight.
          this.expiresAt = new Date(
            date.getUTCFullYear(),
            date.getUTCMonth(),
            date.getUTCDate() + 1,
          ).getTime();
          this.close();
        }),
    );
  }

  onClose() {
    this.contentEl.empty();
    this.finish(this.expiresAt);
  }
}
