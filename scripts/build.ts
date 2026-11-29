import { mkdir } from "node:fs/promises";
import manifest from "../manifest.json";
import { zipSync } from "fflate";

const packages = [
  "@lezer/common",
  "@lezer/highlight",
  "@lezer/markdown",
  "fflate",
  "yaml",
];
const notices = await Promise.all(
  packages.map(
    async (name) =>
      name + "\n" + (await Bun.file(`node_modules/${name}/LICENSE`).text()),
  ),
);
const dataCredit =
  "GeoNames https://www.geonames.org/ — CC BY 4.0 https://creativecommons.org/licenses/by/4.0/ . Filtered cities5000, admin1CodesASCII and countryInfo, rounded coordinates, grouped by country and compressed. Country boundaries adapted from Natural Earth v5.1.1, public domain, https://www.naturalearthdata.com/ .";
const build = await Bun.build({
  entrypoints: ["src/main.ts"],
  target: "browser",
  format: "cjs",
  external: ["obsidian"],
  minify: true,
  banner:
    "/*!\n" +
    [await Bun.file("LICENSE").text(), dataCredit, ...notices].join("\n\n") +
    "\n*/",
});
if (!build.success || build.outputs.length !== 1)
  throw new Error(build.logs.join("\n") || "Expected a single plugin bundle.");
const main = build.outputs[0]!;
await Bun.write("main.js", main);
console.log(`Built main.js (${main.size.toLocaleString("en-US")} bytes)`);

if (process.argv.includes("--zip")) {
  const archive = zipSync(
    {
      [`${manifest.id}/main.js`]: new Uint8Array(await main.arrayBuffer()),
      [`${manifest.id}/styles.css`]: await Bun.file("styles.css").bytes(),
      [`${manifest.id}/manifest.json`]: await Bun.file("manifest.json").bytes(),
    },
    { mtime: new Date(2000, 0, 1) },
  );
  await mkdir("dist", { recursive: true });
  await Bun.write(`dist/${manifest.id}.zip`, archive);
}
