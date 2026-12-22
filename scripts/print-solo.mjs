import fs from "node:fs/promises";
import { chromium } from "playwright";

const [input, output, trim = "0"] = process.argv.slice(2);
if (!input || !output || !Number.isFinite(+trim) || +trim < 0)
  throw Error(
    "Usage: node scripts/print-solo.mjs project.json out.pdf [trimSeconds]",
  );
const p = JSON.parse(await fs.readFile(input, "utf8"));
const a = p.arrangement,
  score = a?.score;
if (
  !a?.performance?.actions?.length ||
  a.instrumentId !== "guitar" ||
  score.tempo.length !== 1 ||
  score.meter.length !== 1 ||
  score.meter[0].numerator !== 4 ||
  score.meter[0].denominator !== 4 ||
  score.beatOffsetSeconds
)
  throw Error("需要固定速度、4/4 拍、无时间偏移的吉他指弹编配");
const bpm = score.tempo[0].bpm,
  offset = score.pickupBeats ?? 0;
const esc = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
const ink = "#112e30",
  pine = "#136853",
  muted = "#516866",
  rust = "#ae4d1c";
const tab = a.performance.actions.map((n) => ({
  ...n,
  step: Math.round((n.beat - offset) * 4),
  end: 4 * (n.beat + n.durationBeats - offset),
}));
const groups = new Map();
for (const n of tab)
  if (n.strokeId) {
    if (!groups.has(n.strokeId)) groups.set(n.strokeId, n.step);
    n.step = groups.get(n.strokeId);
  }
const first = Math.floor(Math.min(...tab.map((n) => n.step)) / 16),
  last = Math.floor(Math.max(...tab.map((n) => n.step)) / 16);
const grips = a.performance.grips.map((g) => ({
  ...g,
  step: Math.round((g.beat - offset) * 4),
}));
const events = new Map(a.notes.map((n) => [n.id, n]));
const index = new Map(tab.map((n) => [n.id, n]));
const keys = [64, 59, 55, 50, 45, 40];
const occupied = new Set();
for (const n of tab) {
  const e = events.get(n.id),
    slot = n.step + "/" + n.string;
  if (
    !e ||
    e.pitch.midi !== keys[n.string - 1] + a.capo + n.fret ||
    Math.abs(e.start - (n.beat * 60) / bpm) > 0.001 ||
    Math.abs(e.duration - (n.durationBeats * 60) / bpm) > 0.001 ||
    occupied.has(slot) ||
    Math.abs(4 * (n.beat - offset) - n.step) > 0.95
  )
    throw Error("音符与谱面不匹配 " + n.id);
  occupied.add(slot);
}
function clock(k) {
  const s = Math.max(
    0,
    Math.round((((offset + k / 4) * 60) / bpm - Number(trim)) * 10),
  );
  return (
    String(Math.floor(s / 600)).padStart(2, "0") +
    ":" +
    ((s % 600) / 10).toFixed(1).padStart(4, "0")
  );
}
const num = (k) => String(k - first + 1).padStart(2, "0");
const txt = (
  x,
  y,
  t,
  size = 19,
  color = ink,
  weight = 500,
  anchor = "middle",
) =>
  `<text x="${x}" y="${y}" fill="${color}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}">${esc(t)}</text>`;
const rule = (x, y, u, v, c = ink, w = 1, dash = "") =>
  `<line x1="${x}" x2="${u}" y1="${y}" y2="${v}" stroke-width="${w}" stroke="${c}" stroke-dasharray="${dash || "none"}"/>`;
