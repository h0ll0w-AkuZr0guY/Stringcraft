import { useState } from "react";
import { noteName } from "../../packages/music/demo";
import { useWorkbenchContext } from "../hooks/WorkbenchContext";
import type { LeadReview } from "../../packages/music/lead-cleanup";

const reasons: Record<LeadReview["reason"], string> = {
  percussive: "疑似敲击，起音后迅速衰减",
  partial: "疑似低音的同步泛音",
  isolated: "弱而孤立的短高音",
  octave: "低音移高八度后产生突跳",
  spike: "短音偏离前后旋律",
  damped: "疑似闷音，起音有明确音高",
  transition: "疑似滑音经过，前后音高连续",
  resonant: "稳定音尾",
  sustain: "同音延续，缺少新的起音",
  shortTone: "有音高的短促跳音，按原时值收音",
  reattack: "同音出现新起音，保留重弹",
  protected: "已按选择绕过筛选",
};
const actions = { skip: "跳过", retain: "保留候选", join: "延续前音" };

export default function LeadReviewPanel() {
  const c = useWorkbenchContext();
  const [all, setAll] = useState(false);
  const review = c.generation?.review;
  if (
    !review ||
    review.arrangementId !== c.project.arrangement?.id ||
    c.generation?.projectId !== c.project.id
  )
    return null;
  const rows = review.rows;
  return (
    <section className="lead-review" aria-label="短音复核">
      <header>
        <strong>短音复核 · {rows.length} 处</strong>
        <span>{review.audio ? "原录音与音符" : "仅音符关系"}</span>
        {!!c.protectedAttacks.size && (
          <button
            className="text-button"
            onClick={() => c.setProtectedAttacks(new Set())}
          >
            重置豁免（{c.protectedAttacks.size}）
          </button>
        )}
      </header>
      <p>
        点击时间定位到原始起音。勾选后，下次生成会绕过这一处筛选，最终选音仍受指法和难度限制。仅在当前工程打开期间有效。
      </p>
      {(all ? rows : rows.slice(0, 12)).map((row) => (
        <div className="lead-review-row" key={row.id}>
          <button
            className="text-button"
            onClick={() => c.seek(row.start)}
            aria-label={"定位到 " + row.start.toFixed(2) + " 秒"}
          >
            {row.start.toFixed(2)} s · {noteName(row.midi)}
          </button>
          <span>
            {reasons[row.reason]} · {actions[row.action]}
          </span>
          {row.action !== "retain" || row.reason === "protected" ? (
            <label className="inline-check">
              <input
                type="checkbox"
                disabled={!!c.busy}
                checked={c.protectedAttacks.has(row.id)}
                onChange={(e) => {
                  const next = new Set(c.protectedAttacks);
                  if (e.target.checked) next.add(row.id);
                  else next.delete(row.id);
                  c.setProtectedAttacks(next);
                }}
              />
              下次不筛
            </label>
          ) : null}
        </div>
      ))}
      {rows.length > 12 && (
        <button className="text-button" onClick={() => setAll(!all)}>
          {all ? "收起" : "查看全部 " + rows.length + " 处"}
        </button>
      )}
    </section>
  );
}
