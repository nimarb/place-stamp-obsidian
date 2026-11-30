# Place Stamp Obsidian Plugin

Add your current location to your Obsidian note. For example, track your location on your daily note.

## How it works

### Getting your location

First, the plugin acquires your location. This happens through either:

1. Using your saved location
2. Using the location you mapped to your WiFI SSID
3. Inserting coordinates on mobile through the Obsidian Maps plugin
4. Or guesstimating your current location through your public IP address via [GeoJS](https://geojs.io)

If this only returns your coordinates, we convert the coordinates into a city/country name using a bundled [GeoNames](https://geonames.org) database.

### Replacing strings with your location

Knowing your location, we can now fill in template strings.

In the settings, you can set your link path, default is `{{name}}`. You can set it for example to `location/{{name}}` so that notes in your `location` folder are linked.

Lets assume that we set the path to `location/{{name}}` for this example and that we are in Munich:

Then, PlaceStamp replaces:
* `{{place-stamp:city}}` with `Munich`
* `[[{{place-stamp:city}}]]` with `[[Munich]]`
* `[[{{place-stamp:city-full}}]]` with `[[location/Munich]]`
* `{{place-stamp:country}}` with `Germany`

and so on.

### Using your WiFi SSID to set your location

Often, you are in a place with a known WiFi. Makes it easy to determine where you are. Thus, we can use this info.

In the settings, you can map WiFis to places. If your WiFi place is not in the GeoNames database, you have to insert as custom location. You can edit this as YAML as well:

```yaml
Home: Munich, DE
Cabin WiFi: { custom: Mitterdarching, country: DE }
```

You can also save those overrides in a note you specify.

## Commands

Open the command palette and search for **Place Stamp**.

| Command | What it does |
| --- | --- |
| **Fill place placeholders** | Fill tokens using note coordinates, a device override, mapped Wi-Fi, or opt-in GeoJS, in that order. |
| **Insert template and fill** | Insert a template at the cursor, add missing properties, and fill tokens throughout the note. |
| **Choose place…** | Set or correct the city and country for this note. |
| **Use this note’s coordinates** | Set the city and country from the note’s `coordinates` property offline. |
| **Set place override** | Use a city on this device until tomorrow, through a preset or custom date, or until cleared. |
| **Show current override** | See the active device override or matching Wi-Fi mapping. |
| **Clear place override** | Remove this device’s saved override. |
| **Validate Wi-Fi mappings** | Check the mappings in settings or in your linked note for errors. |

## Development

Use stable Bun 1.4.5. Run `bun install --frozen-lockfile`, `bun format`, `bun run typecheck`, and `bun test`. Use `bun run build` for `main.js` or `bun run package` for the installable ZIP. Builds use the generated data in the repository. Native linting is deferred until it ships in stable Bun.

## Data credit

Place Stamp uses GeoNames under CC BY 4.0. The bundled snapshot filters populated places, rounds coordinates, and groups and compresses records by country. Bundled map units are adapted from Natural Earth v5.1.1 (public domain). Runtime dependency license notices are embedded in the release JavaScript. [GeoNames](https://www.geonames.org/) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) · [Snapshot and regeneration](data/README.md)
