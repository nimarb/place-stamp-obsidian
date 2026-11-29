import { validPlaceNoteName } from "./chosen-place";
import { parser } from "@lezer/markdown";
import { isScalar } from "yaml";
import {
  appendProperties,
  frontmatter,
  noteCoordinates,
  type Properties,
} from "./properties";
import type { PlaceNames } from "./geonames";

type Field = keyof PlaceNames;
interface Token {
  from: number;
  to: number;
  field: Field;
  link: boolean;
  full: boolean;
  yaml: boolean;
}
export const defaultLinkFormat = "{{name}}";
const unsafeLink = /[\[\]|#^\\\r\n]/;
const exact = /^\{\{place-stamp:(city|country)(-full)?\}\}$/;

export function linkFormatError(format: string): string | undefined {
  if (!format.includes(defaultLinkFormat))
    return "Include {{name}} in the format.";
  if (unsafeLink.test(format))
    return "Use a link target without brackets, aliases, headings, backslashes or line breaks.";
}

export function formatPlaceName(format: string, name: string): string {
  return format.replaceAll(defaultLinkFormat, () => name);
}

function parseToken(
  raw: string,
  from: number,
  to: number,
  yaml: boolean,
): Token | undefined {
  const link = raw.startsWith("[[") && raw.endsWith("]]");
  const match = exact.exec(link ? raw.slice(2, -2) : raw);
  if (match)
    return { from, to, field: match[1] as Field, full: !!match[2], link, yaml };
}

const protectedNodes = new Set([
  "FencedCode",
  "CodeBlock",
  "InlineCode",
  "Link",
  "Image",
  "Autolink",
  "URL",
  "LinkReference",
  "Comment",
  "CommentBlock",
  "HTMLTag",
  "HTMLBlock",
  "ProcessingInstruction",
  "ProcessingInstructionBlock",
]);

type Frontmatter = NonNullable<ReturnType<typeof frontmatter>>;
function scanProperties(
  { map, source, start: offset }: Frontmatter,
  tokens: Token[],
) {
  if (!map) return;
  for (const { value } of map.items) {
    if (
      !isScalar(value) ||
      !value.range ||
      (value.type !== "QUOTE_DOUBLE" && value.type !== "QUOTE_SINGLE")
    )
      continue;
    const [start, end] = value.range;
    const raw = source.slice(start + 1, end - 1);
    const token = parseToken(raw, start + offset, end + offset, true);
    if (token) tokens.push(token);
  }
}

function scanBody(body: string, offset: number, tokens: Token[]) {
  let cursor = 0,
    comment = false;
  const scan = (end: number) => {
    const visible = body.slice(cursor, end);
    const pattern =
      /%%|(?:[a-z][a-z\d+.\-]*:\/\/|www\.)[^\s<>]+|!?\[\[[^\]\n]*\]\]|\{\{place-stamp:(?:city|country)(?:-full)?\}\}/gi;
    const delimiter = /%%/g;
    let next = 0;
    while (next < visible.length) {
      // In a comment, only its closing delimiter matters, even immediately after a URL.
      const matcher = comment ? delimiter : pattern;
      matcher.lastIndex = next;
      const match = matcher.exec(visible);
      if (!match) break;
      next = matcher.lastIndex;
      const start = cursor + match.index!;
      let back = start;
      while (back > 0 && body[back - 1] === "\\") back--;
      if ((start - back) % 2) continue;
      if (match[0] === "%%") {
        comment = !comment;
        continue;
      }
      if (comment) continue;
      const token = parseToken(
        match[0],
        offset + start,
        offset + start + match[0].length,
        false,
      );
      if (token) tokens.push(token);
    }
  };
  parser.parse(body).iterate({
    enter(node) {
      if (!protectedNodes.has(node.name)) return;
      // CommonMark parses the inner brackets of an Obsidian wikilink as a link.
      if (
        node.name === "Link" &&
        body[node.from - 1] === "[" &&
        body[node.to] === "]" &&
        exact.test(body.slice(node.from + 1, node.to - 1))
      )
        return false;
      scan(node.from);
      cursor = node.to;
      return false;
    },
  });
  scan(body.length);
}

