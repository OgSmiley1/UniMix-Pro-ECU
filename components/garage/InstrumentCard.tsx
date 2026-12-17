import React from 'react';

interface Props {
  label: string;
  unit: string;
  value: number | null;
  min?: number;
  max?: number;
  freshnessMs?: number;
  trace?: number[];
  tone?: 'teal' | 'amber' | 'red' | 'ink';
  ecu?: string;
  showTrace?: boolean;
  /** Value is old (link down or not updated recently): shown dimmed. */
  stale?: boolean;
}

const toneMap = {
  teal: { ring: '#65D6C2', glow: 'rgba(101,214,194,0.35)', text: '#E7F8F4' },
  amber: { ring: '#F2B64A', glow: 'rgba(242,182,74,0.35)', text: '#FBECCB' },
  red: { ring: '#F26A6A', glow: 'rgba(242,106,106,0.35)', text: '#FCDADA' },
  ink: { ring: '#9EB7BF', glow: 'rgba(158,183,191,0.2)', text: '#D9E6EA' },
} as const;

/**
 * A single instrument readout: big value, short label, miniature trace.
 * The freshness dot goes dim within one poll interval of the last update.
 */
export const InstrumentCard: React.FC<Props> = ({
  label,
  unit,
  value,
  min = 0,
  max = 100,
  freshnessMs,
  trace = [],
  tone = 'teal',
  ecu,
  showTrace = true,
  stale = false,
}) => {
  const t = toneMap[tone];
  const fresh = freshnessMs !== undefined && freshnessMs < 800;
  const display =
    value === null || value === undefined || Number.isNaN(value)
      ? '—'
      : Math.abs(value) >= 100
        ? value.toFixed(0)
        : value.toFixed(1);
  const pct =
    value === null || value === undefined || Number.isNaN(value)
      ? 0
      : Math.max(0, Math.min(1, (value - min) / (max - min)));

  const traceD = React.useMemo(() => {
    if (trace.length < 2) return '';
    const w = 160;
    const h = 28;
    const yMin = Math.min(...trace);
    const yMax = Math.max(...trace);
    const yRange = yMax - yMin || 1;
    return trace
      .map((v, i) => {
        const x = (i / (trace.length - 1)) * w;
        const y = h - ((v - yMin) / yRange) * h;
        return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [trace]);

  return (
    <div
      className="relative rounded-2xl p-4 overflow-hidden"
      style={{
        background: 'linear-gradient(180deg, #152126 0%, #0D171B 100%)',
        border: '1px solid rgba(101,214,194,0.08)',
        boxShadow: fresh && !stale ? `0 0 0 1px ${t.glow}` : 'none',
        opacity: stale ? 0.38 : 1,
        filter: stale ? 'grayscale(0.8)' : 'none',
        transition: 'opacity 200ms',
      }}
      aria-label={stale ? `${label}: last known value, not live` : undefined}
    >
      <div className="flex items-start justify-between">
        <div>
          <div
            className="text-[9px] font-black tracking-[0.25em] uppercase"
            style={{ color: '#5B7680' }}
          >
            {label}
          </div>
          {ecu && (
            <div
              className="text-[8px] font-mono tracking-widest mt-0.5"
              style={{ color: '#3E5962' }}
            >
              {ecu}
            </div>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <span
            className="w-1.5 h-1.5 rounded-full"
            style={{
              background: fresh ? t.ring : '#304048',
              boxShadow: fresh ? `0 0 6px ${t.glow}` : 'none',
            }}
          />
          <span
            className="text-[8px] font-mono tracking-wider"
            style={{ color: fresh ? t.ring : '#4B6670' }}
          >
            {fresh ? 'LIVE' : 'STALE'}
          </span>
        </div>
      </div>
      <div className="flex items-baseline gap-2 mt-2">
        <div
          className="font-mono font-black tabular-nums tracking-tight"
          style={{ color: t.text, fontSize: '2.4rem', lineHeight: 1 }}
        >
          {display}
        </div>
        <div
          className="text-[10px] font-mono tracking-widest uppercase"
          style={{ color: '#5B7680' }}
        >
          {unit}
        </div>
      </div>
      {showTrace && (
        <svg
          className="mt-2"
          viewBox="0 0 160 28"
          width="100%"
          height="28"
          preserveAspectRatio="none"
        >
          <defs>
            <linearGradient id={`g-${label}`} x1="0" x2="1">
              <stop offset="0" stopColor={t.ring} stopOpacity="0.1" />
              <stop offset="0.5" stopColor={t.ring} stopOpacity="0.9" />
              <stop offset="1" stopColor={t.ring} stopOpacity="0.1" />
            </linearGradient>
          </defs>
          <line
            x1="0"
            x2="160"
            y1="14"
            y2="14"
            stroke="#1E2B30"
            strokeWidth="0.5"
          />
          {traceD && (
            <path
              d={traceD}
              fill="none"
              stroke={`url(#g-${label})`}
              strokeWidth="1.2"
            />
          )}
        </svg>
      )}
      {/* Range bar */}
      <div className="mt-2 h-[2px] rounded-full overflow-hidden" style={{ background: '#1A262B' }}>
        <div
          className="h-full"
          style={{
            width: `${pct * 100}%`,
            background: `linear-gradient(90deg, ${t.ring}66, ${t.ring})`,
            transition: 'width 150ms linear',
          }}
        />
      </div>
    </div>
  );
};

export default InstrumentCard;
