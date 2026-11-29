import { expect, test } from "bun:test";
import { coordinateNames } from "../src/boundaries";
import { createCitySearch } from "../src/geonames";
import { frontmatter, noteCoordinates } from "../src/properties";
import { expandTemplate, insertTemplate } from "../src/templates";
import { placeEdits, type Edit } from "../src/tokens";

function apply(text: string, edits: Edit[]) {
  for (const { from, to, text: value } of [...edits].reverse())
    text = text.slice(0, from) + value + text.slice(to);
  return text;
}

test("offline city search disambiguates same names by region and country", () => {
  const search = createCitySearch();
  for (const region of ["Illinois", "Massachusetts", "Missouri"])
    expect(search("Springfield, " + region)[0]).toMatchObject({
      city: "Springfield",
      region,
      country: "United States",
    });
  expect(search("sao paulo BR")[0]?.city).toBe("São Paulo");
  const broad = search("a");
  expect(broad).toHaveLength(50);
  expect(new Set(broad.map((city) => city.id)).size).toBe(50);
  expect(search("A")).toEqual(broad);
});
test("Maps text, list and numeric formats, invalid ranges and missing property", () => {
  const read = (v: string) =>
    noteCoordinates(frontmatter("---\n" + v + "\n---\n"));
  for (const field of [
    'coordinates: "48.13, 11.57"',
    "coordinates: [48.13, 11.57]",
    'coordinates:\n  - "48.13"\n  - "11.57"',
  ])
    expect(read(field)).toEqual([48.13, 11.57]);
  expect(read("other: x")).toBeUndefined();
  for (const bad of [
    'coordinates: ""',
    "coordinates:",
    "coordinates: [1]",
    "coordinates: [0, false]",
    "coordinates: '91, 0'",
    "coordinates: ' , 12'",
    "coordinates: [0,181]",
  ])
    expect(() => read(bad)).toThrow("latitude");
});
test("boundaries resolve country offline, including enclaves and territories, and skip ocean", () => {
  expect(coordinateNames(48.137, 11.575)).toMatchObject({
    city: "Munich",
    country: "Germany",
  });
  expect(coordinateNames(-29.31, 27.48)).toMatchObject({
    city: "Maseru",
    country: "Lesotho",
  });
  expect(coordinateNames(18.22, -66.59).country).toBe("Puerto Rico");
  expect(coordinateNames(64.2, -100, false)).toEqual({ country: "Canada" });
  expect(coordinateNames(0, 0)).toEqual({});
});
test("manual correction protects comments, properties, prose and country-only conflicts", () => {
  const names = { city: "Munich", country: "Germany" };
  const source =
    '---\r\ncity: # old\r\ncoordinates: "48, 11"\r\n---\r\nWas in Berlin.';
  const result = apply(source, placeEdits(source, names, "location/{{name}}"));
  expect(result).toBe(
    '---\r\ncity: "[[location/Munich]]" # old\r\ncoordinates: "48, 11"\r\ncountry: "[[location/Germany]]"\r\n---\r\nWas in Berlin.',
  );
  expect(() => placeEdits(result, { country: "Canada" }, "{{name}}")).toThrow(
    "only a country",
  );
  expect(
    apply(
      "{{place-stamp:city}}",
      placeEdits("{{place-stamp:city}}", names, "{{name}}"),
    ),
  ).toBe('---\ncity: "[[Munich]]"\ncountry: "[[Germany]]"\n---\nMunich');
});
test("template inserts at selection while preserving existing fields and line endings", () => {
  const note = "---\r\ntags: [original]\r\n---\r\nhello world";
  const source = "---\ntags: [template]\ncoordinates: [1, 2]\n---\ncity";
  expect(
    apply(note, insertTemplate(note, source, note.length - 5, note.length)),
  ).toBe(
    "---\r\ntags: [original]\r\ncoordinates: [ 1, 2 ]\r\n---\r\nhello city",
  );
  expect(
    expandTemplate(
      "{{title}} {{date}} {{time:HH}} {{place-stamp:city}}",
      "Trip",
      (s) => "(" + s + ")",
    ),
  ).toBe("Trip (YYYY-MM-DD) (HH) {{place-stamp:city}}");
});

