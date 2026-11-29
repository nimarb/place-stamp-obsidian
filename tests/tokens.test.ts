import { expect, test } from "bun:test";
import {
  defaultLinkFormat,
  readFillNote,
  formatPlaceName,
  linkFormatError,
  replacements,
} from "../src/tokens";
import type { PlaceNames } from "../src/geonames";
const findTokens = (text: string) => readFillNote(text).tokens;
const city = "{{place-stamp:city}}",
  country = "{{place-stamp:country}}";
const link = `[[${city}]]`;
function fill(input: string, names: PlaceNames, format = defaultLinkFormat) {
  let text = input;
  for (const e of replacements(findTokens(input), names, format).reverse())
    text = text.slice(0, e.from) + e.text + text.slice(e.to);
  return text;
}

test("fills exact YAML scalars, body tokens and standalone wikilinks, preserving CRLF", () => {
  const text = [
    "---",
    `city: "${link}" # comment`,
    `country: '${country}'`,
    'location: "[[Venue]]"',
    `other: "example ${city}"`,
    "---",
    `From ${city} to ${link} in ${country}.`,
  ].join("\r\n");
  const result = fill(text, { city: "Berlin", country: "Germany" });
  expect(result).toBe(
    [
      "---",
      'city: "[[Berlin]]" # comment',
      'country: "Germany"',
      'location: "[[Venue]]"',
      `other: "example ${city}"`,
      "---",
      "From Berlin to [[Berlin]] in Germany.",
    ].join("\r\n"),
  );
  expect(findTokens(result)).toHaveLength(0);
});
test("ignores examples, links, URLs, comments and escaped tokens", () => {
  const literal = [
    "```md",
    city,
    "```",
    "",
    "    " + city,
    "",
    "`" + city + "`",
    `[label](https://example.org/${city})`,
    `www.example.org/${city}`,
    `[[Example|${city}]]`,
    `!${link}`,
    "\\" + city,
    `<!-- ${city} -->`,
    `%% a comment\n${city}\n%%`,
    "{{place-stamp:state}}",
  ].join("\n");
  expect(fill(literal + "\n\n" + city, { city: "Berlin" })).toBe(
    literal + "\n\nBerlin",
  );
});
test("partial lookup and invalid YAML preserve unresolved values", () => {
  expect(fill(city + " " + country, { country: "France" })).toBe(
    city + " France",
  );
  expect(fill(link, { city: "A|B" })).toBe(link);
  expect(() => findTokens("---\na: [\n---\n" + city)).toThrow("YAML");
  expect(() => findTokens("---\na: x\n" + city)).toThrow("Close");
  expect(findTokens("already filled")).toHaveLength(0);
});

test("links use the vault format and bare -full tokens insert its literal expansion", () => {
  const body =
    "Visited {{place-stamp:city}}. Full: {{place-stamp:city-full}}. Links: [[{{place-stamp:city}}]], [[{{place-stamp:city-full}}]].";
  const yaml =
    '---\ncountry: "[[{{place-stamp:country}}]]"\nfull: "{{place-stamp:country-full}}"\nplain: "{{place-stamp:country}}"\n---\n';
  const names = { city: "Munich", country: "Germany" };
  const format = "my_locations/{{name}} (place)";
  expect(fill(yaml + body, names, format)).toBe(
    '---\ncountry: "[[my_locations/Germany (place)]]"\nfull: "my_locations/Germany (place)"\nplain: "Germany"\n---\n' +
      "Visited Munich. Full: my_locations/Munich (place). Links: [[my_locations/Munich (place)]], [[my_locations/Munich (place)]].",
  );
  expect(fill("Visited {{place-stamp:city-full}}", names)).toBe(
    "Visited Munich",
  );
  expect(fill(body, { country: "Germany" }, format)).toBe(body);
  const ignored =
    "`{{place-stamp:city-full}}` %%[[{{place-stamp:country-full}}]]%% {{place-stamp:city-raw}}";
  expect(fill(ignored, names, format)).toBe(ignored);
});

test("format validation and previews use the same literal name substitution as notes", () => {
  expect(linkFormatError("location/")).toBeDefined();
  expect(linkFormatError("[[{{name}}]]")).toBeDefined();
  expect(linkFormatError("location/{{name}}")).toBeUndefined();
  expect(formatPlaceName("a/{{name}}/{{name}}", "A$&B")).toBe("a/A$&B/A$&B");
});

test("a URL touching the comment delimiter keeps later visible and hidden tokens separate", () => {
  const source =
    "%%See https://example.com%%\nVisited " +
    city +
    ".\n%% internal " +
    city +
    " %%";
  expect(fill(source, { city: "Berlin" })).toBe(
    "%%See https://example.com%%\nVisited Berlin.\n%% internal " + city + " %%",
  );
});

test("a place name cannot add folders to a link but fills ordinary text", () => {
  const name = "Reichenbach/Vogtland";
  const input = city + " " + link + " [[{{place-stamp:city-full}}]]";
  expect(fill(input, { city: name }, "location/{{name}}")).toBe(
    name + " " + link + " [[{{place-stamp:city-full}}]]",
  );
  expect(fill(link, { city: "Munich" }, "location/{{name}}")).toBe(
    "[[location/Munich]]",
  );
});
