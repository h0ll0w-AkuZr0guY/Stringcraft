// Keep the bundle in memory. Do not place inputs or generated music in the repo.
import { readFile, writeFile } from "node:fs/promises";
import { build } from "esbuild";
const [input, output, title = "分解前奏"] = process.argv.slice(2);
if (!input || !output)
  throw Error(
    "Usage: node scripts/picked-opening.mjs attacks.json project.json [title]",
  );
const { outputFiles } = await build({
  entryPoints: ["plugins/guitar/picked-opening.ts"],
  platform: "node",
  bundle: true,
  format: "esm",
  write: false,
});
const { pickedOpening } = await import(
  "data:text/javascript;base64," +
    Buffer.from(outputFiles[0].contents).toString("base64")
);
const project = pickedOpening(JSON.parse(await readFile(input, "utf8")), title);
await writeFile(output, JSON.stringify(project), { flag: "wx" });