export function readFillNote(text: string) {
  if (!text.includes("{{place-stamp:")) return { tokens: [], needCity: false };
  const properties = frontmatter(text);
  const tokens = scanTokens(text, properties);
  return {
    tokens,
    needCity: tokens.some((t) => t.field === "city"),
    point: tokens.length ? noteCoordinates(properties) : undefined,
  };
}

function scanTokens(text: string, properties: Properties): Token[] {
  const tokens: Token[] = [];
  if (properties) scanProperties(properties, tokens);
  const bodyStart = properties?.body ?? 0;
  if (text.includes("{{place-stamp:", bodyStart))
    scanBody(text.slice(bodyStart), bodyStart, tokens);
  return tokens;
}

export function replacements(
  tokens: Token[],
  names: PlaceNames,
  format = defaultLinkFormat,
) {
  return tokens.flatMap(({ from, to, field, link, full, yaml }) => {
    const name = names[field];
    if (!name) return [];
    let text = link || full ? formatPlaceName(format, name) : name;
    if (link) {
      if (!validPlaceNoteName(name) || unsafeLink.test(text)) return [];
      text = `[[${text}]]`;
    }
    if (yaml) text = JSON.stringify(text);
    else if (!link && !full) text = text.replace(/[\\`*_{}\[\]<>|~]/g, "\\$&");
    return [{ from, to, text }];
  });
}

export type Edit = { from: number; to: number; text: string };

// Explicit place selection can also correct the two named properties in a filled note.
export function placeEdits(
  text: string,
  names: PlaceNames,
  format: string,
  fm = frontmatter(text),
): Edit[] {
  const tokens = scanTokens(text, fm);
  const edits = replacements(tokens, names, format);
  const missing: string[] = [];
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const currentCity = fm?.map?.get("city", true);
  if (
    !names.city &&
    names.country &&
    currentCity &&
    (!isScalar(currentCity) ||
      (currentCity.value &&
        parseToken(String(currentCity.value), 0, 0, true)?.field !== "city"))
  )
    throw new Error(
      "These coordinates resolve only a country. Choose a city to correct this note’s existing place.",
    );
  for (const field of ["city", "country"] as const) {
    const name = names[field];
    if (!name) continue;
    const value = fm?.map?.get(field, true);
    if (!fm?.map?.has(field)) {
      const target = formatPlaceName(format, name);
      if (!validPlaceNoteName(name) || unsafeLink.test(target))
        throw new Error("This name cannot be used as a wikilink.");
      missing.push(field + ": " + JSON.stringify("[[" + target + "]]"));
      continue;
    }
    if (
      !isScalar(value) ||
      !value.range ||
      (value.value !== null && typeof value.value !== "string") ||
      value.type?.startsWith("BLOCK")
    )
      throw new Error("To correct " + field + ", use a text property.");
    const from = fm.start + value.range[0],
      to = fm.start + value.range[1];
    if (tokens.some((token) => token.from === from)) continue;
    const old = String(value.value ?? "");
    const link = !old || /^\[\[.*\]\]$/.test(old);
    const [prefix] = format.split(defaultLinkFormat);
    const suffix = format.slice(
      format.lastIndexOf(defaultLinkFormat) + defaultLinkFormat.length,
    );
    const full =
      format !== defaultLinkFormat &&
      old.startsWith(prefix!) &&
      old.endsWith(suffix);
    const replacement = replacements(
      [{ from, to, link, full, field, yaml: true }],
      names,
      format,
    )[0];
    if (!replacement)
      throw new Error("This name cannot be used as a wikilink.");
    if (from === to && text[from - 1] === ":")
      replacement.text = " " + replacement.text;
    if (from === to && text[to] === "#") replacement.text += " ";
    if (text.slice(from, to) !== replacement.text) edits.push(replacement);
  }
  if (missing.length) {
    const lines = missing.join(newline) + newline;
    edits.push(
      fm
        ? appendProperties(fm, lines)
        : {
            from: 0,
            to: 0,
            text: "---" + newline + lines + "---" + newline,
          },
    );
  }
  return edits.sort((a, b) => a.from - b.from || a.to - b.to);
}
