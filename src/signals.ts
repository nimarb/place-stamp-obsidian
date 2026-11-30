/// <reference types="node" />
import type { Platform } from "obsidian";

export const signalKinds = ["monitor", "dns"] as const;
export type SignalKind = (typeof signalKinds)[number];
export interface Signal {
  kind: SignalKind;
  id: string;
}

export function normalizeSignal(
  kind: SignalKind,
  value: unknown,
): string | undefined {
  if (typeof value !== "string") return;
  const id = value.trim();
  if (kind === "dns") {
    const domain = id.toLowerCase().replace(/\.$/, "");
    if (
      domain.length <= 253 &&
      domain
        .split(".")
        .every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
    )
      return domain;
  } else if (
    id &&
    id.length <= 128 &&
    !/[\p{Cc}\u2028\u2029]/u.test(id) &&
    !/^(?:0x)?0+$|^unknown$/i.test(id)
  )
    return id;
}

type DesktopOS = Pick<
  typeof Platform,
  "isDesktopApp" | "isMacOS" | "isWin" | "isLinux"
>;
interface DesktopModules {
  "node:child_process": typeof import("node:child_process");
  "node:process": typeof import("node:process");
}
declare function require<K extends keyof DesktopModules>(
  name: K,
): DesktopModules[K];
// Keep Bun's browser bundle portable. Only load native modules inside a desktop lookup.
function desktopRequire<K extends keyof DesktopModules>(name: K) {
  return require(name);
}

function outputOf(file: string, args: string[]) {
  const { execFile } = desktopRequire("node:child_process");
  return new Promise<string>((resolve, reject) => {
    execFile(
      file,
      args,
      {
        encoding: "utf8",
        timeout: 5000,
        maxBuffer: 256 * 1024,
        windowsHide: true,
      },
      (error, stdout) =>
        error ? reject(new Error(error.message)) : resolve(stdout),
    );
  });
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
}

function macMonitors(text: string): unknown[] {
  const cards = record(JSON.parse(text)).SPDisplaysDataType;
  if (!Array.isArray(cards)) return [];
  return cards.flatMap((card: unknown) => {
    const displays = record(card).spdisplays_ndrvs;
    if (!Array.isArray(displays)) return [];
    return displays.flatMap((item: unknown) => {
      const display = record(item);
      if (
        display.spdisplays_online !== "spdisplays_yes" ||
        display.spdisplays_connection_type === "spdisplays_internal" ||
        String(display.spdisplays_display_type ?? "").includes("built-in")
      )
        return [];
      return [display["_spdisplays_display-serial-number"]];
    });
  });
}

function macDomains(text: string) {
  // Only search domains on scoped Ethernet-family interfaces (including wireless).
  // Ignore supplemental resolvers, multicast domains and tunnel interfaces.
  const scoped = text.split("DNS configuration (for scoped queries)")[1] ?? "";
  return scoped
    .split(/^resolver #\d+\s*$/m)
    .flatMap((block) =>
      /\bif_index\s*:\s*\d+\s+\(en\d+\)/.test(block)
        ? Array.from(
            block.matchAll(/^\s*search domain\[\d+\]\s*:\s*(\S+)\s*$/gm),
            (match) => match[1]!,
          )
        : [],
    );
}

const windowsQueries: Record<SignalKind, string> = {
  monitor: `$external = @(Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorConnectionParams | Where-Object { $_.Active -and $_.VideoOutputTechnology -notin @(6,11,13,2147483648,-2147483648) } | Select-Object -ExpandProperty InstanceName)
Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorID | Where-Object { $_.Active -and $_.InstanceName -in $external } | ForEach-Object { -join ($_.SerialNumberID | Where-Object { $_ -ne 0 } | ForEach-Object { [char]$_ }) }`,
  dns: `Get-NetAdapter -Physical | Where-Object Status -eq 'Up' | ForEach-Object { (Get-DnsClient -InterfaceIndex $_.ifIndex).ConnectionSpecificSuffix }`,
};

function linuxMonitors(text: string) {
  // xrandr exposes the display's EDID on X11. Some Wayland sessions omit it.
  return text.split(/^(?=\S)/m).flatMap((block) => {
    if (!/^\S+ connected\b/.test(block) || /^(?:eDP|LVDS|DSI)/i.test(block))
      return [];
    const hex = /\n\s*EDID:\s*\n((?:[ \t]+[\da-f]{32}[ \t]*(?:\n|$))+)/i
      .exec(block)?.[1]
      ?.replace(/\s/g, "")
      .toLowerCase();
    if (!hex || !hex.startsWith("00ffffffffffff00") || hex.length < 256)
      return [];
    const bytes = Uint8Array.from(hex.slice(0, 256).match(/../g)!, (pair) =>
      parseInt(pair, 16),
    );
    if (bytes.reduce((sum, byte) => sum + byte, 0) % 256) return [];
    for (let offset = 54; offset <= 108; offset += 18) {
      if (
        bytes[offset] === 0 &&
        bytes[offset + 1] === 0 &&
        bytes[offset + 2] === 0 &&
        bytes[offset + 3] === 0xff
      ) {
        const serial = String.fromCharCode(
          ...bytes.slice(offset + 5, offset + 18),
        )
          .split("\n")[0]
          ?.split("\0")[0]
          ?.trim();
        if (serial) return [serial];
      }
    }
    const serial = new DataView(bytes.buffer).getUint32(12, true);
    return serial ? [String(serial)] : [];
  });
}

async function readValues(
  platform: DesktopOS,
  kind: SignalKind,
): Promise<unknown[]> {
  if (platform.isMacOS)
    return kind === "monitor"
      ? macMonitors(
          await outputOf("/usr/sbin/system_profiler", [
            "-json",
            "SPDisplaysDataType",
          ]),
        )
      : macDomains(await outputOf("/usr/sbin/scutil", ["--dns"]));
  if (platform.isWin) {
    const root = desktopRequire("node:process").env.SystemRoot;
    if (!root) return [];
    const program =
      "[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)\n" +
      windowsQueries[kind];
    return (
      await outputOf(
        root + "\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
        ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", program],
      )
    ).split(/\r?\n/);
  }
  if (platform.isLinux) {
    if (kind === "monitor")
      return linuxMonitors(await outputOf("/usr/bin/xrandr", ["--props"]));
    const devices = await outputOf("/usr/bin/nmcli", [
      "-t",
      "-e",
      "no",
      "-f",
      "GENERAL.TYPE,GENERAL.STATE,IP4.DOMAIN,IP6.DOMAIN",
      "device",
      "show",
    ]);
    return devices
      .split(/^GENERAL\.TYPE:/m)
      .flatMap((block) =>
        /^(?:ethernet|wifi)\r?\n/.test(block) &&
        /^GENERAL\.STATE:100\b/m.test(block)
          ? Array.from(
              block.matchAll(/^IP[46]\.DOMAIN\[\d+\]:(.+)$/gm),
              (match) => match[1]!,
            )
          : [],
      );
  }
  return [];
}

export async function detectSignals(
  platform: DesktopOS,
  kinds: readonly SignalKind[],
): Promise<Signal[]> {
  if (!platform.isDesktopApp) return [];
  const groups = await Promise.all(
    [...new Set(kinds)].map(async (kind) => {
      try {
        const ids = new Set(
          (await readValues(platform, kind)).map((value) =>
            normalizeSignal(kind, value),
          ),
        );
        return [...ids].flatMap((id) => (id ? [{ kind, id }] : []));
      } catch {
        // Missing tools, withheld identifiers and timeouts affect only this category.
        return [];
      }
    }),
  );
  return groups.flat();
}
