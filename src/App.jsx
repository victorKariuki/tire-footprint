import React, { useState, useMemo, useCallback } from 'react';

const MAX_DEPTH = 10;
const COND_COLOR = { worn: '#e24b4a', fair: '#ef9f27', good: '#639922' };
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
const cnd = (d, th) => d < th.worn ? 'worn' : d < th.fair ? 'fair' : 'good';

/* ── tire size classes — realistic mm dimensions ──
   w  = tread contact width
   h  = contact patch length  (h ≈ 1.6–1.8× w for loaded tires)
   track = axle center-to-center  (0 = single center tire)
   gap = dual tire spacing (inner faces) */
const SZ = {
  moto:  { track: 0,    w: 120, h: 200 },                   // 120/70ZR17 motorcycle
  tuk:   { track: 1000, w: 100, h: 170 },                   // 4.00-8 tuk-tuk rear
  tukF:  { track: 0,    w: 90,  h: 155 },                   // 3.50-10 tuk-tuk front
  car:   { track: 1550, w: 205, h: 350 },                   // 205/55R16
  carC:  { track: 0,    w: 205, h: 350 },                   // car tire, centered
  steer: { track: 2040, w: 295, h: 500 },                   // 295/80R22.5
  dual:  { track: 1830, w: 275, h: 470, gap: 35 },          // 275/80R22.5 ×2
  tag:   { track: 1830, w: 275, h: 470 },                   // pusher / tag single
  tagC:  { track: 0,    w: 275, h: 470 },                   // truck tire, centered
  bus:   { track: 2050, w: 275, h: 470 },                   // coach tire
  busC:  { track: 0,    w: 275, h: 470 },                   // bus tire, centered
};

/* ── rule engine ── */

/* Which tire counts are allowed for a given axle position? */
function allowedCounts(idx, counts) {
  if (counts.length === 1) return [1, 2, 4];      // trailer: anything
  if (idx === 0) return [1, 2];                    // front axle: steer or single
  if (counts[0] === 1) return [1, 2];              // moto/tuk family: no duals
  if (counts[0] === 2 && counts.length <= 2) return [1, 2, 4]; // car: allow 1T rear
  return [2, 4];                                   // bus/truck: no single tires
}

function detectClass(counts) {
  if (counts.length === 1) return 'trailer';
  const max = Math.max(...counts);
  if (max === 1) return 'moto';
  if (counts[0] === 1 && counts.length === 2 && counts[1] === 2) return 'tuk';
  if (max <= 2 && counts.length <= 2) return 'car';
  if (max <= 2 && counts.length >= 3) return 'bus';
  return 'truck';
}

function axleSizeRule(n, vc, idx, counts) {
  if (vc === 'moto') return 'moto';
  if (vc === 'tuk') return idx === 0 ? 'tukF' : 'tuk';
  if (vc === 'car') return n === 1 ? 'carC' : 'car';
  if (vc === 'bus') return n === 1 ? 'busC' : 'bus';
  if (vc === 'trailer') return n === 4 ? 'dual' : n === 1 ? 'tagC' : 'tag';
  // truck: decide by per-axle tire count
  if (n === 4) return 'dual';
  if (n === 1) return 'tagC';
  const firstHeavy = counts.findIndex(c => c === 4);
  if (firstHeavy === -1 || idx < firstHeavy) return 'steer';
  return 'tag';
}

function computeGaps(counts, vc) {
  const n = counts.length;
  if (n <= 1) return [];
  switch (vc) {
    case 'moto': return [1400];
    case 'tuk': return [2000];
    case 'car': return [2700];
    case 'bus': {
      const g = [6000];
      for (let i = 2; i < n; i++) g.push(1400);
      return g;
    }
    case 'truck': {
      const firstHeavy = counts.findIndex(c => c === 4);
      const steers = firstHeavy === -1 ? 1 : firstHeavy;
      const g = [];
      for (let i = 1; i < n; i++) {
        if (i < steers) g.push(1500);
        else if (i === steers) g.push(Math.max(2000, 4800 - 1500 * (steers - 1)));
        else g.push(1370);
      }
      return g;
    }
    case 'trailer': {
      const g = [];
      for (let i = 1; i < n; i++) g.push(1370);
      return g;
    }
    default: return Array(n - 1).fill(2000);
  }
}

