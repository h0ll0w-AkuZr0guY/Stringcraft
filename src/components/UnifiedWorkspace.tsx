import { nativeHost, pagesEdition } from "../edition";
import AnalysisEngine from "./AnalysisEngine";
import PianoScore from "./PianoScore";
import {
  Download,
  Sliders,
  Sparkles,
  WandSparkles,
  ChevronDown,
  Maximize2,
  Minimize2,
  PanelRight,
  SlidersHorizontal,
  Upload,
  Volume2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useWorkbenchContext } from "../hooks/WorkbenchContext";
import GenerationFeedback from "./GenerationFeedback";
import NoteEditor from "./NoteEditor";
import ScorePanel, { printTab } from "./ScorePanel";
import SharedTransport from "./SharedTransport";
import ArrangementChoices from "./ArrangementChoices";
import SourceControls from "./SourceControls";
import "./workspace.css";

export default function UnifiedWorkspace() {
  const c = useWorkbenchContext();
  const [compactOpen, setCompactOpen] = useState(false);
  const desktop = !!nativeHost();
  const [instrument, setInstrument] = useState<"guitar" | "piano">(
    c.mode === "piano" ? "piano" : "guitar",
  );
  useEffect(() => {
    if (pagesEdition)
      setInstrument(
        c.project.piano && !c.project.arrangement ? "piano" : "guitar",
      );
  }, [c.project.id]);
  const [reading, setReading] = useState(false);
  const [paper, setPaper] = useState(false);
  const [zoom, setZoom] = useState(1);
  const pianoInput = useRef<HTMLInputElement>(null);
  const [controls, setControls] = useState(false),
    [exporting, setExporting] = useState(false),
    [extras, setExtras] = useState(false),
    [trackDrawer, setTrackDrawer] = useState(false);
  const [professional, setProfessional] = useState(false);
  const [settingsTab, setSettingsTab] = useState<
    "arrange" | "analysis" | "harmony" | "notes"
  >("arrange");
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!exporting) return;
    const outside = (e: PointerEvent) => {
      if (!(e.target as Element).closest(".workspace-export"))
        setExporting(false);
    };
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExporting(false);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", close);
    };
  }, [exporting]);
  useEffect(() => {
    if (c.advanced) {
      setProfessional(true);
      setSettingsTab("harmony");
      setControls(true);
    }
  }, [c.advanced]);
  useEffect(() => {
    const el = root.current;
    if (!reading || !el) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setReading(false);
        setZoom(1);
        setPaper(false);
      }
    };
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const area = (e.target as Element).closest<HTMLElement>(".notation-body");
      setZoom((old) => {
        const next =
          Math.round(
            Math.min(2.5, Math.max(0.65, old * Math.exp(-e.deltaY * 0.0018))) *
              100,
          ) / 100;
        if (area && next !== old) {
          const bounds = area.getBoundingClientRect();
          const x = e.clientX - bounds.left,
            y = e.clientY - bounds.top;
          const left = ((area.scrollLeft + x) * next) / old - x,
            top = ((area.scrollTop + y) * next) / old - y;
          requestAnimationFrame(() => area.scrollTo(left, top));
        }
        return next;
      });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    window.addEventListener("keydown", key);
    return () => {
      el.removeEventListener("wheel", wheel);
      window.removeEventListener("keydown", key);
    };
  }, [reading]);
  const closeReader = () => {
    setReading(false);
    setZoom(1);
    setPaper(false);
  };
  const printA4Tab = () => {
    setControls(false);
    setExporting(false);
    chooseView("tab");
    setReading(true);
    setPaper(true);
    setZoom(1);
    requestAnimationFrame(() => requestAnimationFrame(printTab));
  };
  const visible = c.tracks.filter(
    (t) => extras || !["bass", "drums", "other"].includes(t.role),
  );
  const chooseView = (view: "notes" | "tab" | "rhythm") => {
    c.setMode(view === "notes" ? "editor" : "guitar");
    if (view !== "notes") {
      if (pagesEdition) setInstrument("guitar");
      if (pagesEdition && c.project.arrangement) c.selectTrack("arrangement");
      c.setView(view);
    }
  };
  useEffect(() => {
    if (c.generation) setCompactOpen(false);
  }, [c.generation?.status]);
  const studio = pagesEdition && !controls && !reading;
  const togglePlay = () => {
    if (c.transport.snapshot().status !== "paused") c.pause();
    else void c.playTracks();
  };
  const setup = !controls && (
    <div className="arrangement-bar">
      {studio && (
        <h2>
          <Sliders size={17} /> 编配设置
        </h2>
      )}
      <label className="instrument-choice">
        乐器
        <select
          aria-label="乐器"
          value={instrument}
          onChange={(e) => {
            const target = e.target.value as typeof instrument;
            setInstrument(target);
            if (target === "piano") {
              c.setMode("piano");
              if (c.project.piano) c.selectTrack("piano-arrangement");
            } else chooseView("tab");
          }}
        >
          <option value="guitar">吉他</option>
          <option value="piano">钢琴</option>
        </select>
      </label>
      {instrument === "guitar" ? (
        <ArrangementChoices compact />
      ) : (
        <p className="piano-input-help">MIDI、MusicXML 或清晰钢琴独奏</p>
      )}
      {studio && instrument === "guitar" && c.goal === "accompaniment" && (
        <label className="pattern-choice">
          伴奏手法
          <select
            aria-label="伴奏手法"
            value={c.pattern}
            disabled={!!c.busy}
            onChange={(e) => c.setPattern(e.target.value as typeof c.pattern)}
          >
            <option value="auto">按段落安排</option>
            <option value="strum">扫弦</option>
            <option value="arpeggio">分解和弦</option>
          </select>
        </label>
      )}
      <button
        className="button accent small"
        disabled={!c.ready || !!c.busy || !c.tracks.some((t) => t.notes.length)}
        onClick={() =>
          void (instrument === "guitar" ? c.generate() : c.generatePiano())
        }
      >
        {studio && <WandSparkles size={17} />}
        {c.generation?.status === "running"
          ? "正在生成，请稍候…"
          : instrument === "guitar"
            ? "生成吉他编配"
            : "生成钢琴双手谱"}
      </button>
      {instrument === "guitar" &&
        c.goal === "fingerstyle" &&
        c.difficulty === "normal" && (
          <>
            <button
              className="button secondary small"
              disabled={!c.ready || !!c.busy}
              onClick={() => void c.generate("fingerstyle", true, true)}
            >
              本地润色
            </button>
            <button
              className="button secondary small"
              disabled={!c.ready || !!c.busy}
              title="先生成本地底稿，再发送匿名候选摘要给已配置的模型，可能产生费用"
              onClick={() => {
                if (!c.ai.key.trim()) c.setSettings(true);
                else void c.generate("fingerstyle", true);
              }}
            >
              {studio && <Sparkles size={15} />} AI 润色
            </button>
          </>
        )}
    </div>
  );
  const feedback = (
    <>
      {pagesEdition &&
        !reading &&
        !!c.project.timingAnalysis?.candidates.length && (
          <div className="analysis-engine analysis-engine-compact">
            <span>参考速度 {c.project.bpm.toFixed(1)} BPM</span>
            {c.project.timingAnalysis.candidates
              .slice(0, 2)
              .map((candidate) => (
                <button
                  key={candidate.bpm}
                  className="button secondary small"
                  disabled={!!c.busy}
                  onClick={() => c.edit({ ...c.project, bpm: candidate.bpm })}
                >
                  使用 {candidate.bpm.toFixed(1)} BPM 候选
                </button>
              ))}
          </div>
        )}
      <div className="workspace-feedback">
        <GenerationFeedback result />
        {instrument === "guitar" &&
          c.baseSolo?.soloReport &&
          !c.stale &&
          !c.project.arrangement?.notes.some((n) => n.locked) && (
            <div className="solo-actions">
              <button
                className="button secondary small"
                disabled={!!c.busy || c.difficulty === "easy"}
                onClick={() => void c.changeSolo("strum")}
              >
                简易扫弦
              </button>
              <button
                className="button secondary small"
                disabled={!!c.busy || c.difficulty === "normal"}
                onClick={() => void c.changeSolo("base")}
              >
                日常指弹
              </button>
              <button
                className="button secondary small"
                disabled={!!c.busy || c.difficulty === "hard"}
                onClick={() => void c.changeSolo("technique")}
              >
                进阶技巧
              </button>
              <details>
                <summary>日常底稿 · 润色对比</summary>
                <p>
                  旋律候选来自人声 {c.baseSolo.soloReport.source.voice}{" "}
                  个，器乐或混音 {c.baseSolo.soloReport.source.instrument}{" "}
                  个。匹配率仅对照本地候选，无法代表原曲准确率。
                  {c.baseSolo.soloReport.audio ? "已听审合成片段。" : ""}
                </p>
                <table>
                  <thead>
                    <tr>
                      {[
                        "版本",
                        "评分",
                        "匹配率",
                        "快重弹",
                        "无对应重弹",
                        "大跳",
                        "断句",
                      ].map((x) => (
                        <th key={x}>{x}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {c.baseSolo.soloReport.metrics.map((m, i) => (
                      <tr key={i}>
                        <th>
                          {["本地", "首轮", "复核"][i]}
                          {c.baseSolo?.soloReport?.selected === i ? " ✓" : ""}
                        </th>
                        <td>{m.score}</td>
                        <td>{m.coverage}%</td>
                        <td>{m.repeated}</td>
                        <td>{m.unsupported}</td>
                        <td>{m.jumps}</td>
                        <td>{m.breaks}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <small>
                  本次切换沿用日常底稿，仅保存当前版本。可先导出工程备份。
                </small>
              </details>
            </div>
          )}
        {c.message.includes("工作台组件需要") && (
          <button
            className="button secondary small"
            onClick={() => void c.repairComponents()}
          >
            修复工作台组件
          </button>
        )}
        {c.analysisFailure && !c.busy && (
          <div className="analysis-task" data-testid="analysis-failure">
            <span>{c.analysisFailure}</span>
            <button
              className="button secondary small"
              onClick={() => void c.retryAnalysis()}
            >
              重试此录音
            </button>
          </div>
        )}
        {c.busy && c.generation?.status !== "running" && (
          <div className="analysis-task">
            <span>{c.busy}</span>
            <progress max={1} value={c.progress} />
            <button onClick={() => c.abortRef.current?.abort()}>取消</button>
          </div>
        )}
      </div>
    </>
  );
  const tracks = (
    <aside
      className={`track-list ${trackDrawer ? "tracks-open" : ""}`}
      aria-label="工程轨道"
    >
      <header>
        <strong>轨道</strong>
        <button className="text-button" onClick={() => setTrackDrawer(false)}>
          收起
        </button>
      </header>
      {visible.map((t) => (
        <article
          key={t.id}
          className={`track-row ${t.id === c.activeTrackId ? "selected" : ""}`}
          data-track-id={t.id}
        >
          <button
            className="track-select"
            aria-pressed={t.id === c.activeTrackId}
            onClick={() => {
              c.selectTrack(t.id);
              if (t.id === "piano-arrangement") {
                setInstrument("piano");
                c.setMode("piano");
              } else if (!professional && t.role === "arrangement") {
                setInstrument("guitar");
                chooseView("tab");
              } else if (studio && t.role !== "arrangement")
                chooseView("notes");
              setTrackDrawer(false);
            }}
          >
            <span>{t.name}</span>
            <small>
              {t.role === "vocal" && !t.analysisRevision
                ? "音频已分离 · 旋律待分析"
                : t.notes.length
                  ? `${t.notes.length} 个音符`
                  : t.asset
                    ? "独立音频"
                    : "暂无音符"}
            </small>
          </button>
          {!pagesEdition && !professional && t.asset && (
            <button
              className="text-button"
              disabled={!!c.busy}
              aria-label={`试听${t.name}`}
              onClick={() => void c.playTracks([t.id], "audio")}
            >
              试听
            </button>
          )}
          <div
            className="track-actions"
            hidden={!professional && c.monitorMode !== "mix"}
          >
            {c.monitorMode === "mix" && (
              <label>
                <input
                  type="checkbox"
                  aria-label={`${t.name}加入混合`}
                  checked={c.mixTrackIds.has(t.id)}
                  onChange={(e) =>
                    c.setMixTrackIds((ids) => {
                      const next = new Set(ids);
                      e.target.checked ? next.add(t.id) : next.delete(t.id);
                      return next;
                    })
                  }
                />
                混合
              </label>
            )}
            <button
              aria-label={`独听${t.name}`}
              aria-pressed={c.soloTrackId === t.id}
              onClick={() => {
                c.setSoloTrackId(c.soloTrackId === t.id ? null : t.id);
              }}
            >
              独听
            </button>
            <button
              aria-label={`静音${t.name}`}
              aria-pressed={c.mutedTracks.has(t.id)}
              onClick={() => {
                c.setMutedTracks((ids) => {
                  const next = new Set(ids);
                  next.has(t.id) ? next.delete(t.id) : next.add(t.id);
                  return next;
                });
              }}
            >
              静音
            </button>
            <details>
              <summary aria-label={`${t.name}音量`}>
                <Volume2 size={13} />
              </summary>
              <input
                type="range"
                aria-label={`${t.name}音量值`}
                min={0}
                max={1.5}
                step={0.05}
                value={c.trackVolumes[t.id] ?? 1}
                onChange={(e) => {
                  c.setTrackVolumes((v) => ({
                    ...v,
                    [t.id]: Number(e.target.value),
                  }));
                }}
              />
            </details>
          </div>
          {!pagesEdition &&
            professional &&
            t.role === "vocal" &&
            !t.analysisRevision && (
              <button
                className="text-button"
                disabled={!!c.busy || !c.localReady}
                onClick={() =>
                  void c.analyzeVocalTrack().catch((e) => c.notify(String(e)))
                }
              >
                分析人声旋律
              </button>
            )}
        </article>
      ))}
      {professional &&
        c.tracks.some((t) => ["bass", "drums", "other"].includes(t.role)) && (
          <button className="text-button" onClick={() => setExtras(!extras)}>
            {extras ? "收起伴奏声部" : "展开低音、鼓与其他器乐"}
          </button>
        )}
      {!studio && (
        <p className="track-help">
          {c.project.tracks?.length
            ? "独奏润色按乐句选择人声或器乐主线。"
            : "浏览器根据混音推断旋律与和弦。需要独立人声与伴奏时，可安装桌面分轨扩展。"}
        </p>
      )}
    </aside>
  );
  return (
    <section
      data-studio={studio}
      ref={root}
      data-professional={professional}
      data-reading={reading}
      data-paper={paper}
      className={`unified-workspace ${c.inspectorOpen ? "inspector-open" : ""} ${c.filtersOpen ? "filters-open" : ""}`}
      aria-label="多轨音乐工作台"
      onKeyDown={(e) => {
        if (
          e.code === "Space" &&
          !["INPUT", "SELECT", "TEXTAREA", "BUTTON"].includes(
            (e.target as HTMLElement).tagName,
          ) &&
          !(e.target as HTMLElement).closest('[role="application"]')
        ) {
          e.preventDefault();
          togglePlay();
        }
      }}
    >
      <header className="workspace-title">
        <div>
          <strong>{c.project.name}</strong>
          <small>
            {desktop ? c.saved.replace("此浏览器", "本机") : c.saved} ·{" "}
            {c.project.tracks?.length
              ? "独立分轨"
              : c.project.sourceKind === "demo"
                ? "可试听与改编"
                : "导入音乐"}
            {studio && " · " + Number(c.project.bpm.toFixed(1)) + " BPM"}
          </small>
        </div>
        <button
          className="button secondary small"
          disabled={
            !c.ready ||
            !!c.busy ||
            (c.localMode === "accompaniment" &&
              c.engineState?.status === "checking")
          }
          onClick={() =>
            instrument === "piano"
              ? pianoInput.current?.click()
              : root.current
                  ?.querySelector<HTMLInputElement>(
                    '[data-testid="whole-audio-input"]',
                  )
                  ?.click()
          }
        >
          <Upload size={15} />
          上传音频 / MIDI
        </button>
        <div className="workspace-mode" role="group" aria-label="界面模式">
          <button
            type="button"
            aria-pressed={!professional}
            onClick={() => {
              c.setAdvanced(false);
              setProfessional(false);
              setControls(false);
              c.setInspectorOpen(false);
              c.setFiltersOpen(false);
            }}
          >
            常规模式
          </button>
          <button
            type="button"
            aria-pressed={professional}
            onClick={() => {
              setProfessional(true);
              setControls(true);
            }}
          >
            专业模式
          </button>
        </div>
        {professional && !controls && (
          <button
            className="button secondary small"
            onClick={() => setControls(true)}
          >
            <SlidersHorizontal size={15} />
            编配与分析设置
          </button>
        )}
        <div className="workspace-export">
          <button
            className="button secondary small"
            aria-expanded={exporting}
            onClick={() => setExporting(!exporting)}
          >
            <Download size={15} />
            导出
          </button>
          {exporting && (
            <div className="export-menu" onClick={() => setExporting(false)}>
              <button onClick={() => void c.exportAs("project")}>
                导出项目 JSON
              </button>
              {!pagesEdition && (
                <button
                  disabled={!c.local || !!c.busy}
                  onClick={() => void c.exportBundle()}
                >
                  导出含音频工程
                </button>
              )}
              {c.project.piano && (
                <>
                  <button onClick={() => void c.exportPiano("midi")}>
                    钢琴 MIDI
                  </button>
                  <button onClick={() => void c.exportPiano("musicxml")}>
                    钢琴 MusicXML
                  </button>
                </>
              )}
              {c.project.arrangement && (
                <>
                  <button onClick={() => void c.exportAs("midi")}>
                    编配 MIDI
                  </button>
                  <button
                    disabled={!!c.busy}
                    onClick={() => void c.exportAs("mp3")}
                  >
                    编配 MP3
                  </button>
                  <button onClick={() => void c.exportAs("wav")}>
                    编配 WAV
                  </button>
                  <button onClick={() => void c.exportAs("musicxml")}>
                    编配 MusicXML
                  </button>
                  <button onClick={printA4Tab}>打印六线谱 PDF</button>
                </>
              )}
            </div>
          )}
        </div>
      </header>
      <input
        ref={pianoInput}
        type="file"
        className="visually-hidden"
        accept="audio/*,.mid,.midi,.musicxml,.xml"
        aria-label="上传钢琴素材"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void c.analyzeWhole(file, { soloPiano: true });
        }}
      />
      {!studio && setup}
      {reading && (
        <div className="reader-toolbar">
          <strong>{c.project.name}</strong>
          <span />
          <button
            className="button secondary small"
            onClick={() => {
              const width =
                root.current?.querySelector(".notation-body")?.clientWidth ??
                794;
              setZoom(paper ? Math.min(1, (width - 24) / 794) : 1);
            }}
          >
            适合宽度
          </button>
          {paper && (
            <button
              className="button secondary small"
              onClick={() => {
                const box = root.current?.querySelector(".notation-body");
                setZoom(
                  Math.max(
                    0.25,
                    Math.min(
                      (box?.clientWidth ?? 794) / 820,
                      (box?.clientHeight ?? 1122) / 1160,
                    ),
                  ),
                );
              }}
            >
              适合整页
            </button>
          )}
          <button
            className="button secondary small"
            aria-pressed={paper}
            onClick={() => {
              setPaper(!paper);
              setZoom(1);
              if (
                !paper &&
                c.mode === "guitar" &&
                c.project.arrangement?.goal === "fingerstyle"
              )
                chooseView("rhythm");
            }}
          >
            A4 预览
          </button>
          <button className="button secondary small" onClick={closeReader}>
            <Minimize2 size={16} />
            退出全屏
          </button>
        </div>
      )}
      <SharedTransport professional={professional} />
      {c.local && !controls && !reading && <AnalysisEngine compact />}
      {!studio && feedback}
      <div className="workspace-content" hidden={controls}>
        {studio ? (
          <section
            className="studio-rail"
            aria-label="编配与轨道"
            data-expanded={compactOpen}
          >
            <button
              className="studio-toggle"
              aria-expanded={compactOpen}
              onClick={() => setCompactOpen(!compactOpen)}
            >
              <Sliders size={16} />
              编配设置{" "}
              <span>
                {instrument === "piano"
                  ? "钢琴双手谱"
                  : {
                      fingerstyle: "独奏指弹",
                      melody: "单线练习",
                      accompaniment: "弹唱伴奏",
                    }[c.goal]}
              </span>
              <ChevronDown size={16} />
            </button>
            {setup}
            {feedback}
            {tracks}
          </section>
        ) : (
          tracks
        )}
        <div className="workspace-main">
          <nav className="score-view-tabs" aria-label="谱面视图">
            <button
              className="mobile-tracks"
              onClick={() => setTrackDrawer(!trackDrawer)}
            >
              轨道
            </button>
            <button
              aria-pressed={c.mode === "editor"}
              onClick={() => chooseView("notes")}
            >
              音符
            </button>
            <button
              aria-pressed={c.mode === "guitar" && c.view === "tab"}
              onClick={() => chooseView("tab")}
            >
              六线谱
            </button>
            <button
              aria-pressed={c.mode === "guitar" && c.view === "rhythm"}
              onClick={() => chooseView("rhythm")}
            >
              节奏谱
            </button>
            {c.project.piano && (
              <button
                aria-pressed={c.mode === "piano"}
                onClick={() => {
                  setInstrument("piano");
                  c.setMode("piano");
                  if (pagesEdition) c.selectTrack("piano-arrangement");
                }}
              >
                钢琴谱
              </button>
            )}
            {!reading &&
              c.mode !== "editor" &&
              (c.project.piano || c.project.arrangement) && (
                <button
                  className="reader-open"
                  onClick={() => setReading(true)}
                >
                  <Maximize2 size={15} />
                  全屏读谱
                </button>
              )}
            <span />
            <button
              hidden={!professional}
              aria-pressed={c.filtersOpen}
              onClick={() => c.setFiltersOpen(!c.filtersOpen)}
            >
              筛选
            </button>
            <button
              hidden={!professional}
              aria-pressed={c.inspectorOpen}
              onClick={() => c.setInspectorOpen(!c.inspectorOpen)}
            >
              <PanelRight size={14} />
              属性
            </button>
          </nav>
          <div className="view-pane" hidden={c.mode !== "editor"}>
            <NoteEditor professional={professional} />
          </div>
          <div className="view-pane" hidden={c.mode !== "guitar"}>
            <ScorePanel
              professional={professional && !reading}
              shown={!controls}
              zoom={zoom}
              paper={paper}
              onPrintTab={printA4Tab}
            />
          </div>
          {c.mode === "piano" && (
            <div className="view-pane">
              <PianoScore zoom={zoom} shown={!controls} paper={paper} />
            </div>
          )}
        </div>
      </div>
      {controls && (
        <section className="professional-page" aria-label="编配与分析设置">
          <header className="professional-toolbar">
            <nav aria-label="专业配置分类">
              {(
                [
                  ["arrange", "编配"],
                  ["analysis", "识别与分轨"],
                  ["harmony", "节拍与和弦"],
                  ["notes", "音符与指法"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={settingsTab === id}
                  onClick={() => setSettingsTab(id)}
                >
                  {label}
                </button>
              ))}
            </nav>
            <button
              className="button secondary small"
              aria-label="关闭设置"
              onClick={() => {
                c.setAdvanced(false);
                setControls(false);
              }}
            >
              返回谱面
            </button>
          </header>
          <div className="professional-content">
            <SourceControls tab={settingsTab} />
            {settingsTab === "notes" && (
              <section className="panel professional-notes">
                <h2>音符与指法</h2>
                <p>
                  在音符视图筛选和校订识别结果，或在六线谱查看指法与编辑弦位。
                </p>
                <button
                  className="button secondary small"
                  onClick={() => {
                    chooseView("notes");
                    c.setFiltersOpen(true);
                    setControls(false);
                  }}
                >
                  打开音符编辑器
                </button>
                <button
                  className="button secondary small"
                  onClick={() => {
                    chooseView("tab");
                    c.setInspectorOpen(true);
                    setControls(false);
                  }}
                >
                  打开六线谱编辑
                </button>
              </section>
            )}
          </div>
        </section>
      )}
    </section>
  );
}
