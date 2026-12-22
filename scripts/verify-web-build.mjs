import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { resolve, sep } from "node:path";

const root = resolve(process.argv[2] ?? "dist");
const read = (path) => {
  const target = resolve(root, path);
  if (!target.startsWith(root + sep))
    throw new Error("Invalid bundle path: " + path);
  return readFile(target);
};
const json = async (path) => JSON.parse(await read(path));
async function verify(path, expected) {
  const bytes = await read(path);
  if (createHash("sha256").update(bytes).digest("hex") !== expected)
    throw new Error("Bundle integrity mismatch: " + path);
}

const html = (await read("index.html")).toString();
const assets = await readdir(resolve(root, "assets"));
const chunks = /(?:\.\/|\/)assets\/([\w.-]+\.(?:js|css))/g;
for (const [, file] of html.matchAll(chunks)) await read("assets/" + file);
for (const file of assets.filter((name) => name.endsWith(".js"))) {
  const content = (await read("assets/" + file)).toString();
  for (const [, reference] of content.matchAll(chunks))
    await read("assets/" + reference);
  for (const [, reference] of content.matchAll(
    /\bimport\("\.\/([\w.-]+\.js)"\)/g,
  ))
    await read("assets/" + reference);
}
for (const manifest of await json("plugins/catalog.json")) {
  if (manifest.runtime === "browser")
    await verify(manifest.entry, manifest.sha256);
}
for (const patch of (await json("piano-samples/manifest.json")).files)
  await verify("piano-samples/" + patch.file, patch.sha256);
for (const patch of (await json("samples/manifest.json")).samples)
  await verify("samples/" + patch.local_file, patch.sha256);
for (const file of (await json("models/basic-pitch/provenance.json")).files)
  await verify("models/basic-pitch/" + file.file, file.sha256);
for (const suffix of ["", "-simd", "-threaded-simd"])
  await read(`wasm/tfjs-backend-wasm${suffix}.wasm`);
console.log(
  "Verified web entry, chunks, plugin digests, models, WASM and samples",
);
