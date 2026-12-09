import React from 'react';

/**
 * Oscilloscope-style tach: a single ink-blue arc with a signal teal trace
 * that sweeps with RPM. Redline tick is placed at `redline`. Designed to
 * read at a glance from a technician's crouch — numerals are tabular.
 */
export const TachArc: React.FC<{
  rpm: number | null;
  redline?: number;
  speed?: number | null;
  battery?: number | null;
  coolant?: number | null;
}> = ({ rpm, redline = 7500, speed, battery, coolant }) => {
  const safe = rpm ?? 0;
  const clamped = Math.max(0, Math.min(redline, safe));
  const pct = clamped / redline;
  const startAngle = -220;
  const endAngle = 40;
  const sweepAngle = startAngle + pct * (endAngle - startAngle);

  const cx = 150,
    cy = 160,
    r = 128;
  const polar = (a: number, radius = r) => {
    const rad = (a * Math.PI) / 180;
    return { x: cx + radius * Math.cos(rad), y: cy + radius * Math.sin(rad) };
  };
  const arcPath = (fromA: number, toA: number) => {
    const from = polar(fromA);
    const to = polar(toA);
    const large = Math.abs(toA - fromA) > 180 ? 1 : 0;
    const sweep = toA > fromA ? 1 : 0;
    return `M ${from.x.toFixed(2)} ${from.y.toFixed(2)} A ${r} ${r} 0 ${large} ${sweep} ${to.x.toFixed(2)} ${to.y.toFixed(2)}`;
  };

  const ticks: React.ReactNode[] = [];
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    const a = startAngle + t * (endAngle - startAngle);
    const outer = polar(a, r + 6);
    const inner = polar(a, r - (i % 2 === 0 ? 14 : 8));
    const label = polar(a, r - 30);
    ticks.push(
      <g key={i}>
        <line
          x1={outer.x}
          y1={outer.y}
          x2={inner.x}
          y2={inner.y}
          stroke={i >= 7 ? '#F26A6A' : '#4B6670'}
          strokeWidth={i % 2 === 0 ? 1.4 : 0.8}
        />
        {i % 2 === 0 && (
          <text
            x={label.x}
            y={label.y + 4}
            fontSize="11"
            textAnchor="middle"
            fill={i >= 7 ? '#F26A6A' : '#6B8A95'}
            fontFamily="ui-monospace, Menlo, monospace"
            fontWeight="700"
          >
            {(i * (redline / 10) / 1000).toFixed(0)}
          </text>
        )}
      </g>,
    );
  }

  return (
    <div className="relative">
      <svg viewBox="0 0 300 220" width="100%" height="100%">
        {/* Background arc */}
        <path
          d={arcPath(startAngle, endAngle)}
          fill="none"
          stroke="#1A262B"
          strokeWidth="18"
          strokeLinecap="round"
        />
        {/* Signal arc */}
        <path
          d={arcPath(startAngle, sweepAngle)}
          fill="none"
          stroke="#65D6C2"
          strokeWidth="6"
          strokeLinecap="round"
          style={{ filter: 'drop-shadow(0 0 8px rgba(101,214,194,0.4))' }}
        />
        {ticks}
        <text
          x={cx}
          y={cy - 24}
          textAnchor="middle"
          fontSize="10"
          fill="#5B7680"
          letterSpacing="4"
          fontFamily="IBM Plex Sans, ui-sans-serif, system-ui"
          fontWeight="700"
        >
          RPM
        </text>
        <text
          x={cx}
          y={cy + 18}
          textAnchor="middle"
          fontSize="44"
          fill="#E7F8F4"
          fontFamily="ui-monospace, Menlo, monospace"
          fontWeight="800"
        >
          {rpm === null ? '—' : clamped.toFixed(0)}
        </text>
        <text
          x={cx}
          y={cy + 40}
          textAnchor="middle"
          fontSize="9"
          fill="#5B7680"
          letterSpacing="3"
        >
          REV / MIN
        </text>
        {speed !== undefined && (
          <g>
            <text
              x={60}
              y={190}
              fontSize="9"
              fill="#5B7680"
              letterSpacing="3"
              fontFamily="IBM Plex Sans, ui-sans-serif, system-ui"
              fontWeight="700"
            >
              SPEED
            </text>
            <text
              x={60}
              y={208}
              fontSize="16"
              fill="#E7F8F4"
              fontFamily="ui-monospace, Menlo, monospace"
              fontWeight="800"
            >
              {speed === null ? '—' : `${Math.round(speed)}`}
              <tspan fontSize="9" fill="#5B7680" dx="4">
                km/h
              </tspan>
            </text>
          </g>
        )}
        {battery !== undefined && (
          <g>
            <text
              x={240}
              y={190}
              fontSize="9"
              fill="#5B7680"
              letterSpacing="3"
              textAnchor="end"
              fontFamily="IBM Plex Sans, ui-sans-serif, system-ui"
              fontWeight="700"
            >
              VBAT
            </text>
            <text
              x={240}
              y={208}
              fontSize="16"
              fill={battery && battery < 12.2 ? '#F26A6A' : '#E7F8F4'}
              fontFamily="ui-monospace, Menlo, monospace"
              fontWeight="800"
              textAnchor="end"
            >
              {battery === null ? '—' : battery.toFixed(2)}
              <tspan fontSize="9" fill="#5B7680" dx="4">
                V
              </tspan>
            </text>
          </g>
        )}
        {coolant !== undefined && (
          <g>
            <text
              x={cx}
              y={60}
              fontSize="9"
              fill="#5B7680"
              letterSpacing="3"
              textAnchor="middle"
              fontFamily="IBM Plex Sans, ui-sans-serif, system-ui"
              fontWeight="700"
            >
              COOLANT
            </text>
            <text
              x={cx}
              y={80}
              fontSize="14"
              fill={coolant && coolant > 105 ? '#F26A6A' : coolant && coolant > 98 ? '#F2B64A' : '#E7F8F4'}
              fontFamily="ui-monospace, Menlo, monospace"
              fontWeight="800"
              textAnchor="middle"
            >
              {coolant === null ? '—' : `${coolant.toFixed(0)} °C`}
            </text>
          </g>
        )}
      </svg>
    </div>
  );
};

export default TachArc;
