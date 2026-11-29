import { App, SuggestModal } from "obsidian";

export class Picker<T> extends SuggestModal<T> {
  isPicking = false;
  private settle?: (item?: T) => void;

  constructor(
    app: App,
    placeholder: string,
    private search: (query: string) => T[],
    private label: (item: T) => [string, string?],
  ) {
    super(app);
    this.setPlaceholder(placeholder);
  }
  pick(): Promise<T | undefined> {
    return new Promise((resolve) => {
      this.isPicking = true;
      this.settle = resolve;
      this.open();
    });
  }
  getSuggestions(query: string) {
    return this.search(query);
  }
  renderSuggestion(item: T, el: HTMLElement) {
    const [name, detail] = this.label(item);
    el.createDiv({ text: name });
    if (detail) el.createEl("small", { text: detail });
  }
  onChooseSuggestion(item: T) {
    this.settle?.(item);
  }
  onClose() {
    this.isPicking = false;
    super.onClose();
    // SuggestModal may close before calling onChooseSuggestion in the same event.
    queueMicrotask(() => {
      this.settle?.();
      this.settle = undefined;
    });
  }
}
