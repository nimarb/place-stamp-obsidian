import { parser } from "@lezer/markdown";
import type { Vault } from "obsidian";
import { frontmatterRegion } from "./properties";
import { createMappingTextEditor } from "./wifi-text";
import { checkMappingCount, type WifiMapping } from "./wifi";

const language = "place-stamp-wifi";

const maxNoteBytes = 256 * 1024;
function checkNoteSize(bytes: number) {
  if (bytes > maxNoteBytes)
    throw new Error("Keep the linked Wi-Fi mapping note within 256 KiB.");
}

function mappingBlock(text: string) {
  checkNoteSize(text.length);
  checkNoteSize(new TextEncoder().encode(text).length);
  let block: { from: number; to: number; line: number } | undefined;
  // Only top-level fenced blocks count, so examples inside lists or larger fences stay intact.
  const start = frontmatterRegion(text)?.body ?? 0;
  for (
    let node = parser.parse(text.slice(start)).topNode.firstChild;
    node;
    node = node.nextSibling
  ) {
    if (node.name !== "FencedCode") continue;
    const info = node.getChild("CodeInfo");
    if (
      !info ||
      text.slice(start + info.from, start + info.to).trim() !== language
    )
      continue;
    const line = text.slice(0, start + node.from).split("\n").length;
    if (block)
      throw new Error(
        "Line " + line + ". Keep just one place-stamp-wifi block in this note.",
      );
    const close = node.getChildren("CodeMark")[1];
    if (!close)
      throw new Error(
        "Line " + line + ". Close the place-stamp-wifi code block.",
      );
    block = {
      from: text.indexOf("\n", start + info.to) + 1,
      to: text.lastIndexOf("\n", start + close.from - 1) + 1,
      line,
    };
  }
  return block;
}

export class MappingNotes {
  private readonly codec = createMappingTextEditor();
  private last?: {
    text: string;
    result: { raw: string; rows: WifiMapping[] } | Error;
  };
  constructor(
    private vault: Pick<Vault, "getFileByPath" | "read" | "process">,
  ) {}

  private file(path: string) {
    const file = this.vault.getFileByPath(path);
    if (!file || file.extension !== "md")
      throw new Error("Mapping note unavailable: " + path);
    checkNoteSize(file.stat.size);
    return file;
  }

  private parse(text: string, block: ReturnType<typeof mappingBlock>) {
    if (!block)
      throw new Error(
        "Add a fenced place-stamp-wifi block to the mapping note.",
      );
    const raw = text.slice(block.from, block.to).replace(/\r?\n$/, "");
    return { raw, rows: this.codec.parse(raw, [], block.line) };
  }

  async read(path: string) {
    return (await this.snapshot(path)).rows;
  }

  async snapshot(path: string) {
    const text = await this.vault.read(this.file(path));
    return this.parseText(text);
  }

  parseText(text: string) {
    // Sync can change content without changing its size or timestamp. Reuse
    // only an identical buffer, including the validation result of a bad edit.
    if (this.last?.text !== text) {
      try {
        this.last = { text, result: this.parse(text, mappingBlock(text)) };
      } catch (error) {
        if (text.length <= maxNoteBytes && error instanceof Error)
          this.last = { text, result: error };
        throw error;
      }
    }
    if (this.last.result instanceof Error) throw this.last.result;
    return this.last.result;
  }

  async update(
    path: string,
    change: (rows: WifiMapping[]) => WifiMapping[],
    allowNewBlock = false,
    draft?: { before: string; after: string },
  ) {
    const file = this.file(path);
    let beforeLink: string | undefined;
    const after = await this.vault.process(file, (text) => {
      if (allowNewBlock) beforeLink = text;
      const block = mappingBlock(text);
      const { rows, raw } =
        !block && allowNewBlock
          ? { rows: [], raw: "" }
          : this.parse(text, block);
      if (draft && draft.before !== raw)
        throw new Error(
          "The mapping note changed. Copy your edits and reopen the text editor.",
        );
      const next = change(rows);
      checkMappingCount(next.length);
      if (!draft && block && JSON.stringify(rows) === JSON.stringify(next))
        return text;
      const newline = text.includes("\r\n") ? "\r\n" : "\n";
      const content = (
        draft?.after ?? this.codec.format(next, raw, rows)
      ).replace(/\r?\n/g, newline);
      // A linked note must validate on another device with no plugin settings.
      this.codec.parse(content);
      const body = content ? content + newline : "";

      const separator =
        !text || text.endsWith(newline + newline)
          ? ""
          : text.endsWith(newline)
            ? newline
            : newline + newline;
      const prefix = block
        ? text.slice(0, block.from)
        : text + separator + "```" + language + newline;
      const suffix = block ? text.slice(block.to) : "```" + newline;
      const updated = prefix + body + suffix;
      const check = mappingBlock(updated);
      if (
        check?.from !== prefix.length ||
        check.to !== prefix.length + body.length
      )
        throw new Error(
          "The mapping block would be hidden or closed early. Check the code fences in the note.",
        );
      return updated;
    });
    const original = beforeLink;
    if (original !== undefined && original !== after) {
      // Linking commits two files. Undo our prepared note only if nobody edited it in the meantime.
      return async () => {
        await this.vault.process(file, (current) => {
          if (current !== after)
            throw new Error(
              "The mapping note changed during linking. Your edits were kept. Review both lists before retrying.",
            );
          return original;
        });
      };
    }
  }
}
