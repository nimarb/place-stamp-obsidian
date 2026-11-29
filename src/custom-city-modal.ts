import { App, ButtonComponent, Modal, Setting } from "obsidian";
import { customCity, type ChosenPlace } from "./chosen-place";
import { countryOptions } from "./geonames";

export class CustomCityModal extends Modal {
  constructor(
    app: App,
    private name: string,
    private finish: (place?: ChosenPlace) => void,
  ) {
    super(app);
  }
  private place?: ChosenPlace;
  onOpen() {
    this.setTitle("Use a custom city");
    let code = "";
    const name = new Setting(this.contentEl).setName("City name");
    name.addText((t) =>
      t.setValue(this.name).onChange((value) => {
        this.name = value;
        update();
      }),
    );
    new Setting(this.contentEl).setName("Country").addDropdown((d) => {
      d.addOption("", "Choose a country…");
      for (const [key, label] of countryOptions())
        d.addOption(key, label + " (" + key + ")");
      d.setValue("").onChange((value) => {
        code = value;
        update();
      });
    });
    const status = this.contentEl.createDiv({ attr: { role: "status" } });
    const actions = new Setting(this.contentEl);
    actions.addButton((b) =>
      b.setButtonText("Cancel").onClick(() => this.close()),
    );
    const check = () => customCity(this.name, code);
    const update = () => {
      try {
        const place = check();
        status.setText(place.city + ", " + place.country);
        save.setDisabled(false);
      } catch (error) {
        status.setText((error as Error).message);
        save.setDisabled(true);
      }
    };
    const save = new ButtonComponent(actions.controlEl)
      .setButtonText("Use city")
      .setCta()
      .onClick(() => {
        this.place = check();
        this.close();
      });
    update();
  }
  onClose() {
    this.contentEl.empty();
    this.finish(this.place);
  }
}
