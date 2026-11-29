import { $ } from "bun";
import manifest from "../manifest.json";
import pkg from "../package.json";

if (process.argv.length !== 2) throw new Error("Usage: bun run create-release");

const { name, version } = manifest;
if (
  !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version) ||
  version !== pkg.version
)
  throw new Error(
    "Use the same x.y.z version in manifest.json and package.json.",
  );

const commit = (await $`git rev-parse HEAD`.text()).trim();
const origin = (await $`git remote get-url origin`.text()).trim();
const changes =
  await $`git status --porcelain -- src 'data/*.json' scripts/build.ts package.json bun.lock tsconfig.json manifest.json LICENSE`.text();
if (changes)
  throw new Error(
    "Release inputs differ from HEAD. Review these changes before releasing:\n" +
      changes,
  );

// GitHub ignores --target when the tag exists. Check its commit, including annotated tags.
const tag = `refs/tags/${version}`;
const peeled = tag + "^{}";
const refs = await $`git ls-remote --tags ${origin} ${tag} ${peeled}`.text();
if (refs) {
  const lines = refs.trimEnd().split("\n");
  const resolved =
    lines.find((line) => line.endsWith("\t" + peeled)) ?? lines[0]!;
  if (!resolved.startsWith(commit + "\t"))
    throw new Error(
      `Tag ${version} already points to another commit on origin.`,
    );
}

await $`${process.execPath} test`;
await $`${process.execPath} run package`;
await $`gh release create ${version} main.js manifest.json --repo ${origin} --target ${commit} --title ${name + " " + version} --generate-notes`;