test("properties-only templates preserve selected body text at the start and middle, even when all fields exist", () => {
  const template = "---\ncategory: journal\n---\n";
  const note = "Selected body";
  for (const from of [0, 3]) {
    expect(apply(note, insertTemplate(note, template, from, note.length))).toBe(
      template + note,
    );
    const existing = template + note;
    expect(
      insertTemplate(
        existing,
        template,
        template.length + from,
        existing.length,
      ),
    ).toEqual([]);
    const added = "---\nextra: yes\n---\n\n";
    expect(
      apply(
        existing,
        insertTemplate(
          existing,
          added,
          template.length + from,
          existing.length,
        ),
      ),
    ).toBe("---\ncategory: journal\nextra: yes\n---\n" + note);
  }
});

test("standard template fields become literal YAML strings in quoted, bare, nested and composite properties", () => {
  const header =
    [
      "---",
      "quoted: '{{title}}' # preserve this comment",
      "bare: {{title}}",
      'mixed: "Visited {{title}} at {{time:HH}}"',
      "sequence: [{{title}}, {{date}}]",
      "nested:",
      "  value: {{time:HH}}",
      'place: "[[{{place-stamp:city}}]]"',
      "# {{title}}",
      "---",
    ].join("\r\n") + "\r\n";
  for (const title of [
    "Bob's trip #2: Munich",
    "true",
    "2026-11-29",
    "a\nnew: key",
    "PlaceStampTemplateVar0Z",
    "",
    '"quoted"',
  ]) {
    const expanded = expandTemplate(
      header + "{{title}} in {{place-stamp:city}}",
      title,
      (fmt) => (fmt === "HH" ? "08" : "2026-11-29"),
    );
    const fm = frontmatter(expanded)!;
    expect(fm.doc.toJS()).toEqual({
      quoted: title,
      bare: title,
      mixed: "Visited " + title + " at 08",
      sequence: [title, "2026-11-29"],
      nested: { value: "08" },
      place: "[[{{place-stamp:city}}]]",
    });
    expect(expanded.slice(fm.body)).toBe(title + " in {{place-stamp:city}}");
    expect(expanded.slice(0, fm.body)).toContain("# {{title}}\r\n");
    expect(expanded).toContain("# preserve this comment");
  }
});

test("property insertion preserves root indentation, YAML document ends and CRLF", () => {
  const names = { city: "Munich", country: "Germany" };
  for (const newline of ["\n", "\r\n"]) {
    for (const indent of ["", "  "]) {
      for (const end of ["", "... # YAML end" + newline]) {
        const note =
          [
            "---",
            "# comment",
            indent + "title: Trip",
            indent + "city: old",
          ].join(newline) +
          newline +
          end +
          "---" +
          newline +
          "My journal.";
        const chosen = apply(
          note,
          placeEdits(note, names, "location/{{name}}"),
        );
        expect(frontmatter(chosen)?.doc.toJS()).toEqual({
          title: "Trip",
          city: "Munich",
          country: "[[location/Germany]]",
        });
        expect(chosen).toContain(
          indent + 'country: "[[location/Germany]]"' + newline + end + "---",
        );
        const template = "---\nnewKey:\n  - one\n  - two\n...\n---\n";
        const inserted = apply(
          note,
          insertTemplate(note, template, note.length, note.length),
        );
        expect(frontmatter(inserted)?.doc.toJS()).toEqual({
          title: "Trip",
          city: "old",
          newKey: ["one", "two"],
        });
        expect(inserted).toContain(newline + indent + "newKey:");
        expect(inserted).toEndWith(end + "---" + newline + "My journal.");
      }
    }
  }
});
