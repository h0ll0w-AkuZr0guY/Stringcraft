import { useWorkbenchContext } from "../hooks/WorkbenchContext";
export default function AnalysisEngine({
  compact = false,
}: {
  compact?: boolean;
}) {
  const c = useWorkbenchContext(),
    run = c.project.localAnalysis;
  const rows =
    run?.executions ??
    (c.localMode === "accompaniment" ? (c.engineState?.executions ?? []) : []);
  const status =
    c.localConnection === "outdated"
      ? "页面与本地服务版本不一致"
      : c.localConnection === "unavailable"
        ? "本地服务暂不可达"
        : c.localConnection === "connecting" ||
            c.engineState?.status === "checking"
          ? "正在检查本地分轨"
          : c.engineState?.ready
            ? `本地分轨就绪 · ${c.engineState.device?.toUpperCase() ?? "CPU"}`
            : c.engineState?.status === "missing"
              ? "本地运行环境缺失"
              : "本地运行环境检查失败";
  return (
    <div
      className={
        compact ? "analysis-engine analysis-engine-compact" : "analysis-engine"
      }
    >
      {c.local && (
        <span
          className="local-analysis-status"
          data-testid="local-analysis-status"
          aria-live="polite"
        >
          {status}
        </span>
      )}
      <label>
        识别方式
        <select
          aria-label="识别方式"
          value={c.localMode === "accompaniment" ? "accompaniment" : "browser"}
          disabled={!!c.busy}
          onChange={(e) => c.setLocalMode(e.target.value)}
        >
          <option value="browser">快速基础识别 · 浏览器</option>
          {c.local && (
            <option value="accompaniment">本地分轨 · 人声与伴奏</option>
          )}
        </select>
      </label>
      {c.local && !c.localReady && (
        <button
          className="button secondary small"
          disabled={!!c.busy || c.engineState?.status === "checking"}
          onClick={() => void c.retryRuntime()}
        >
          重新检查本地环境
        </button>
      )}
      {compact ? (
        c.local &&
        !c.localReady && (
          <small>
            {c.engineState?.message ?? "可以等待检查，也可以手动选择基础识别。"}
          </small>
        )
      ) : (
        <>
          <button
            className="text-button"
            disabled={!!c.busy}
            onClick={() => void c.repairComponents()}
          >
            修复工作台组件
          </button>
          {c.localMode === "accompaniment" ? (
            <small>
              {c.engineState?.gpu ?? c.engineState?.message ?? "检查本地模型"}
            </small>
          ) : (
            <small>Basic Pitch · 浏览器 WASM；和弦使用独立秒时间轴。</small>
          )}
          {rows.map((r) => (
            <small key={r.name}>
              {r.name} · {r.provider} · {r.device.toUpperCase()}
            </small>
          ))}
          {c.local && c.engineState?.ready && !c.engineState?.promoted && (
            <small>
              本地先分离再识别；和声网络仍有逐曲退化，候选需要试听校订。
            </small>
          )}
          {run && (
            <small>
              {run.cacheHit ? "本次复用了分离缓存" : "本作品已保存分离分析结果"}{" "}
              · 改 BPM 无需重新分离
            </small>
          )}
          {run && (
            <div className="generation-actions">
              <button
                className="text-button"
                onClick={() => void c.playStem("accompaniment.wav")}
              >
                试听分离伴奏
              </button>
              <button
                className="text-button"
                onClick={() => void c.playStem("bass.wav")}
              >
                试听分离低音
              </button>
              <button className="text-button" onClick={c.stop}>
                停止分离试听
              </button>
            </div>
          )}
          {run && (
            <label>
              和声对照
              <select
                aria-label="和声对照"
                value={
                  c.project.harmonyAnalysis?.method.endsWith("/original")
                    ? "direct"
                    : c.project.harmonyAnalysis?.method.startsWith("note-")
                      ? "notes"
                      : "separated"
                }
                disabled={!!c.busy}
                onChange={(e) =>
                  void c.compareHarmony(
                    e.target.value as "direct" | "separated" | "notes",
                  )
                }
              >
                <option value="separated">分离伴奏 → 和弦网络</option>
                <option value="direct">原曲 → 同一和弦网络</option>
                <option value="notes">基础音符证据</option>
              </select>
            </label>
          )}
          {!!c.project.harmonyAnalysis && (
            <small>
              和声覆盖{" "}
              {Math.round(
                (100 *
                  c.project.harmonyAnalysis.segments
                    .filter((s) => s.root !== null)
                    .reduce((sum, s) => sum + s.end - s.start, 0)) /
                  c.project.duration,
              )}
              %（候选区间占比，非正确率） ·{" "}
              {
                c.project.harmonyAnalysis.segments.filter(
                  (s) => s.status === "candidate",
                ).length
              }{" "}
              段待确认候选参与预览；无和声证据的区间保留休止。
            </small>
          )}
          {run?.warnings.map((w) => (
            <small key={w}>{w}</small>
          ))}
        </>
      )}
    </div>
  );
}