const box = (x, y, w, h, c) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="${c}"/>`;
const printed = new Set();
function system(row) {
  const bar = first + row * 2,
    count = Math.min(2, last - bar + 1);
  const left = 48,
    right = 1156,
    span = (right - left) / count,
    dx = (span - 32) / 16,
    top = 86,
    dy = 23;
  const x = (k) =>
    left +
    Math.floor((k - bar * 16) / 16) * span +
    23 +
    (((k % 16) + 16) % 16) * dx;
  const y = (s) => top + (s - 1) * dy;
  const start = bar * 16,
    stop = (bar + count) * 16;
  const ns = tab.filter((n) => n.step >= start && n.step < stop);
  let s = "";
  for (let j = 0; j < count; j++) {
    const b = bar + j,
      k = b * 16,
      l = left + j * span;
    s +=
      txt(l, 19, "第 " + num(b) + " 小节", 18, muted, 600, "start") +
      txt(l + 113, 19, clock(k), 18, muted, 500, "start");
    const ch = grips.filter((g) => g.step >= k && g.step < k + 16);
    const carry = grips
      .filter((g) => g.step < k && g.endBeat > offset + k / 4 + 0.001)
      .at(-1);
    if (carry && (!ch.length || ch[0].step >= k + 3))
      ch.unshift({ ...carry, step: k, name: "(" + carry.name + ")" });
    for (const [ci, g] of ch.entries()) {
      const next = ch[ci + 1],
        size = next && next.step - g.step <= 2 ? 19 : 23;
      s += txt(Math.min(x(g.step), l + span - 33), 49, g.name, size, pine, 700);
    }
    for (let q = 0; q < 4; q++) {
      const xx = x(k + 4 * q);
      s +=
        rule(xx, top - 7, xx, y(6) + 11, "#9fb4b0", 1.35, "4 5") +
        txt(xx, 229, q + 1, 18, muted, 600);
      for (let z = 1; z < 4; z++) {
        const cx = x(k + 4 * q + z);
        s += rule(
          cx,
          215,
          cx,
          z === 2 ? 225 : 220,
          "#728e87",
          z === 2 ? 1.7 : 1,
        );
      }
    }
  }
  for (let j = 1; j <= 6; j++)
    s +=
      txt(20, y(j) + 6, "eBGDAE"[j - 1], 18, muted, 600) +
      rule(left, y(j), right, y(j), "#6a817b", 1.2);
  for (let j = 0; j <= count; j++)
    s += rule(
      left + j * span,
      top,
      left + j * span,
      y(6),
      ink,
      j === count && bar + count > last ? 5 : 2,
    );
  if (bar + count > last) s += rule(right - 8, top, right - 8, y(6), ink, 1.6);
  const touched = new Set();
  for (const n of tab) {
    if (n.end <= start || n.step >= stop) continue;
    const xx = n.step < start ? left + 4 : x(n.step) + 11;
    const end = n.end >= stop ? right - 5 : x(n.end) - 11;
    if (end - xx > 4)
      s += rule(
        xx,
        y(n.string) + 5,
        end,
        y(n.string) + 5,
        n.role === "melody" ? "#4e9a85" : "#a6bcb4",
        3,
      );
  }
  for (const n of ns) {
    const xx = x(n.step),
      yy = y(n.string);
    if (n.strokeId && !touched.has(n.strokeId)) {
      touched.add(n.strokeId);
      const z = ns.filter((m) => m.strokeId === n.strokeId);
      const lo = y(Math.min(...z.map((m) => m.string))) - 9,
        hi = y(Math.max(...z.map((m) => m.string))) + 9;
      const u = xx - 15;
      const tip = n.stroke === "up" ? lo : hi,
        dir = n.stroke === "up" ? 1 : -1;
      s +=
        rule(u, lo, u, hi, rust, 2.6) +
        `<path d="M${u - 5} ${tip + dir * 10} L${u + 5} ${tip + dir * 10} L${u} ${tip} Z" fill="${rust}"/>`;
    }
    const prev = index.get(n.from);
    if (prev) {
      const leftNote = prev.step < start ? left : x(prev.step);
      s += `<path d="M${leftNote} ${yy - 11} Q${(xx + leftNote) / 2} ${yy - 25} ${xx} ${yy - 11}" fill="none" stroke="${rust}" stroke-width="2"/>`;
      s += txt(
        xx,
        72,
        n.kind === "hammer" ? "H" : n.kind === "pull" ? "P" : "S",
        20,
        rust,
        700,
      );
    }
    const melody = n.role === "melody";
    s +=
      box(xx - 10, yy - 10, 20, 21, melody ? "#e9f4ef" : "white") +
      txt(xx, yy + 7, n.fret, 22, melody ? pine : ink, 700);
    if (melody)
      s += txt(
        xx,
        256,
        (n.finger || "–") + (n.from ? "·" : n.rightFinger),
        18,
        muted,
        600,
      );
    printed.add(n.id);
  }
  s += txt(20, 229, "拍", 16, muted) + txt(20, 256, "指", 16, muted);
  return `<svg viewBox="0 0 1168 268" xmlns="http://www.w3.org/2000/svg">${s}</svg>`;
}
const rows = Math.ceil((last - first + 1) / 2),
  pages = Math.ceil(rows / 5);
let body = "";
for (let k = 0; k < pages; k++) {
  const lo = Math.ceil((rows * k) / pages),
    hi = Math.ceil((rows * (k + 1)) / pages);
  body += `<section><header><div><b>${esc(p.name)}</b>　吉他指弹</div><span>弦作　 STRINGCRAFT　 /　 ${k + 1} of ${pages}</span></header>
 <aside>4/4　 ♩ = ${Number(bpm.toFixed(2))}　　 变调夹　${a.capo ? a.capo + " 品" : "不夹"}　　 标准调弦　⑥ E A D G B E ①　　和弦与品位均相对变调夹</aside>
 <article>${Array.from({ length: hi - lo }, (_, j) => system(lo + j)).join("")}</article>
 <footer><strong>读谱</strong>　浅绿为旋律，短线表示延音，箭头表示扫弦，H 击弦，P 勾弦。括号内和弦沿用前一小节。<br><strong>指法</strong>　指法行只标旋律。左手 1 至 4 指，– 为空弦。右手 p 拇、i 食、m 中、a 无名指，· 不重拨。<br><strong>时间</strong>　按音频进度标记。首小节从首个发声音符起听，扫弦按同一拍位合并显示。</footer></section>`;
}
if (printed.size !== a.notes.length) throw Error("分页遗漏音符");
const html = `<!DOCTYPE html><html lang="zh"><meta charset="utf-8"><title>${esc(p.name)} · 吉他指弹</title><style>
 @page{size:A4;margin:0}*{box-sizing:border-box}body{margin:0;color:#132e2e;font:13px/1.5 'Microsoft YaHei UI','Microsoft YaHei',sans-serif;print-color-adjust:exact}
 section{width:210mm;height:296mm;padding:10mm 12mm 9mm;break-after:page;position:relative}section:last-child{break-after:auto}
 header{display:flex;justify-content:space-between;align-items:baseline;border-top:3px solid #226955;padding:6px 0 4px;color:#226955}b{font-size:24px;color:#113e31}span{font: bold 12px Arial;letter-spacing:1.3px}
 aside{font-size:13px;background:#f0f5f1;color:#233d38;padding:6px 10px}
 article{margin:3mm 0 0}svg{display:block;width:100%;margin-top:2mm;padding-bottom:1.6mm;border-bottom:1px solid #d4dfda;font-family:Arial,'Microsoft YaHei UI',sans-serif}
 footer{position:absolute;bottom:8mm;left:12mm;right:12mm;color:#47625c;font-size:12px;line-height:1.65}strong{color:#15624c}
 </style>${body}</html>`;
const browser = await chromium.launch(
  process.env.PLAYWRIGHT_CHANNEL
    ? { channel: process.env.PLAYWRIGHT_CHANNEL }
    : {},
);
try {
  const page = await browser.newPage();
  await page.setContent(html);
  await page.evaluate(() => document.fonts.ready);
  const gaps = await page
    .locator("section")
    .evaluateAll((xs) =>
      xs.map(
        (el) =>
          el.querySelector("footer").getBoundingClientRect().top -
          el.querySelector("article").getBoundingClientRect().bottom,
      ),
    );
  if (Math.min(...gaps) < 3) throw Error("页脚重叠 " + gaps);
  const pdf = await page.pdf({
    format: "A4",
    preferCSSPageSize: true,
    printBackground: true,
  });
  await fs.writeFile(output, pdf, { flag: "wx" });
  console.log(
    p.name,
    printed.size,
    "notes",
    last - first + 1,
    "bars",
    pages,
    "pages",
  );
} finally {
  await browser.close();
}
