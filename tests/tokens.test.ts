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
  for (const e of replacements(
    input,
    findTokens(input),
    names,
    format,
  ).reverse())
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

test("a template cannot stamp a location into malformed HTML or a resource URL", () => {
  for (const tag of [
    `<img data-${city}="1" src="http&#58;//example.invalid/daily/${city}">`,
    `<img data-${city}="outer > inner"\n src='http:/example.invalid/${country}'>`,
    `<img data-${city}=stray" src="http:/example.invalid/>/${country}">`,
    `<${city} src='//example.invalid/${country}'>`,
    `<img data-${city}="[label](local)" src="http:/example.invalid/${country}">`,
    `//example.invalid/${city}`,
    `http://[::1]/${city}`,
    `[[nested [label] ${country}]]`,
    `![picture](https://example.invalid/${city})`,
  ]) {
    const text = "Visited " + tag + "\n\nCity: " + city;
    expect(fill(text, { city: "Munich", country: "Germany" })).toBe(
      "Visited " + tag + "\n\nCity: Munich",
    );
  }
  expect(findTokens(`<img data-${city}=1 src='/${city}'>`)).toHaveLength(0);
  expect(
    fill("The code `<img` is literal. " + city, { city: "Munich" }),
  ).toEndWith(" Munich");
});

test("prospective values must stay in text or in their original standalone wikilink", () => {
  const source = `---\ncity: "${city}"\n---\nVisited {{place-stamp:city-full}}.`;
  expect(fill(source, { city: "Munich" }, "www.example.invalid/{{name}}")).toBe(
    '---\ncity: "Munich"\n---\nVisited {{place-stamp:city-full}}.',
  );
  expect(fill(`${city}${link}`, { city: "Bang!" })).toBe(`${city}${link}`);
  expect(
    fill(
      "Visited {{place-stamp:city-full}}.",
      { city: "Munich" },
      "my_places/`{{name}}`",
    ),
  ).toBe("Visited my_places/\\`Munich\\`.");
});

test("path formats allow local folders and suffixes and reject markup, URLs and traversal", () => {
  for (const path of [
    '<img src="https://example.invalid/{{name}}">',
    "https://example.invalid/{{name}}",
    "/{{name}}",
    "../{{name}}",
    "places/../{{name}}",
    "a//{{name}}",
    "C:/{{name}}",
    "{{name}}/",
    "./{{name}}",
    "{{name}}\u0000",
    "a\u2028{{name}}",
    "a|{{name}}",
  ])
    expect(linkFormatError(path)).toBeDefined();
  expect(linkFormatError("Meine Orte/{{name}} (besucht)")).toBeUndefined();
});

test("large prose and unclosed wiki delimiters scan without repeated suffix searches", () => {
  const start = performance.now();
  for (const prefix of ["a".repeat(128_000), "[[".repeat(25_000)]) {
    expect(findTokens(prefix + "\n\n" + city)).toHaveLength(1);
  }
  expect(performance.now() - start).toBeLessThan(1500);
});
