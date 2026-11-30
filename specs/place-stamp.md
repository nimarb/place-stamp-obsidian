# Place Stamp specification

Research and design as of 2026-11-27. See the [implementation plan](../plans/place-stamp.md).

## What Place Stamp does

Place Stamp resolves a device’s current place once, then replaces `{{place-stamp:city}}` and `{{place-stamp:country}}` in an Obsidian note with names from an embedded GeoNames snapshot. The resulting values are ordinary Markdown and YAML. They stay as written when the note is reopened, synced, or edited on another device.

The primary workflow is a daily journal on iOS, Android, or desktop. The current command uses GeoJS. Native mobile location is planned. Desktop uses an opt-in IP lookup. Both use the same local name data. IP reflects the network’s apparent location and can be wrong, especially behind a VPN, relay, or mobile carrier. Desktop can also match connected external monitor serials or DNS search suffixes against ordered rules in vault settings. [Obsidian’s mobile release](https://obsidian.md/changelog/2026-01-12-mobile-v1.11.4/) · [Obsidian Maps platform handling](https://github.com/obsidianmd/obsidian-maps/blob/0.2.2/src/map-view.ts#L202-L206) · [MaxMind on IP accuracy](https://dev.maxmind.com/geoip/geolite2-free-geolocation-data/#understanding-ip-geolocation)

## Template and journal workflow

The synced development vault is `../dev-obsidian` relative to the project root. Its example template and journal both keep `city` and `country` as quoted wikilinks. Opt in by replacing the two lines in a copy of the template. [Example template](../../dev-obsidian/templates/daily_note.md) · [Example journal](../../dev-obsidian/journals/2026-11-22.md)

```yaml
city: "[[{{place-stamp:city}}]]"
country: "[[{{place-stamp:country}}]]"
```

A fix near central Berlin produces these values.

```yaml
city: "[[Berlin]]"
country: "[[Germany]]"
```

The separate `location` property holds a venue. The template’s current literal `date`, ratings, blank fields, and journal body carry through. This retains the existing property names and link values for links and any downstream Bases. Obsidian requires YAML quotes around internal links in text properties. [Obsidian Properties](https://obsidian.md/help/properties#Text)

| Entry point | Behavior |
| --- | --- |
| **Set place override**, **Show current override**, **Clear place override** | Manage the remembered city for this vault on this device. Save until the next local midnight or until cleared. Fill prefers note coordinates, then this override, then the first matching place rule, then GeoJS. |
| **Choose place…** | Search bundled GeoNames cities by name with region and country. When permitted, offer the GeoJS guess. An explicit selection corrects the active note’s city and country properties and fills remaining tokens. |
| **Use this note’s coordinates** | Resolve a Maps text or list property offline. Explicit use can correct filled properties. Ordinary fill and template insertion also prefer a saved point. |
| **Insert template and fill** | Pick a Markdown template from the configured folder, preserve existing properties, insert the body at the selection and fill the note. A failed location lookup leaves the template inserted. |
| **Place Stamp: Open today’s journal** (planned) | Configure a vault-relative template and journal folder, for example `templates/daily_note.md` and `journals`. Snapshot the device-local date at invocation. Open `<folder>/YYYY-MM-DD.md` if it exists. Otherwise read the template, resolve its place tokens, and create the journal in one write. Create it with unresolved tokens intact if a location is unavailable. |
| **Place Stamp: Fill place placeholders** | Run in an editable Markdown note after a template is inserted or to retry unresolved tokens. Works with Core Templates, Core Daily Notes, Templater, and handwritten Markdown. The configured template file is excluded from this command. A note without supported tokens causes no lookup or write. |

The journal command also accepts `date: "{{date}}"` as an optional top-level property and renders `date: YYYY-MM-DD` using the same date as the filename. Other template syntax is left literal by that command. Use the editor command after Core Templates or Templater has completed when other variables or scripts are needed. Core Templates documents `title`, `date`, and `time`, and the public API exposes no registration method for third-party template variables. Verify that the core commands copy the Place Stamp tokens through on supported versions. [Core Templates](https://obsidian.md/help/plugins/templates) · [Daily Notes](https://obsidian.md/help/plugins/daily-notes) · [Obsidian public API](https://github.com/obsidianmd/obsidian-api/blob/master/obsidian.d.ts) · [Templater file creation](https://github.com/SilentVoid13/Templater/blob/master/docs/src/settings.md#file-creation)

Place Stamp controls when it creates a journal. A generic vault listener also sees files during startup and can see notes arriving through sync. Public events don’t carry a local-user creation marker. Templater can also populate a file asynchronously after creation. The explicit commands avoid treating those events as permission to stamp today’s location. [Obsidian load-time guide](https://docs.obsidian.md/plugins/guides/load-time) · [Templater’s event handler](https://github.com/SilentVoid13/Templater/blob/master/src/handlers/EventHandler.ts)

### Token contract

The vault’s **Place link format** setting defaults to `{{name}}`. Linked city and country tokens use this format for their target. Plain `city` and `country` tokens use the name. Plain `city-full` and `country-full` tokens insert the literal expanded format, including any folder or suffix. A wrapped full token creates one wikilink. The settings preview uses Munich as its sample name.

- Tokens are case-sensitive and namespaced. A quoted top-level YAML string supports either the exact token, such as `city: "{{place-stamp:city}}"`, or an entire wikilink wrapper. Plain body text and a standalone `[[{{place-stamp:city}}]]` wikilink are supported. A token in a code block, inline code, comment, URL, or an escaped literal is ignored.
- Resolve all requested fields from one observation. Apply every supported occurrence with a value. Preserve unknown tokens, manually filled properties, and tokens whose value is unavailable. Report partial results once. Repeat runs are no-ops after all tokens have been filled.
- Replace only the identified spans. Split the frontmatter at its opening and closing delimiter lines with offsets into the current editor buffer. Validate it and use source ranges to replace each place scalar with a properly escaped double-quoted string. This preserves comments, neighboring values and property order. A malformed or ambiguous frontmatter block fails without mutation. Escape Markdown text and leave a wikilink token unresolved if its target name would have special link meaning. Place Stamp uses labels as link targets and creates no place pages. [Obsidian public API](https://github.com/obsidianmd/obsidian-api/blob/master/obsidian.d.ts)
- For an editor command, capture the target note and editor, then revalidate after the async lookup. Parse the current buffer and apply a single `Editor.transaction` without an intervening await. If the target changed, abort with a notice. The journal command checks the destination again before `Vault.create`, and if it loses a same-path creation race, opens the existing note. It never overwrites it. Cross-device simultaneous creation is still subject to the sync tool’s conflict behavior. [Obsidian Editor guide](https://docs.obsidian.md/Plugins/Editor/Editor) · [Vault API guide](https://docs.obsidian.md/Plugins/Vault)

## Location providers

Keep location acquisition separate from reverse geocoding. Each provider returns validated evidence or a typed failure. The resolver accepts device coordinates with accuracy in meters and fix time, or provider-supplied country code and optional city GeoNames ID, IP coordinates, and accuracy radius. IP mode can return country alone. The renderer consumes only resolved labels and a status. Add a new adapter by normalizing its response to the same evidence contract.

| Provider | Design |
| --- | --- |
| Device location | Use a foreground `navigator.geolocation.getCurrentPosition` on iOS and Android, with runtime availability checks. Start with `enableHighAccuracy: false`, `maximumAge: 0`, and a 7-second app-level deadline. Reject invalid or stale fixes. Obsidian 1.11.4 is the documented public mobile milestone. Ask on the first deliberate attempt, and handle denial, disabled services, inaccurate fixes and timeout. A deadline also covers a pending permission prompt. Obsidian’s official Maps plugin 0.2.2 uses this API for its mobile clipboard command and can serve as a permission test. [Obsidian release](https://obsidian.md/changelog/2026-01-12-mobile-v1.11.4/) · [Obsidian Maps implementation](https://github.com/obsidianmd/obsidian-maps/blob/0.2.2/src/main.ts) · [W3C Geolocation API](https://www.w3.org/TR/geolocation/#timeout-member) |
| IP location (implemented) | **GeoJS** provides an account-free self-lookup at `https://get.geojs.io/v1/ip/geo.json`. The adapter uses Obsidian’s `requestUrl`, a four-second deadline, validated country code and optional city evidence. The one-time opt-in is device-local. [GeoJS fields](https://www.geojs.io/docs/v1/endpoints/geo/) · [Obsidian HTTP API](https://docs.obsidian.md/Reference/TypeScript%20API/requestUrl) |

When local sources miss and IP lookup is allowed, the desktop command requests one GeoJS estimate. GeoJS sees the public egress IP. The plugin keeps the response in memory for that invocation and writes resolved names into the note. The user can revoke permission in Place Stamp settings. Timeout, network error, HTTP failure or insufficient evidence leave unresolved tokens available for retry. [GeoJS privacy](https://www.geojs.io/privacy/) · [Service terms](https://www.geojs.io/tos/)

## Embedded reverse geocoding

**Ship `cities5000` and `countryInfo.txt`.** Store GeoNames ID, primary Unicode name, WGS84 coordinates rounded to five decimal places, and country code. Keep GeoNames class `P` records with `PPL`, `PPLC`, `PPLG`, or `PPLA` through `PPLA5`; the data conversion excludes sections of cities and historical or abandoned seats. Use GeoNames’ `countryInfo.txt` names by code. The default labels are the GeoNames primary city label and country name from the snapshot, preserving diacritics and script. Stable localized aliases can be added separately if needed. [GeoNames dump schema](https://download.geonames.org/export/dump/readme.txt) · [Feature codes](https://www.geonames.org/export/codes.html)

### Data size and coverage check

The GeoNames extracts group places by population and administrative importance. `cities5000` targets places over 5,000 inhabitants plus first-order administrative seats. `cities15000` targets places over 15,000 plus capitals. Both include exceptions to their numeric thresholds. [GeoNames extract descriptions](https://download.geonames.org/export/dump/readme.txt)

Downloaded four public extracts and the country table on 2026-11-27. The table shows upstream and retained row counts. Sizes are for the filtered rows projected to `[id, name, latE5, lonE5, countryCode]`, serialized in UTF-8 compact JSON, gzip-compressed, then base64-encoded. The coverage check is a same-country Haversine scan over the measured extract, using sample coordinates in the named places. This measures sample lookups and payload sizes before implementation or device profiling. [GeoNames download directory](https://download.geonames.org/export/dump/)

| Extract | Rows kept / upstream | Approx. embedded city payload | Kappeln `54.661, 9.932` | Prerow `54.4454, 12.567` |
| --- | ---: | ---: | --- | --- |
| `cities15000` | 31,713 / 34,248 | 0.72 MiB | Eckernförde, 22.2 km | Ribnitz-Damgarten, 23.7 km |
| `cities5000` | 64,486 / 70,119 | 1.43 MiB | Kappeln, 0.1 km | Barth, 13.7 km |
| `cities1000` | 161,748 / 172,108 | 3.44 MiB | Kappeln, 0.1 km | Ostseebad Prerow, 0.6 km |
| `cities500` | 225,748 / 237,408 | 4.72 MiB | Kappeln, 0.1 km | Ostseebad Prerow, 0.6 km |

All four found Berlin and Hamburg at their published center points. `cities5000` improves coverage in the journal’s travel region while keeping room for country boundaries. `city` describes the nearest included settlement within a distance cap. Small towns, suburbs, and municipal boundaries are below the fidelity of this dataset.

### Country and city rules

1. **Device coordinates.** Determine country by point-in-polygon using the public-domain Natural Earth 1:50m admin-0 map units, mapped via `ISO_A2_EH` to GeoNames codes. A city point alone can assign the wrong country near borders. Bounding boxes narrow the polygon candidates. Handle multipolygons, holes, and antimeridian coordinates. With no unambiguous mapped country, leave both fields unresolved. Map units improve territory coverage compared with sovereign-state polygons. The pinned v5.1.1 file had codes for 247 of the 252 GeoNames country rows before mapping exceptions. Simplified coastlines, disputed borders, and tiny omitted islands can still produce ambiguous or missing results. [Natural Earth map units](https://www.naturalearthdata.com/downloads/50m-cultural-vectors/50m-admin-0-details/) · [Pinned geometry](https://github.com/nvkelso/natural-earth-vector/blob/v5.1.1/geojson/ne_50m_admin_0_map_units.geojson) · [Terms of use](https://www.naturalearthdata.com/about/terms-of-use/)
2. **Device city.** Search only cities in the resolved country, using Haversine distance and GeoNames ID as the tie-breaker. Start with a same-country linear scan. Use a provisional 25 km center-distance cap and require reported device accuracy of 10 km or better for city. Country can still resolve from a coarser fix up to 50 km reported accuracy. Calibrate these thresholds in the platform spike. [GeoNames nearby populated places](https://www.geonames.org/export/web-services.html#findNearbyPlace Stamp)
3. **IP result (implemented).** Use a recognized GeoJS country code for the local country label. For a city, require a reported city, valid coordinates and an accuracy radius above zero and at most 50 km. Within the same country, consider cities at most 25 km away. Prefer a matching primary name, then the nearest candidate, with the lowest ID breaking equal-distance ties. A coarse observation yields only the country. [Implementation](../src/geonames.ts)

### Packaging and provenance

- Generate a compact gzip payload per table, embed it in `main.js`, and decode the city and geometry tables lazily when needed. The measured 50m geometry-only projection plus the `cities5000` payload was about 2.48 MiB before plugin code. Start with the simple format and a 3 MiB `main.js` target. Profile startup, first decode, lookup, and memory on real mobile hardware before choosing a more compact format. Obsidian’s community installer downloads `main.js`, `manifest.json`, and optionally `styles.css`. [Submit your plugin](https://docs.obsidian.md/plugins/releasing/submit-plugin) · [Optimize plugin load time](https://docs.obsidian.md/plugins/guides/load-time)
- Record source URLs, download date, upstream digests, filter/schema version, and generated digests. Keep the generated snapshot available to normal offline builds. Refresh the snapshot through the build script and review coverage and size changes before releasing. The measured inputs include `cities5000.zip` SHA-256 `6a28a2cadbb4b74f4bd415b56c248c43c52154f81d1c4fcdcd78c8596aefa211`, `countryInfo.txt` `79f8f59ea01cbb40438bf1856dd6c2ff201f03f8fc72d0530b2646aaf603ef04`, and the v5.1.1 map units `b8d421aca6e9e08e8cdf09cc26af111cc3e0deba4fe915611d58ade71e8a4db0`.
- Attribute GeoNames, link CC BY 4.0, and describe the field projection, filtering, rounding, and compression in the README and data notices. Credit Natural Earth with the boundary version. Keep the plugin code license separate from its data notices. [GeoNames license statement](https://download.geonames.org/export/dump/readme.txt) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) · [Natural Earth terms](https://www.naturalearthdata.com/about/terms-of-use/)

## Compatibility and open checks

The project uses strict TypeScript and stable Bun for dependency installation, formatting, type-checking, tests, and bundling. Native linting is deferred until it reaches stable Bun. Build a single browser-targeted CommonJS file and let Obsidian supply its API. Verify that bundle in desktop and mobile Obsidian. See the [tooling comparison](tooling-options.md). The manifest sets display name `Place Stamp`, ID `place-stamp`, `minAppVersion: "1.15.0"`, and `isDesktopOnly: false`. Use Obsidian and browser APIs on all platforms. Desktop rule detection uses bounded native queries for configured categories. Confirm real-device permissions and offline fix behavior, GeoJS results on additional desktop connections, positive city hit rate for representative desktop connections, Core Templates token passthrough, and mobile bundle cost. The community index had no exact `Place Stamp` match during research. Recheck the ID before any submission. [Sample plugin](https://github.com/obsidianmd/obsidian-sample-plugin) · [Mobile compatibility](https://docs.obsidian.md/Plugins/Getting%20started/Mobile%20development) · [Published plugin index](https://github.com/obsidianmd/obsidian-releases/blob/master/community-plugins.json)
