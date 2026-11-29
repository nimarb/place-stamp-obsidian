/// <reference types="node" />
import type { Platform } from "obsidian";
import { readPlaceRef, resolveRef, type PlaceRef } from "./chosen-place";

export const maxWifiMappings = 100;
export function checkMappingCount(count: number) {
  if (count > maxWifiMappings)
    throw new Error(
      `Wi-Fi mappings are limited to ${maxWifiMappings} entries. This list has ${count}.`,
    );
}

export type WifiMapping = PlaceRef & { ssid: string };

// Obsidian supplies CommonJS on desktop. Resolve native modules only inside that branch.
interface DesktopModules {
  "node:child_process": typeof import("node:child_process");
  "node:process": typeof import("node:process");
}
declare function require<K extends keyof DesktopModules>(
  name: K,
): DesktopModules[K];
// Keep the module name dynamic so Bun's browser target leaves the desktop loader intact.
function desktopRequire<K extends keyof DesktopModules>(
  name: K,
): DesktopModules[K] {
  return require(name);
}
export function validSsid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 32 &&
    !Array.from(value).some(
      (ch) => ch.charCodeAt(0) < 32 || ch === "\u007f" || ch === "\ufffd",
    ) &&
    new TextEncoder().encode(value).length <= 32 &&
    !["<redacted>", "<unknown ssid>"].includes(value.toLowerCase())
  );
}

export function mappingSsid(row: unknown): string | undefined {
  if (row && typeof row === "object" && "ssid" in row && validSsid(row.ssid))
    return row.ssid;
}

export function readMappings(value: unknown): WifiMapping[] {
  if (!Array.isArray(value)) return [];
  checkMappingCount(value.length);
  const result = new Map<string, WifiMapping>();
  for (const row of value) {
    const ref = readPlaceRef(row);
    const ssid = mappingSsid(row);
    if (ref && ssid) result.set(ssid, { ssid, ...ref });
  }
  return Array.from(result.values());
}

export function mappedCity(mappings: WifiMapping[], ssid?: string) {
  const row = mappings.find((mapping) => mapping.ssid === ssid);
  return row && resolveRef(row);
}

const macQuery = `ObjC.import("CoreWLAN");
const wifi = $.CWWiFiClient.sharedWiFiClient.interface;
JSON.stringify(wifi.isNil() ? null : ObjC.unwrap(wifi.ssid) || null);`;

// Select only connected WLAN profiles. A Windows profile's display name can differ from its SSID.
const windowsQuery = `$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$network = [Windows.Networking.Connectivity.NetworkInformation,Windows.Networking.Connectivity,ContentType=WindowsRuntime]
$ssids = @(foreach ($profile in $network::GetConnectionProfiles()) {
  if ($profile.IsWlanConnectionProfile -and $profile.GetNetworkConnectivityLevel() -ne 'None') {
    $profile.WlanConnectionProfileDetails.GetConnectedSsid()
  }
})
ConvertTo-Json -Compress -InputObject $ssids`;

function uniqueSsid(names: unknown[]): string | undefined {
  const unique = [...new Set(names)];
  return unique.length === 1 && validSsid(unique[0]) ? unique[0] : undefined;
}

function nmcliSsid(output: string) {
  const names: string[] = [];
  for (const line of output.split(/\r?\n/)) {
    if (!line.startsWith("*:")) continue;
    const hex = line.slice(2);
    if (!/^(?:[\da-fA-F]{2}){1,32}$/.test(hex)) return;
    const bytes = Uint8Array.from(hex.match(/../g)!, (pair) =>
      parseInt(pair, 16),
    );
    names.push(
      new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes),
    );
  }
  return uniqueSsid(names);
}

async function outputOf(file: string, args: string[]) {
  const { execFile } = desktopRequire("node:child_process");
  return new Promise<string>((resolve, reject) => {
    execFile(
      file,
      args,
      {
        encoding: "utf8",
        timeout: 2500,
        maxBuffer: 64 * 1024,
        windowsHide: true,
      },
      (error, stdout) =>
        error ? reject(new Error(error.message)) : resolve(stdout),
    );
  });
}

export async function connectedSsid(
  platform: typeof Platform,
): Promise<string | undefined> {
  if (!platform.isDesktopApp) return;
  try {
    if (platform.isMacOS) {
      const name: unknown = JSON.parse(
        await outputOf("/usr/bin/osascript", [
          "-l",
          "JavaScript",
          "-e",
          macQuery,
        ]),
      );
      return validSsid(name) ? name : undefined;
    }
    if (platform.isWin) {
      const { env } = desktopRequire("node:process");
      if (!env.SystemRoot) return;
      const output = await outputOf(
        env.SystemRoot + "\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
        ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", windowsQuery],
      );
      const names: unknown = JSON.parse(output);
      return Array.isArray(names) ? uniqueSsid(names) : undefined;
    }
    if (platform.isLinux) {
      const output = await outputOf("/usr/bin/nmcli", [
        "-t",
        "-f",
        "IN-USE,SSID-HEX",
        "device",
        "wifi",
        "list",
        "--rescan",
        "no",
      ]);
      return nmcliSsid(output);
    }
  } catch {
    // Missing utilities, withheld permission, timeouts and disconnected radios are ordinary misses.
    return;
  }
}