function describeLayout(counts, vc) {
  switch (vc) {
    case 'moto': return 'Motorcycle';
    case 'tuk': return 'Tuk-tuk / Auto rickshaw';
    case 'car': return 'Passenger vehicle';
    case 'bus': { const t = counts.reduce((a, b) => a + b, 0); return `${t}×2 Bus / Coach`; }
    case 'trailer': return counts.length === 1 ? 'Single-axle trailer' : `${counts.length}-axle trailer`;
    case 'truck': {
      const t = counts.reduce((a, b) => a + b, 0);
      const d = counts.filter(c => c === 4).reduce((a, c) => a + c, 0);
      return `${t}×${d} Truck`;
    }
    default: return counts.join('-');
  }
}

/* helpers */
const freshTreads = (counts) => counts.map(n => {
  const t = () => ({ depth: MAX_DEPTH });
  if (n === 1) return { center: [t()] };
  if (n === 4) return { left: [t(), t()], right: [t(), t()] };
  return { left: [t()], right: [t()] };
});

function buildTreads(newCounts, prevTreads) {
  return newCounts.map((n, i) => {
    const prev = prevTreads[i];
    const t = () => ({ depth: MAX_DEPTH });
    if (n === 1) return { center: [prev?.center?.[0] ?? prev?.left?.[0] ?? t()] };
    if (n === 4) return {
      left: [prev?.left?.[0] ?? t(), prev?.left?.[1] ?? t()],
      right: [prev?.right?.[0] ?? t(), prev?.right?.[1] ?? t()],
    };
    return {
      left: [prev?.left?.[0] ?? t()],
      right: [prev?.right?.[0] ?? t()],
    };
  });
}
const axleYs = gaps => gaps.reduce((a, g) => [...a, a[a.length - 1] + g], [0]);

function tirePositions(n, sz) {
  const { track, w, gap = 0 } = sz;
  if (n === 1) return [
    { x: 0, side: 'center', idx: 0 },
  ];
  if (n === 2) return [
    { x: -track / 2, side: 'left',  idx: 0 },
    { x:  track / 2, side: 'right', idx: 0 },
  ];
  const off = gap / 2 + w / 2;
  return [
    { x: -track / 2 - off, side: 'left',  idx: 0 },
    { x: -track / 2 + off, side: 'left',  idx: 1 },
    { x:  track / 2 - off, side: 'right', idx: 1 },
    { x:  track / 2 + off, side: 'right', idx: 0 },
  ];
}

