import type { App } from "obsidian";

export const permissionKey = "place-stamp:allow-geojs";
export const folderKey = "place-stamp:template-folder";
export const overrideKey = "place-stamp:place-override";

export function templateFolder(app: App): string {
  const value: unknown = app.loadLocalStorage(folderKey);
  return typeof value === "string" && value.length ? value : "templates";
}
