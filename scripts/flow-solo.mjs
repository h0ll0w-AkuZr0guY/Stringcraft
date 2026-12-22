import fs from "node:fs";
import { build } from "esbuild";
const [, , input, leadFile, output, controls, openingFile] = process.argv;
if (!output)
  throw Error(
    "Usage: node scripts/flow-solo.mjs project.json line.json output.json [controls.json|--ai] [opening.json]",
  );
const { outputFiles } = await build({
  stdin: {
    contents:
      'export {arrangementRevision} from "./packages/music/arrangement-revision";export * from "./packages/music/solo-advisor";export {validateProject} from "./packages/contracts";export {finishSolo} from "./plugins/guitar/finish";',
    resolveDir: process.cwd(),
  },
  platform: "node",
  bundle: true,
  format: "esm",
  write: false,
});
const {
  arrangementRevision,
  validateProject,
  finishSolo,
  makeMenu,
  askSolo,
  soloControls,
} = await import(
  "data:text/javascript;base64," +
    Buffer.from(outputFiles[0].contents).toString("base64")
);
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const p = read(input);
validateProject(p);
const intro = openingFile ? read(openingFile) : undefined;
if (intro) {
  validateProject(intro);
  if (
    intro.arrangement?.instrumentId !== "guitar" ||
    intro.arrangement.capo !== p.arrangement?.capo ||
    Math.abs(intro.bpm - p.bpm) > 1
  )
    throw Error("前奏的变调夹和速度须与全曲一致");
}
const line = read(leadFile);
let config = {};
if (controls === "--ai") {
  const settings = {
    key: process.env.STRINGCRAFT_AI_KEY ?? "",
    model: process.env.STRINGCRAFT_AI_MODEL ?? "qwen-plus",
    endpoint:
      process.env.STRINGCRAFT_AI_URL ??
      "https://dashscope.aliyuncs.com/compatible-mode/v1",
  };
  const menu = makeMenu(p, line, !!intro);
  const choice = await askSolo(settings, menu).catch(() => {
    throw Error("AI 请求或校验失败，未写入输出文件");
  });
  config = soloControls(p, menu, choice);
  console.log(JSON.stringify({ menu, choice }));
} else if (controls) config = read(controls);
const a = (p.arrangement = finishSolo(
  p,
  line,
  config,
  intro?.arrangement.performance,
));
delete p.arrangementDraft;
a.soloRevision = arrangementRevision(p);
p.id = crypto.randomUUID();
p.name += controls === "--ai" ? " · AI 润色" : " · 连奏草稿";
p.updatedAt = new Date().toISOString();
validateProject(p);
fs.writeFileSync(output, JSON.stringify(p), { flag: "wx" });
console.log(a.notes.length, "notes");