/* ── main ── */
export default function App() {
  const [th, setTh] = useState({ worn: 3, fair: 6 });
  const [counts, setCounts] = useState([2, 2]);
  const [treads, setTreads] = useState(() => freshTreads([2, 2]));
  const [sel, setSel] = useState(null);
  const [showCfg, setShowCfg] = useState(false);

  const vc = useMemo(() => detectClass(counts), [counts]);
  const sizes = useMemo(() => counts.map((n, i) => axleSizeRule(n, vc, i, counts)), [counts, vc]);
  const gaps = useMemo(() => computeGaps(counts, vc), [counts, vc]);
  const ys = useMemo(() => axleYs(gaps), [gaps]);
  const label = useMemo(() => describeLayout(counts, vc), [counts, vc]);
  const id = counts.join('-');

  const updateCounts = useCallback((newCounts) => {
    setCounts(newCounts);
    setTreads(prev => buildTreads(newCounts, prev));
    setSel(null);
  }, []);

  const maxAxles = counts[0] === 1 ? 2 : 6;

  const addAxle = useCallback(() => {
    if (counts.length >= maxAxles) return;
    updateCounts([...counts, 2]);
  }, [counts, maxAxles, updateCounts]);

  const insertAxle = useCallback((afterIdx) => {
    if (counts.length >= maxAxles) return;
    const nc = [...counts];
    nc.splice(afterIdx + 1, 0, 2);
    updateCounts(nc);
  }, [counts, maxAxles, updateCounts]);

  const removeAxle = useCallback((idx) => {
    if (counts.length <= 1) return;
    const i = typeof idx === 'number' ? idx : counts.length - 1;
    updateCounts(counts.filter((_, j) => j !== i));
  }, [counts, updateCounts]);

  const setTireCount = useCallback((idx, n) => {
    let nc = counts.map((c, i) => i === idx ? n : c);
    // switching front to 1T → downgrade any 4T behind it to 2T
    if (idx === 0 && n === 1) nc = nc.map((c, i) => i > 0 && c === 4 ? 2 : c);
    // switching front to 2T → upgrade any 1T behind it to 2T
    if (idx === 0 && n === 2) nc = nc.map((c, i) => i > 0 && c === 1 ? 2 : c);
    updateCounts(nc);
  }, [counts, updateCounts]);

  const setDepth = useCallback((ai, side, idx, d) => {
    setTreads(prev => prev.map((t, i) => {
      if (i !== ai) return t;
      const s = [...t[side]];
      s[idx] = { depth: clamp(d, 0, MAX_DEPTH) };
      return { ...t, [side]: s };
    }));
  }, []);

  const addBtnGap = 500;
  const canAdd = counts.length < maxAxles;

  const vb = useMemo(() => {
    const maxY = ys[ys.length - 1] || 0;
    const totalY = canAdd ? maxY + addBtnGap : maxY;
    const hw = Math.max(...counts.map((n, i) => {
      const sz = SZ[sizes[i]];
      if (n === 1) return sz.w;
      return n === 2
        ? sz.track / 2 + sz.w
        : sz.track / 2 + (sz.gap || 0) / 2 + sz.w * 1.5;
    }));
    const px = hw + 400, py = Math.max(500, totalY * 0.08 + 300);
    return { x: -px, y: -py, w: px * 2, h: totalY + py * 2 };
  }, [counts, sizes, ys, canAdd]);

  const sd = sel && treads[sel.ai]?.[sel.side]?.[sel.idx];
  const sdD = sd?.depth ?? MAX_DEPTH;
  const sdC = cnd(sdD, th);
  const sdLabel = sel ? (() => {
    const a = `Axle ${sel.ai + 1}`;
    const s = sel.side[0].toUpperCase() + sel.side.slice(1);
    if (sel.side === 'center') return `${a} · Center`;
    return counts[sel.ai] === 4
      ? `${a} · ${s} ${sel.idx === 0 ? 'Outer' : 'Inner'}`
      : `${a} · ${s}`;
  })() : '';

  return (
    <>
      <style>{CSS}</style>
      <div className="root">

        {/* ── EDITOR PANEL ── */}
        <aside className="panel">
          <header className="panel-hd">
            <span className="panel-title">tire footprint</span>
            <button className="btn-sm" onClick={() => setShowCfg(s => !s)}>
              {showCfg ? '← back' : '⚙'}
            </button>
          </header>

          {showCfg ? (
            <ThresholdEditor th={th} onChange={setTh} />
          ) : (
            <div className="panel-body">
              {/* ── axle editor ── */}
              <div className="axle-editor">
                <div className="axle-header">
                  <span className="cfg-group-label">axles · {id}</span>
                </div>
                {counts.map((n, i) => {
                  const allowed = allowedCounts(i, counts);
                  return (
                    <React.Fragment key={i}>
                      {/* insert-between + button */}
                      {i > 0 && canAdd && (
                        <button className="sidebar-insert-btn" onClick={() => insertAxle(i - 1)}>
                          <span className="sidebar-insert-line" />
                          <span className="sidebar-insert-plus">+</span>
                          <span className="sidebar-insert-line" />
                        </button>
                      )}
                      <div className="axle-row">
                        <span className="axle-tag">A{i + 1}</span>
                        <div className="seg">
                          {[1, 2, 4].map(v => {
                            const ok = allowed.includes(v);
                            return (
                              <button key={v}
                                className={`seg-btn${n === v ? ' seg-on' : ''}${!ok ? ' seg-off' : ''}`}
                                disabled={!ok}
                                onClick={() => setTireCount(i, v)}>
                                {v}T
                              </button>
                            );
                          })}
                        </div>
                        <span className="axle-sz">{sizes[i]}</span>
                        {counts.length > 1 && (
                          <button className="axle-rm" onClick={() => removeAxle(i)}>×</button>
                        )}
                      </div>
                    </React.Fragment>
                  );
                })}
                {/* append axle button */}
                {canAdd && (
                  <button className="sidebar-insert-btn" onClick={addAxle}>
                    <span className="sidebar-insert-line" />
                    <span className="sidebar-insert-plus">+</span>
                    <span className="sidebar-insert-line" />
                  </button>
                )}
                <span className="vc-label">{label}</span>
              </div>

              {/* tread pills */}
              <div className="tread-section">
                <span className="cfg-group-label">tread depth</span>
                {counts.map((n, ai) => (
                  <div key={ai} className="axle-pills">
                    <span className="axle-tag">A{ai + 1}</span>
                    <div className="pills">
                      {(n === 1 ? ['center'] : ['left', 'right']).flatMap(side =>
                        Array.from({ length: n === 4 ? 2 : 1 }, (_, idx) => {
                          const d = treads[ai]?.[side]?.[idx]?.depth ?? 0;
                          const c = cnd(d, th);
                          const on = sel?.ai === ai && sel?.side === side && sel?.idx === idx;
                          const pos = n === 4 ? (idx === 0 ? 'O' : 'I') : '';
                          return (
                            <button key={`${side}${idx}`}
                              className={`pill${on ? ' pill-on' : ''}`}
                              style={{ borderColor: COND_COLOR[c] }}
                              onClick={() => setSel({ ai, side, idx })}>
                              <span className="pill-dot" style={{ background: COND_COLOR[c] }} />
                              <span className="pill-side">{side === 'center' ? 'C' : side[0].toUpperCase()}{pos}</span>
                              <span className="pill-val">{d.toFixed(1)}</span>
                            </button>
                          );
                        }),
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </aside>

        {/* ── SVG CANVAS ── */}
        <main className="canvas">
          <Legend th={th} />
          <div className="canvas-label">{label}</div>
          <svg width="100%" height="100%"
            viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
            preserveAspectRatio="xMidYMid meet">
            <defs>
              <pattern id="gr" width="500" height="500" patternUnits="userSpaceOnUse">
                <path d="M500 0L0 0 0 500" fill="none" stroke="var(--brd3)" strokeWidth="4" />
              </pattern>
            </defs>
            <rect x={vb.x} y={vb.y} width={vb.w} height={vb.h} fill="url(#gr)" />
            <line x1="0" y1={vb.y} x2="0" y2={vb.y + vb.h}
              stroke="var(--brd2)" strokeWidth="8" strokeDasharray="40,40" opacity=".4" />
            <path d={`M-160 ${vb.y + 120} L0 ${vb.y + 40} L160 ${vb.y + 120}`}
              fill="none" stroke="var(--txt3)" strokeWidth="16"
              strokeLinecap="round" strokeLinejoin="round" />

            {counts.map((n, ai) => {
              const sz = SZ[sizes[ai]];
              const y = ys[ai];
              const ts = tirePositions(n, sz);
              return (
                <g key={ai}>
                  {sz.track > 0 && <line x1={-sz.track / 2} y1={y} x2={sz.track / 2} y2={y}
                    stroke="var(--brd1)" strokeWidth="28" strokeLinecap="round" />}
                  {ts.map((tp, ti) => {
                    const d = treads[ai][tp.side][tp.idx]?.depth ?? 0;
                    const c = cnd(d, th);
                    const col = COND_COLOR[c];
                    return (
                      <g key={ti} style={{ cursor: 'pointer' }}
                        onClick={() => setSel({ ai, side: tp.side, idx: tp.idx })}>
                        <TireSVG x={tp.x} y={y} w={sz.w} h={sz.h} depth={d} col={col} />
                        <text x={tp.x} y={y + sz.h / 2 + 65}
                          textAnchor="middle" fontSize="56" fontWeight="500" fill={col}>
                          {d.toFixed(1)}
                        </text>
                      </g>
                    );
                  })}
                  {/* axle label + always-visible × remove badge */}
                  <text x={vb.x + 40} y={y + 22} fontSize="56" fill="var(--txt3)">
                    A{ai + 1}
                  </text>
                  {counts.length > 1 && (
                    <g className="axle-remove-btn" style={{ cursor: 'pointer' }}
                       onClick={(e) => { e.stopPropagation(); removeAxle(ai); }}>
                      <circle cx={vb.x + 220} cy={y + 6} r="36"
                        fill="var(--bg1)" stroke="var(--brd2)" strokeWidth="4" />
                      <line x1={vb.x + 220 - 14} y1={y + 6 - 14} x2={vb.x + 220 + 14} y2={y + 6 + 14}
                        stroke="var(--txt3)" strokeWidth="6" strokeLinecap="round" />
                      <line x1={vb.x + 220 + 14} y1={y + 6 - 14} x2={vb.x + 220 - 14} y2={y + 6 + 14}
                        stroke="var(--txt3)" strokeWidth="6" strokeLinecap="round" />
                    </g>
                  )}
                </g>
              );
            })}

            {/* ── Insert axle buttons between axles ── */}
            {canAdd && counts.length >= 2 && counts.map((_, ai) => {
              if (ai === counts.length - 1) return null;
              const midY = (ys[ai] + ys[ai + 1]) / 2;
              return (
                <g key={`ins-${ai}`} style={{ cursor: 'pointer' }}
                   onClick={(e) => { e.stopPropagation(); insertAxle(ai); }}>
                  <circle cx={0} cy={midY} r="56"
                    fill="var(--bg1)" stroke="var(--brd2)" strokeWidth="4"
                    strokeDasharray="12,8" />
                  <line x1={0} y1={midY - 22} x2={0} y2={midY + 22}
                    stroke="var(--txt3)" strokeWidth="7" strokeLinecap="round" />
                  <line x1={-22} y1={midY} x2={22} y2={midY}
                    stroke="var(--txt3)" strokeWidth="7" strokeLinecap="round" />
                </g>
              );
            })}

            {/* ── Add axle button at end ── */}
            {canAdd && (() => {
              const lastSz = SZ[sizes[sizes.length - 1]] || SZ.car;
              const btnY = (ys[ys.length - 1] || 0) + lastSz.h / 2 + addBtnGap;
              return (
                <g style={{ cursor: 'pointer' }} onClick={addAxle}>
                  {/* dashed connector line from last axle */}
                  <line x1={0} y1={(ys[ys.length - 1] || 0) + lastSz.h / 2 + 80}
                    x2={0} y2={btnY - 80}
                    stroke="var(--brd2)" strokeWidth="6"
                    strokeDasharray="16,12" opacity=".4" />
                  {/* dashed circle */}
                  <circle cx={0} cy={btnY} r="72"
                    fill="var(--bg1)" stroke="var(--brd2)" strokeWidth="5"
                    strokeDasharray="14,10" />
                  {/* + sign */}
                  <line x1={0} y1={btnY - 28} x2={0} y2={btnY + 28}
                    stroke="var(--txt3)" strokeWidth="8" strokeLinecap="round" />
                  <line x1={-28} y1={btnY} x2={28} y2={btnY}
                    stroke="var(--txt3)" strokeWidth="8" strokeLinecap="round" />
                </g>
              );
            })()}
          </svg>

          {/* ── SLIDER MODAL ── */}
          {sel && (
            <div className="modal-bg" onClick={() => setSel(null)}>
              <div className="modal" onClick={e => e.stopPropagation()}>
                <div className="modal-hd">
                  <span>{sdLabel}</span>
                  <button className="btn-x" onClick={() => setSel(null)}>✕</button>
                </div>
                <div className="modal-body">
                  <div className="depth-num" style={{ color: COND_COLOR[sdC] }}>
                    {sdD.toFixed(1)}<span className="depth-unit">mm</span>
                  </div>
                  <span className="cond-tag" style={{ background: COND_COLOR[sdC] }}>
                    {sdC}
                  </span>
                  <input type="range" className="depth-slider"
                    min="0" max={MAX_DEPTH} step="0.1" value={sdD}
                    onChange={e => setDepth(sel.ai, sel.side, sel.idx, +e.target.value)}
                    style={{
                      '--pct': `${(sdD / MAX_DEPTH) * 100}%`,
                      '--clr': COND_COLOR[sdC],
                    }} />
                  <div className="slider-ends">
                    <span>0</span><span>{MAX_DEPTH} mm</span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>
    </>
  );
}

/* ── Realistic tire contact patch SVG ── */
function TireSVG({ x, y, w, h, depth, col }) {
  const hw = w / 2, hh = h / 2;
  const r = Math.min(w * 0.18, h * 0.12);
  const tx = x - hw, ty = y - hh;
  const wearPct = clamp(depth / MAX_DEPTH, 0, 1);

  // groove positions (fraction of width from center)
  const grooveW = w * 0.035;
  const grooves = [0, 0.28, -0.28]; // center + 2 circumferential
  // sipe geometry
  const sipeCount = Math.round(h / (w * 0.22));
  const sipeInset = w * 0.12;
  const sipeGap = (h - 2 * r) / (sipeCount + 1);

  return (
    <g>
      {/* sidewall shadow */}
      <rect x={tx - 4} y={ty - 4} width={w + 8} height={h + 8} rx={r + 4}
        fill="#000" opacity=".12" />
      {/* outer casing */}
      <rect x={tx} y={ty} width={w} height={h} rx={r}
        fill="#1a1a1a" />
      {/* tread band */}
      <rect x={tx + w * .06} y={ty + r * .5} width={w * .88} height={h - r} rx={r * .6}
        fill="#2a2a2a" />
      {/* shoulder ribs — left & right edges */}
      <rect x={tx + w * .04} y={ty + r * .7} width={w * .08} height={h - r * 1.4} rx="3"
        fill="#333" />
      <rect x={tx + w * .88} y={ty + r * .7} width={w * .08} height={h - r * 1.4} rx="3"
        fill="#333" />
      {/* circumferential grooves */}
      {grooves.map((off, gi) => (
        <rect key={gi}
          x={x + off * w - grooveW / 2} y={ty + r * .8}
          width={grooveW} height={h - r * 1.6} rx="2"
          fill="#111" opacity=".7" />
      ))}
      {/* lateral sipes — angled like real tread */}
      {Array.from({ length: sipeCount }, (_, si) => {
        const sy = ty + r + sipeGap * (si + 1);
        const ang = (si % 2 === 0 ? 1 : -1) * w * 0.06;
        return (
          <g key={si} opacity=".5">
            {/* left block sipes */}
            <line x1={tx + sipeInset} y1={sy + ang}
              x2={x - w * 0.17} y2={sy - ang}
              stroke="#111" strokeWidth={w * 0.018} strokeLinecap="round" />
            {/* right block sipes */}
            <line x1={x + w * 0.17} y1={sy - ang}
              x2={tx + w - sipeInset} y2={sy + ang}
              stroke="#111" strokeWidth={w * 0.018} strokeLinecap="round" />
          </g>
        );
      })}
      {/* tread wear overlay — fades grooves as depth decreases */}
      <rect x={tx + w * .06} y={ty + r * .5}
        width={w * .88} height={h - r} rx={r * .6}
        fill="#333" opacity={clamp(1 - wearPct, 0, 0.7)} />
      {/* condition color glow on the tread surface */}
      <rect x={tx + w * .1} y={ty + r}
        width={w * .8} height={h - r * 2} rx={r * .4}
        fill={col} opacity={0.12 + wearPct * 0.18} />
      {/* condition indicator stripe at bottom */}
      <rect x={tx + w * .15} y={ty + h - r * 1.2}
        width={w * .7} height={w * .06} rx="3"
        fill={col} opacity=".9" />
    </g>
  );
}

/* ── Threshold editor ── */
function ThresholdEditor({ th, onChange }) {
  const update = (key, v) => {
    if (key === 'worn') onChange({ worn: v, fair: Math.max(th.fair, v + 0.5) });
    else                onChange({ ...th, fair: v });
  };
  return (
    <div className="panel-body" style={{ gap: 18 }}>
      <p className="lbl" style={{ lineHeight: 1.6 }}>
        adjust tread-depth thresholds for condition classification
      </p>
      <div className="field-col">
        <label className="lbl">worn below</label>
        <input type="range" className="depth-slider" min="1" max={th.fair - 0.5} step="0.5"
          value={th.worn}
          onChange={e => update('worn', +e.target.value)}
          style={{ '--pct': `${((th.worn - 1) / (th.fair - 1.5)) * 100}%`, '--clr': COND_COLOR.worn }} />
        <span className="val-note" style={{ color: COND_COLOR.worn }}>&lt; {th.worn} mm → worn</span>
      </div>
      <div className="field-col">
        <label className="lbl">fair below</label>
        <input type="range" className="depth-slider" min={th.worn + 0.5} max="9" step="0.5"
          value={th.fair}
          onChange={e => update('fair', +e.target.value)}
          style={{ '--pct': `${((th.fair - th.worn - 0.5) / (8.5 - th.worn)) * 100}%`, '--clr': COND_COLOR.fair }} />
        <span className="val-note" style={{ color: COND_COLOR.fair }}>{th.worn}–{th.fair} mm → fair</span>
      </div>
      <span className="val-note" style={{ color: COND_COLOR.good }}>≥ {th.fair} mm → good</span>
    </div>
  );
}

/* ── Legend ── */
function Legend({ th }) {
  return (
    <div className="legend">
      {[['good', `≥${th.fair}mm`], ['fair', `${th.worn}–${th.fair}mm`], ['worn', `<${th.worn}mm`]].map(([k, l]) => (
        <span key={k} className="legend-i">
          <span className="legend-dot" style={{ background: COND_COLOR[k] }} />{l}
        </span>
      ))}
    </div>
  );
}

/* ── styles ── */
const CSS = `
:root{--bg1:#fff;--bg2:#f8f9fa;--txt1:#111;--txt2:#666;--txt3:#999;--brd1:#666;--brd2:#ccc;--brd3:#e5e5e5;--mono:'SF Mono','Fira Code',monospace}
*{box-sizing:border-box;margin:0}
.root{display:flex;flex-direction:column;height:100vh;height:100dvh;font-family:var(--mono);color:var(--txt1);background:var(--bg1)}
.panel{display:flex;flex-direction:column;flex-shrink:0;border-bottom:.5px solid var(--brd3);overflow:hidden;min-height:40vh;max-height:60vh}
.canvas{flex:1;position:relative;overflow:hidden;background:var(--bg2);min-height:30vh}
@media(min-width:768px){
  .root{flex-direction:row}
  .panel{width:380px;height:100vh;height:100dvh;border-right:.5px solid var(--brd3);border-bottom:none;order:1;min-height:unset;max-height:unset}
  .canvas{order:2;height:100vh;height:100dvh;min-height:unset}
}
.panel-hd{padding:14px 18px;border-bottom:.5px solid var(--brd3);display:flex;align-items:center;gap:10px;background:var(--bg1);position:sticky;top:0;z-index:10}
.panel-title{font-size:13px;font-weight:600;flex:1}
.panel-body{flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:14px;display:flex;flex-direction:column;gap:14px}
.btn-sm{font-size:12px;color:var(--txt2);background:none;border:.5px solid var(--brd2);border-radius:6px;padding:4px 10px;cursor:pointer;font-family:var(--mono);min-height:36px}
.btn-x{background:none;border:none;cursor:pointer;color:var(--txt3);font-size:16px;line-height:1;min-width:36px;min-height:36px;display:flex;align-items:center;justify-content:center}
.lbl{font-size:10px;color:var(--txt3)}
.field-col{display:flex;flex-direction:column;gap:6px}
.val-note{font-size:11px;font-weight:500}
.cfg-group{display:flex;flex-direction:column;gap:6px}
.cfg-group-label{font-size:10px;color:var(--txt3);text-transform:uppercase;letter-spacing:.5px;font-weight:500}
.cfg-list{display:flex;flex-direction:column;gap:4px}
.cfg-btn{display:flex;align-items:center;gap:10px;padding:6px 10px;background:var(--bg2);border:1.5px solid var(--brd3);border-radius:8px;cursor:pointer;font-family:var(--mono);text-align:left;transition:all .12s}
.cfg-btn:hover{border-color:var(--brd2);background:var(--bg1)}
.cfg-active{border-color:var(--txt1);background:var(--bg1);box-shadow:0 0 0 1px var(--txt1)}
.cfg-text{display:flex;flex-direction:column;gap:1px;min-width:0}
.cfg-id{font-size:12px;font-weight:600;color:var(--txt1)}
.cfg-name{font-size:10px;color:var(--txt3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mini-svg{width:56px;height:32px;flex-shrink:0}
.axle-editor{display:flex;flex-direction:column;gap:8px}
.axle-header{display:flex;align-items:center;justify-content:space-between}
.axle-btns{display:flex;gap:4px}
.axle-row{display:flex;align-items:center;gap:8px;padding:4px 0}
.seg{display:flex;gap:0;border:.5px solid var(--brd2);border-radius:6px;overflow:hidden}
.seg-btn{font-size:11px;font-family:var(--mono);padding:6px 12px;border:none;background:var(--bg2);color:var(--txt2);cursor:pointer;transition:all .1s;min-height:36px;min-width:36px}
.seg-btn:not(:last-child){border-right:.5px solid var(--brd2)}
.seg-on{background:var(--txt1);color:var(--bg1)}
.seg-off{opacity:.25;cursor:not-allowed}
.vc-label{font-size:11px;color:var(--txt2);font-weight:500;padding-top:4px}
.axle-sz{font-size:10px;color:var(--txt3);margin-left:auto}
.axle-rm{background:none;border:none;cursor:pointer;color:var(--txt3);font-size:16px;line-height:1;padding:0;font-family:var(--mono);flex-shrink:0;min-width:32px;min-height:32px;display:flex;align-items:center;justify-content:center;border-radius:50%;transition:all .12s}
.axle-rm:hover,.axle-rm:active{color:var(--txt1);background:var(--bg2)}
.sidebar-insert-btn{display:flex;align-items:center;gap:4px;width:100%;background:none;border:none;cursor:pointer;padding:4px 0;opacity:.5;transition:opacity .12s;min-height:28px}
.sidebar-insert-btn:hover,.sidebar-insert-btn:active{opacity:1}
.sidebar-insert-line{flex:1;height:0;border-top:1px dashed var(--brd2)}
.sidebar-insert-plus{font-size:11px;color:var(--txt3);font-family:var(--mono);line-height:1;width:20px;height:20px;display:flex;align-items:center;justify-content:center;border:1px dashed var(--brd2);border-radius:50%;flex-shrink:0}
.tread-section{display:flex;flex-direction:column;gap:8px;border-top:.5px solid var(--brd3);padding-top:14px;margin-top:4px}
.axle-pills{display:flex;align-items:center;gap:8px}
.axle-tag{font-size:10px;font-weight:600;color:var(--txt3);width:22px;flex-shrink:0}
.pills{display:flex;flex-wrap:wrap;gap:4px}
.pill{display:flex;align-items:center;gap:4px;font-family:var(--mono);font-size:11px;padding:5px 10px;background:var(--bg2);border:1.5px solid;border-radius:6px;cursor:pointer;transition:all .12s;min-height:36px}
.pill-on{box-shadow:0 0 0 2px var(--txt1)}
.pill-dot{width:7px;height:7px;border-radius:50%;flex-shrink:0}
.pill-side{color:var(--txt3);font-size:10px}
.pill-val{font-weight:500}
.canvas-label{position:absolute;top:12px;right:16px;z-index:5;font-size:11px;color:var(--txt2);background:var(--bg1);border:.5px solid var(--brd3);border-radius:6px;padding:6px 12px;font-weight:500}
.legend{position:absolute;top:12px;left:16px;z-index:5;display:flex;gap:14px;font-size:11px;color:var(--txt2);background:var(--bg1);border:.5px solid var(--brd3);border-radius:6px;padding:6px 12px}
.legend-i{display:flex;align-items:center;gap:5px}
.legend-dot{width:8px;height:8px;border-radius:50%;display:inline-block}
.modal-bg{position:fixed;inset:0;z-index:50;display:flex;align-items:flex-end;justify-content:center;background:rgba(0,0,0,.25)}
@media(min-width:768px){.modal-bg{align-items:center}}
.modal{background:var(--bg1);border-radius:16px 16px 0 0;width:100%;max-width:380px;overflow:hidden;box-shadow:0 -4px 30px rgba(0,0,0,.12)}
@media(min-width:768px){.modal{border-radius:16px}}
.modal-hd{padding:14px 18px;border-bottom:.5px solid var(--brd3);display:flex;justify-content:space-between;align-items:center;font-size:13px;font-weight:500}
.modal-body{padding:24px 20px 28px;display:flex;flex-direction:column;align-items:center;gap:14px}
.depth-num{font-size:42px;font-weight:600;font-family:var(--mono);line-height:1}
.depth-unit{font-size:18px;font-weight:400;margin-left:4px}
.cond-tag{font-size:11px;font-weight:600;color:#fff;padding:3px 14px;border-radius:20px;text-transform:uppercase;letter-spacing:.5px}
.depth-slider{-webkit-appearance:none;appearance:none;width:100%;height:6px;border-radius:3px;background:linear-gradient(to right,var(--clr) var(--pct,50%),var(--brd3) var(--pct,50%));outline:none;cursor:pointer}
.depth-slider::-webkit-slider-thumb{-webkit-appearance:none;appearance:none;width:22px;height:22px;border-radius:50%;background:var(--clr,var(--txt1));border:2px solid var(--bg1);box-shadow:0 1px 4px rgba(0,0,0,.2);cursor:pointer}
.depth-slider::-moz-range-thumb{width:22px;height:22px;border-radius:50%;background:var(--clr,var(--txt1));border:2px solid var(--bg1);box-shadow:0 1px 4px rgba(0,0,0,.2);cursor:pointer}
.slider-ends{width:100%;display:flex;justify-content:space-between;font-size:10px;color:var(--txt3)}
`;
