import {
  catalog,
  ensureBundledPlugin,
  install,
  installed,
} from "../plugin-host";

export async function workbenchComponentProblems(
  native = false,
  prepare = false,
) {
  const required = new Set(
    native
      ? ["melody-tracker"]
      : [
          "piano-roll",
          "note-audio",
          "note-exporters",
          "melody-tracker",
          "harmony-analysis",
          "rhythm-analysis",
          "arrangement-planner",
          ...(prepare ? ["basic-pitch-stream"] : []),
        ],
  );
  const items = (await catalog()).filter((m) => required.has(m.id));
  if (items.length !== required.size)
    throw new Error("工作台组件目录不完整，请重新加载。");
  const problems = [];
  for (const m of items) {
    if (prepare) await ensureBundledPlugin(m);
    const p = await installed(m.id);
    if (!p?.enabled || !p.code || (!p.pinned && p.manifest.sha256 !== m.sha256))
      problems.push(m);
  }
  return problems;
}

/** Explicit repair only. Hidden modules retain the same integrity/transaction checks. */
export async function repairWorkbenchComponents() {
  const problems = await workbenchComponentProblems();
  for (const m of problems) await install(m);
}
