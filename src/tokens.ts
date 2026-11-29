import { validPlaceNoteName } from "./chosen-place";
import { parser } from "@lezer/markdown";
import { isScalar } from "yaml";
import {
  appendProperties,
  frontmatter,
  frontmatterRegion,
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
function validPath(path: string) {
  return path.split("/").every(validPlaceNoteName);
}
const exact = /^\{\{place-stamp:(city|country)(-full)?\}\}$/;

export function linkFormatError(format: string): string | undefined {
  if (!format.includes(defaultLinkFormat))
    return "Include {{name}} in the format.";
  if (!validPath(formatPlaceName(format, "Place")))
    return "Use a vault-relative note path, like locations/{{name}}. Each folder and note name must be a valid filename.";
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

type Span = { from: number; to: number; wiki?: boolean };

// HTML5 accepts tag/attribute syntax that CommonMark treats as ordinary text.
// A tag can span Markdown nodes or contain '>' inside a quoted attribute.
function* rawTags(body: string, code: Span[]): Generator<Span> {
  const open = /<(?=[a-z!?]|\/[a-z{]|\{\{place-stamp:)/gi;
  // Quotes delimit an attribute value only after '='. A stray quote in an
  // unquoted value stays in that value, as it does in an HTML renderer.
  const tagName = /[^\t\n\f\r />]*/y;
  const attribute =
    /[\t\n\f\r /]+|[^\t\n\f\r />][^\t\n\f\r />=]*(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"[^"]*(?:"|$)|'[^']*(?:'|$)|[^\t\n\f\r >]+))?/y;
  let i = 0,
    match: RegExpExecArray | null;
  while ((match = open.exec(body))) {
    const from = match.index;
    while (i < code.length && code[i]!.to <= from) i++;
    if (code[i] && code[i]!.from <= from) {
      open.lastIndex = code[i]!.to;
      continue;
    }
    tagName.lastIndex = from + (body[from + 1] === "/" ? 2 : 1);
    tagName.exec(body);
    let end = tagName.lastIndex;
    attribute.lastIndex = end;
    while (attribute.exec(body)) end = attribute.lastIndex;
    open.lastIndex = Math.min(end + 1, body.length);
    yield { from, to: open.lastIndex };
  }
}

function* markdownGaps(body: string): Generator<Span> {
  const markdown: Span[] = [],
    code: Span[] = [];
  parser.parse(body).iterate({
    enter(node) {
      if (!protectedNodes.has(node.name)) return;
      // CommonMark sees the inner brackets of a wikilink as a Markdown link.
      if (!(
        node.name === "Link" &&
        body[node.from - 1] === "[" &&
        body[node.to] === "]"
      )) {
        const span = { from: node.from, to: node.to };
        markdown.push(span);
        if (["FencedCode", "CodeBlock", "InlineCode"].includes(node.name))
          code.push(span);
      }
      return false;
    },
  });

  // Both inputs are ordered. Merge them so a tag can cross a Markdown node
  // or contain strings that look like wikilinks, comments or URLs.
  const tags = rawTags(body, code);
  let tag = tags.next().value,
    i = 0,
    pos = 0;
  while (pos < body.length) {
    const node = markdown[i];
    const block = tag && (!node || tag.from <= node.from) ? tag : node;
    const end = block?.from ?? body.length;
    if (pos < end) yield { from: pos, to: end };
    if (!block) break;
    pos = Math.max(pos, block.to);
    if (block === tag) tag = tags.next().value;
    else i++;
  }
}

function* visibleBody(body: string): Generator<Span> {
  // Search for delimiters, never a variable-length URL scheme at every letter.
  const marker = /%%|\/\/|www\.|!?\[\[/gi;
  const urlEnd = /[\s<>]/g,
    wikiEnd = /\]\]|\n/g;
  let skipTo = 0,
    comment = false;
  for (const gap of markdownGaps(body)) {
    const start = Math.max(skipTo, gap.from);
    if (start >= gap.to) continue;
    const text = body.slice(start, gap.to);
    let plain = start,
      match: RegExpExecArray | null;
    marker.lastIndex = 0;
    while ((match = marker.exec(text))) {
      const from = start + match.index,
        kind = match[0];
      if (kind === "%%") {
        if (escaped(body, from)) continue;
      } else if (comment) continue;
      if (!comment && plain < from) yield { from: plain, to: from };
      skipTo = from + kind.length;
      if (kind === "%%") comment = !comment;
      else if (kind.endsWith("[[")) {
        wikiEnd.lastIndex = skipTo;
        const end = wikiEnd.exec(body);
        skipTo = end?.index ?? body.length;
        if (end?.[0] === "]]") {
          skipTo += 2;
          if (kind === "[[" && skipTo <= gap.to)
            yield { from, to: skipTo, wiki: true };
        }
      } else {
        // A URL may cross a Markdown node, for example a bracketed IPv6 host.
        urlEnd.lastIndex = skipTo;
        skipTo = urlEnd.exec(body)?.index ?? body.length;
      }
      plain = skipTo;
      marker.lastIndex = skipTo - start;
    }
    if (!comment && plain < gap.to) yield { from: plain, to: gap.to };
  }
}

function escaped(text: string, pos: number) {
  let i = pos;
  while (i > 0 && text[i - 1] === "\\") i--;
  return (pos - i) % 2 !== 0;
}

function scanBody(body: string, offset: number, tokens: Token[]) {
  const pattern = /\{\{place-stamp:(?:city|country)(?:-full)?\}\}/g;
  for (const span of visibleBody(body)) {
    const raw = body.slice(span.from, span.to);
    const add = (value: string, start: number) => {
      if (escaped(body, start)) return;
      const token = parseToken(
        value,
        offset + start,
        offset + start + value.length,
        false,
      );
      if (token) tokens.push(token);
    };
    if (span.wiki) add(raw, span.from);
    else
      for (const match of raw.matchAll(pattern))
        add(match[0], span.from + match.index!);
  }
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

function tokenReplacement(token: Token, names: PlaceNames, format: string) {
  const { from, to, field, link, full, yaml } = token;
  const name = names[field];
  if (!name) return;
  let text = link || full ? formatPlaceName(format, name) : name;
  if (link) {
    if (!validPlaceNoteName(name) || !validPath(text)) return;
    text = `[[${text}]]`;
  }
  if (yaml) text = JSON.stringify(text);
  else if (!link) {
    // An underscore between letters is literal in Markdown (e.g. my_locations).
    text = text.replace(
      /[\\`*_{}\[\]<>|~]|&(?=#?\w+;)/gu,
      (c, index: number) =>
        c === "_" &&
        /[\p{L}\p{N}]/u.test(text.charAt(index - 1)) &&
        /[\p{L}\p{N}]/u.test(text.charAt(index + 1))
          ? c
          : "\\" + c,
    );
  }
  return { from, to, text };
}

export function replacements(
  source: string,
  tokens: Token[],
  names: PlaceNames,
  format = defaultLinkFormat,
): Edit[] {
  if (linkFormatError(format)) throw new Error("Invalid place note path.");
  const properties: Edit[] = [],
    body: Edit[] = [],
    spans: Span[] = [];
  let pos = 0,
    length = 0;
  const parts: string[] = [];
  for (const token of tokens) {
    const edit = tokenReplacement(token, names, format);
    if (!edit) continue;
    if (token.yaml) {
      properties.push(edit);
      continue;
    }
    if (!body.length) pos = frontmatterRegion(source)?.body ?? 0;
    parts.push(source.slice(pos, edit.from), edit.text);
    length += edit.from - pos;
    spans.push({
      from: length,
      to: length + edit.text.length,
      wiki: token.link,
    });
    length += edit.text.length;
    pos = edit.to;
    body.push(edit);
  }
  if (!body.length) return properties;
  parts.push(source.slice(pos));
  // Validate the final Markdown too. Multiple substitutions together can create
  // a resource that was absent in the source. Keep body edits atomic in that case.
  let i = 0;
  for (const safe of visibleBody(parts.join(""))) {
    while (i < spans.length && spans[i]!.from < safe.to) {
      const edit = spans[i]!;
      if (
        edit.from < safe.from ||
        edit.to > safe.to ||
        !!edit.wiki !== !!safe.wiki ||
        (edit.wiki && (edit.from !== safe.from || edit.to !== safe.to))
      )
        return properties;
      i++;
    }
  }
  return i === spans.length ? properties.concat(body) : properties;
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
  const edits = replacements(text, tokens, names, format);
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
      if (!validPlaceNoteName(name) || !validPath(target))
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
    const replacement = tokenReplacement(
      { from, to, link, full, field, yaml: true },
      names,
      format,
    );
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
