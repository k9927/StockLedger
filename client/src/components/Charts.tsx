import { useEffect, useRef, useState } from 'react';
import { fmtNum } from './ui';

/** Width of an element, tracked as it resizes, so SVG text renders at true size. */
function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Round an axis maximum up to 1, 2 or 5 × a power of ten, and return ~4 ticks. */
function niceTicks(max: number): number[] {
  if (max <= 0) return [0, 1];
  const rough = max / 4;
  const pow = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= rough)!;
  const ticks: number[] = [];
  for (let v = 0; v < max + step; v += step) ticks.push(v);
  return ticks;
}

/** A bar whose data end (the top) is rounded and whose baseline end stays square. */
function barPath(x: number, y: number, w: number, h: number, r = 4) {
  if (h <= 0) return '';
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h} V${y + rr} Q${x},${y} ${x + rr},${y} H${x + w - rr} Q${x + w},${y} ${x + w},${y + rr} V${y + h} Z`;
}

const shortDate = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const weekLabel = (ymd: string) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return shortDate.format(new Date(y, m - 1, d));
};

export interface WeekPoint {
  week_start: string;
  receipts: number;
  issues: number;
}

const SERIES = [
  { key: 'receipts', label: 'Received', color: 'var(--series-1)' },
  { key: 'issues', label: 'Issued', color: 'var(--series-2)' },
] as const;

/** Receipts vs issues per week: grouped bars, one shared axis, hover for exact values. */
export function WeeklyVolumeChart({ data }: { data: WeekPoint[] }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);

  const height = 240;
  const m = { top: 12, right: 8, bottom: 28, left: 44 };
  const plotW = Math.max(0, width - m.left - m.right);
  const plotH = height - m.top - m.bottom;
  const ticks = niceTicks(Math.max(...data.map((d) => Math.max(d.receipts, d.issues)), 1));
  const yMax = ticks[ticks.length - 1];
  const y = (v: number) => m.top + plotH - (v / yMax) * plotH;
  const groupW = data.length ? plotW / data.length : 0;
  const barW = Math.max(4, Math.min(22, groupW * 0.28));
  const gap = 2;

  return (
    <div className="chart">
      <div className="chart-toolbar">
        <div className="legend">
          {SERIES.map((s) => (
            <span key={s.key} className="legend-item">
              <span className="legend-swatch" style={{ background: s.color }} />
              {s.label}
            </span>
          ))}
        </div>
        <button className="btn btn-ghost btn-small" onClick={() => setAsTable((v) => !v)}>
          {asTable ? 'Show chart' : 'Show table'}
        </button>
      </div>

      {asTable ? (
        <table className="table compact">
          <thead>
            <tr>
              <th>Week starting</th>
              <th className="num">Received (units)</th>
              <th className="num">Issued (units)</th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.week_start}>
                <td>{weekLabel(d.week_start)}</td>
                <td className="num">{fmtNum(d.receipts)}</td>
                <td className="num">{fmtNum(d.issues)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div ref={ref} className="chart-canvas" onMouseLeave={() => setHover(null)}>
          {width > 0 && (
            <svg width={width} height={height} role="img" aria-label="Units received and issued per week, last eight weeks">
              {ticks.map((t) => (
                <g key={t}>
                  <line x1={m.left} x2={width - m.right} y1={y(t)} y2={y(t)} className={t === 0 ? 'axis-line' : 'grid-line'} />
                  <text x={m.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="axis-text">
                    {fmtNum(t)}
                  </text>
                </g>
              ))}
              {data.map((d, i) => {
                const cx = m.left + groupW * i + groupW / 2;
                return (
                  <g key={d.week_start}>
                    {hover === i && <rect x={cx - groupW / 2 + 2} y={m.top} width={groupW - 4} height={plotH} className="hover-band" />}
                    {SERIES.map((s, k) => {
                      const v = d[s.key];
                      const x = k === 0 ? cx - barW - gap / 2 : cx + gap / 2;
                      return <path key={s.key} d={barPath(x, y(v), barW, y(0) - y(v))} fill={s.color} />;
                    })}
                    <text x={cx} y={height - 8} textAnchor="middle" className="axis-text">
                      {weekLabel(d.week_start)}
                    </text>
                    {/* Hit target: the whole week column, much larger than the bars. */}
                    <rect
                      x={cx - groupW / 2}
                      y={m.top}
                      width={groupW}
                      height={plotH}
                      fill="transparent"
                      onMouseEnter={() => setHover(i)}
                    />
                  </g>
                );
              })}
            </svg>
          )}
          {hover !== null && data[hover] && (
            <div
              className="tooltip"
              style={{
                left: Math.min(Math.max(m.left + groupW * hover + groupW / 2, 90), width - 90),
                top: 4,
              }}
            >
              <div className="tooltip-title">Week of {weekLabel(data[hover].week_start)}</div>
              {SERIES.map((s) => (
                <div key={s.key} className="tooltip-row">
                  <span className="legend-swatch" style={{ background: s.color }} />
                  <span>{s.label}</span>
                  <strong>{fmtNum(data[hover][s.key])}</strong>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export interface BreakdownRow {
  id: number;
  name: string;
  units_on_hand: number;
  items_in_stock: number;
}

/**
 * Ranked horizontal bars with the values written out beside them: a bar list doubles as its own
 * table, so no separate table view or tooltip is needed to read exact numbers.
 */
export function BreakdownBars({ rows, label }: { rows: BreakdownRow[]; label: string }) {
  const max = Math.max(...rows.map((r) => r.units_on_hand), 1);
  return (
    <ul className="bar-list" aria-label={label}>
      {rows.map((r) => (
        <li key={r.id} className="bar-row">
          <span className="bar-label" title={r.name}>
            {r.name}
          </span>
          <span className="bar-track">
            <span className="bar-fill" style={{ width: `${(r.units_on_hand / max) * 100}%` }} />
          </span>
          <span className="bar-value">
            <strong>{fmtNum(r.units_on_hand)}</strong> <span className="muted">units · {r.items_in_stock} items</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
