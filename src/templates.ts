import { isScalar, visit } from "yaml";
import {
  appendProperties,
  frontmatter,
  frontmatterRegion,
  parseProperties,
} from "./properties";
import type { Edit } from "./tokens";

export function expandTemplate(
  source: string,
  title: string,
  dateFormat: (format: string) => string,
) {
  const pattern = /\{\{(title|date|time)(?::([^{}]+))?\}\}/g;
  const expand = (token: string, key: string, format?: string) =>
    key === "title"
      ? format
        ? token
        : title
      : dateFormat(format ?? (key === "date" ? "YYYY-MM-DD" : "HH:mm"));
  const header = frontmatterRegion(source);
  if (!header) return source.replace(pattern, expand);
  const body = source.slice(header.body).replace(pattern, expand);
  const matches = Array.from(header.source.matchAll(pattern));
  if (!matches.length) return source.slice(0, header.body) + body;

  // Stand-ins also let bare {{title}} parse as a scalar before its literal value is known.
  const values = matches.map(([token, key, format]) =>
    expand(token, key!, format),
  );
  let prefix = "PlaceStampTemplateVar";
  while ([header.source, ...values].some((v) => v.includes(prefix)))
    prefix += "X";
  let index = 0;
  const masked = header.source.replace(pattern, () => prefix + index++ + "Z");
  const marker = new RegExp(prefix + "(\\d+)Z", "g");
  const { doc } = parseProperties(masked);
  visit(doc, {
    Scalar(_, node) {
      if (typeof node.value !== "string" || !node.value.includes(prefix))
        return;
      node.value = node.value.replace(marker, (_, i) => values[Number(i)]!);
      node.type = "QUOTE_DOUBLE";
    },
  });
  // Comments and other YAML syntax keep the original template spelling.
  const yaml = doc
    .toString({ lineWidth: 0 })
    .replace(marker, (_, i) => matches[Number(i)]![0]);
  const newline = source.slice(0, header.start).endsWith("\r\n")
    ? "\r\n"
    : "\n";
  return (
    source.slice(0, header.start) +
    yaml.replace(/\n/g, newline) +
    source.slice(header.end, header.body) +
    body
  );
}
export function insertTemplate(
  note: string,
  template: string,
  from: number,
  to: number,
): Edit[] {
  const target = frontmatter(note),
    source = frontmatter(template);
  const newline = note.includes("\r\n") ? "\r\n" : "\n";
  const normalize = (s: string) => s.replace(/\r?\n/g, newline);
  if (target && from < target.body && from !== to)
    throw new Error("Select text in the note body to insert a template.");
  if (target) {
    from = Math.max(from, target.body);
    to = Math.max(to, target.body);
  }
  let body = normalize(template.slice(source?.body ?? 0));
  if (source && from !== to && !body.trim()) body = "";
  if (
    body &&
    target &&
    from === target.body &&
    !note.slice(0, from).endsWith("\n")
  )
    body = newline + body;
  const edits: Edit[] = [];
  if (source && !target) {
    let header = normalize(template.slice(0, source.body));
    if (!header.endsWith(newline)) header += newline;
    if (from === 0 && body) body = header + body;
    else edits.push({ from: 0, to: 0, text: header });
  } else if (source?.map && target) {
    const copy = source.doc.clone();
    const map = copy.contents as typeof source.map;
    map.items = map.items.filter(
      (pair) => !isScalar(pair.key) || !target.map?.has(pair.key.value),
    );
    if (map.items.length) {
      map.flow = false;
      if (copy.directives) copy.directives.docEnd = false;
      copy.toJS(); // Reject aliases whose anchors were removed with an existing property.
      edits.push(appendProperties(target, normalize(copy.toString())));
    }
  }
  if (body) edits.push({ from, to, text: body });
  return edits;
}
