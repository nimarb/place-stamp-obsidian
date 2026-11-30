# Place Stamp Obsidian Plugin

Add your current location to your Obsidian note. For example, track your location on your daily note.

## How it works

### Getting your location

First, the plugin acquires your location. This happens through either:

1. Coordinates in the note (for example, added on mobile through Obsidian Maps)
2. Your saved device override
3. The first matching desktop place rule
4. An estimate from your public IP address, if you enable [GeoJS](https://geojs.io)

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

### Map a monitor or DNS search suffix to a city

In **Settings → Place Stamp → Place mappings**, choose **Show detected identifiers** on desktop. Copy a key into the text box, add a city and country code, then choose **Save mappings**.

```yaml
monitor ABC123: Munich, DE
dns office.example.com: Berlin, DE
monitor CABIN123: { custom: Mitterdarching, country: DE }
```

The first matching line wins. Monitor rules use the serial of a connected external display. DNS rules use an exact, case-insensitive search suffix on a connected physical network interface. A generic suffix such as `fritz.box` can match several networks. Put more specific rules first.

Rules are stored in the vault’s plugin settings. Detection runs locally on desktop when needed. Linux uses NetworkManager for DNS and X11 display information for monitors where available. On mobile, fills use note coordinates, a device override, or opt-in GeoJS.

## Commands

Open the command palette and search for **Place Stamp**.

| Command | What it does |
| --- | --- |
| **Fill place placeholders** | Fill tokens using note coordinates, a device override, a matching place rule, or opt-in GeoJS, in that order. |
| **Insert template and fill** | Insert a template at the cursor, add missing properties, and fill tokens throughout the note. |
| **Choose place…** | Set or correct the city and country for this note. |
| **Use this note’s coordinates** | Set the city and country from the note’s `coordinates` property offline. |
| **Set place override** | Use a city on this device until tomorrow, through a preset or custom date, or until cleared. |
| **Show current override** | See the active device override or matching place rule. |
| **Clear place override** | Remove this device’s saved override. |

## Development

Use stable Bun 1.4.5. Run `bun install --frozen-lockfile`, `bun format`, `bun run typecheck`, and `bun test`. Use `bun run build` for `main.js` or `bun run package` for the installable ZIP. Builds use the generated data in the repository. Native linting is deferred until it ships in stable Bun.

## Data credit

Place Stamp uses GeoNames under CC BY 4.0. The bundled snapshot filters populated places, rounds coordinates, and groups and compresses records by country. Bundled map units are adapted from Natural Earth v5.1.1 (public domain). Runtime dependency license notices are embedded in the release JavaScript. [GeoNames](https://www.geonames.org/) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) · [Snapshot and regeneration](data/README.md)
