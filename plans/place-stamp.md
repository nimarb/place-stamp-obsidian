# Place Stamp implementation plan

See the [specification and research](../specs/place-stamp.md). The first release should fill city and country tokens in a journal or in an open note on mobile and desktop, using the same embedded name lookup. Use the synced `../dev-obsidian` vault for device testing with disposable notes and a copy of the daily template.

**First desktop acceptance test (Windows PC).** Create a fresh note on the PC with both Place Stamp tokens and run **Fill place placeholders** there. With desktop IP lookup enabled on a connection whose city is known, verify the command obtains a new observation and writes the expected linked city and country from the embedded GeoNames data. Repeat with coarse IP evidence and verify the city token stays available for retry. The existing iPhone-to-desktop map test covers sync separately. The selected provider is GeoJS, with no account or key.

## 1. Verify the platform and IP provider

- [x] Confirmed on 2026-11-28 that Obsidian’s official Maps plugin can capture a location on the iPhone and that the saved point in `pages/map-test.md` syncs and appears in the desktop test map. [Maps source for 0.2.2](https://github.com/obsidianmd/obsidian-maps/blob/0.2.2/src/main.ts) · [Obsidian Maps guide](https://obsidian.md/help/bases/views/map)
- [x] Set up strict TypeScript with stable Bun 1.4.5. Run `bun format` for formatting, `bun run typecheck` for the plugin and tests, `bun test` for the bundle test, and `bun run build` for the browser-targeted CommonJS release file. The Obsidian API stays external. Adopt native `bun lint` when it ships in a stable release. [Project scripts](../package.json)
- [x] Installed and enabled the release in the synced development vault on macOS. On 2026-11-28, desktop Obsidian 1.15.1 prompted for GeoJS permission and filled both wikilinks in `pages/PlaceName desktop test.md`. Verified the saved Markdown against the bundled GeoNames records. Reproduced and fixed Live Preview rejecting frontmatter edits. The command now refreshes the visible Properties widget and schedules a save after the programmatic transaction. Verified immediate visible updates, one-step Undo and Redo, and both resolved values on disk. A reusable `templates/Place Stamp.md` is installed in the development vault.
- [ ] Repeat the live command on a Windows PC and check the result against the user’s expected city. Check a second network and VPN behavior. Coarse or missing city evidence is covered by fixtures.
- [ ] Test native foreground location on real iOS and Android devices when the device provider is implemented. Record permission prompts, timeout and offline behavior.
- [ ] Verify Core Templates insertion, Core Daily Notes creation, and Templater preserve both Place Stamp tokens in quoted properties.

Complete this phase when real mobile location behavior is recorded on both operating systems and at least one supported desktop IP configuration resolves a known city and country. Record cases that only resolve country and whether the initial IP provider is suitable.

## 2. Generate and validate the offline dataset

- [x] Generated and embedded the pinned GeoNames tables with deterministic country groups, attributed data, and source and output digests. Normal builds work offline after dependency installation. [Snapshot details](../data/README.md)
- [x] Implemented same-country IP lookup, a distance cap, and country-only results for coarse observations. The selected country’s city data is decoded on demand.
- [x] Generated Natural Earth country boundaries and added offline lookup for stored Maps coordinates. Covered an enclave, an overseas territory and open water.
- [ ] Measure memory and decode times on real mobile devices.
- [ ] Validate Berlin, Hamburg, Kappeln and Prerow, plus a cross-border pair near Basel or Geneva, an overseas territory, a polygon hole, a sparse region, an open-ocean fix, and antimeridian geometry. Verify Unicode names and misses above the city radius. Write fixture expectations against the pinned snapshot and document where the closest settlement differs from the locality.

Complete this phase when a known device fix and an IP fixture both produce names without a GeoNames web call. Invalid geometry or unsupported coverage must yield an unresolved token. Record bundle size and mobile timings.

## 3. Implement the provider flow and token renderer

- [x] Implemented the GeoJS provider, device-local opt-in, deadline, partial results and error handling. The resolver and renderer can be tested independently of HTTP.
- [x] Implemented **Fill place placeholders** for quoted YAML properties and supported Markdown body contexts. Reparse the live editor after lookup, exclude configured templates, skip completed notes, and apply a single transaction. Fixtures cover concurrent edits, repeated commands, note switches, CRLF, malformed YAML and protected Markdown contexts.
- [ ] Confirm integrated behavior with Core Templates, Core Daily Notes and Templater, and test deletion, unloading and airplane-mode workflows on devices.

Complete this phase when the command produces exact `city: "[[Berlin]]"` and `country: "[[Germany]]"` on a Berlin fixture and preserves unrelated content. A failed or partial lookup leaves usable tokens and supplies a clear notice.

### Additional editor commands, version 0.0.3

- [x] **Choose place…** searches bundled cities offline, shows region and country, and can correct already-filled note properties. Device-local GeoJS permission enables an optional guess.
- [x] **Insert template and fill** selects a template, merges missing properties into the active note, inserts at the cursor and fills supported tokens.
- [x] **Use this note’s coordinates** resolves a saved Maps point offline. Ordinary fill and template insertion also prefer that point.
- [x] Tested all three commands in macOS Obsidian 1.15.1 Live Preview on 2026-11-28. Inserting the Place Stamp template into a note with central Munich coordinates filled Munich and Germany. Choosing Springfield, Illinois corrected both fields. Using the note’s coordinates restored Munich and Germany. Verified the saved Markdown. Windows and iPhone verification of these commands is still pending.
- [x] Version 0.0.4 adds **Set place override**, **Show current override** and **Clear place override**. Store the GeoNames city ID, country code and optional expiry in vault-specific device-local storage. Both fill commands prefer saved note coordinates, then the active override, then GeoJS. “Until tomorrow” expires at the next local midnight.
- [x] Version 0.0.5 adds vault SSID-to-city mappings. Check only when needed, ahead of GeoJS and after note coordinates or a manual override. Cover unavailable, redacted, unrecognized and case-different SSIDs, skipped mobile reads and editor switches in the bundled-command tests.
- [x] Added the requested network mapping through Place Stamp settings in Obsidian 1.15.1 on macOS. Verified the stored Munich GeoNames ID. The live SSID check reported unavailable on this Mac. Positive matches were tested with simulated desktop responses.

### Refactor and verification, version 0.0.6

- [x] Share source selection between Fill, Insert, Choose place and Show current override. Refresh the note and check device state after asynchronous reads. Reuse parsed properties and token positions while the editor buffer is unchanged.
- [x] Preserve selected prose with properties-only templates and expand title, date and time as YAML strings. In macOS Obsidian 1.15.1 Live Preview, inserting a properties-only template over a selected sentence preserved the selection, stored a title containing an apostrophe and filled the Berlin and Germany links from the template’s coordinates. Verified the saved Markdown.
- [x] Serialize vault settings changes and reloads. Test failed writes and retries with pending link format edits and Wi-Fi mapping changes. Verify the development vault’s existing settings survive the upgrade.
- [x] Limit city search to the best 50 matches. Compared all result IDs and their order against version 0.0.5 for 22 queries. The index still lives for one picker session.
- [ ] Verify on physical iPhone and Windows hardware. Automated bundle checks exercise the Windows Wi-Fi path and mobile fallback.

## 4. Add the one-command journal workflow

- [ ] Add journal folder and template settings using normalized vault-relative paths. Save these through Obsidian plugin settings. In the development vault, copy `templates/daily_note.md` and use a test folder for journal creation. The normal journal folder is `journals`.
- [ ] Implement **Open today’s journal**. Capture today in the device’s local timezone once. Open an existing path without lookup. For a new path, validate the template, render the optional date token and available location values, create the file once, then open it. On a path collision, open the winning file. Keep filename, optional date property, and time snapshot consistent if the command crosses midnight.
- [ ] Verify the literal `date` property stays as supplied unless the explicit date token is used. Test offline creation, missing template, preservation of the `location` link, and concurrent same-day commands. Check that `journals/2026-11-22.md` keeps its original content through install, startup, and test journal creation.
- [ ] Create and fill a test journal on the iPhone. Open the synced note on desktop and verify the same linked values appear with zero location calls or rewrites. Repeat with an unresolved token and verify it survives sync until **Fill place placeholders** is explicitly run. Check that IP opt-in stays local to the device where it was enabled.

Complete this phase when one command creates or opens the expected daily note without modifying the template or retrospectively filling existing notes. A failed location lookup still permits journaling and a later explicit retry.

## 5. Verify and package the first release

- [ ] Run Bun tests, type checking, and the production build. Install the packaged `main.js` and `manifest.json` alone in a scratch vault. Verify local lookup after a cold start in airplane mode by supplying a test fix. Check that no network request occurs at install, startup or with a missing token, and that IP requests go only to the disclosed provider after opt-in.
- [ ] Record outcomes on macOS, Windows, Linux, iOS and Android, including the chosen minimum app version where possible. Verify the core workflow on the command palette and mobile toolbar configuration. Record any platform/version gaps before release.
- [ ] Write a short README with the example template setup, source behavior by platform, device-local GeoJS permission, limitations of city-sized estimates, local-development steps, and data attribution. Keep the original example vault as a reference. Package for manual installation first. If publishing, recheck the plugin ID and follow the Obsidian Community directory release procedure. [Submission and release guide](https://docs.obsidian.md/plugins/releasing/submit-plugin) · [Developer policies](https://docs.obsidian.md/community-directory/developer-policies)
