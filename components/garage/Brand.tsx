import React from 'react';

/**
 * AutiQ Garage wordmark. The glyph is an original signal-path "A" — a
 * waveform rising into a peak and resolving. No reference to any other
 * app's branding.
 */
export const BrandMark: React.FC<{ size?: number; teal?: string; ink?: string }> = ({
  size = 32,
  teal = '#65D6C2',
  ink = '#14232A',
}) => (
  <svg width={size} height={size} viewBox="0 0 64 64" aria-label="AutiQ Garage">
    <defs>
      <linearGradient id="autiq-g" x1="0" x2="1" y1="0" y2="0">
        <stop offset="0" stopColor={teal} stopOpacity="0.05" />
        <stop offset="0.5" stopColor={teal} stopOpacity="1" />
        <stop offset="1" stopColor={teal} stopOpacity="0.05" />
      </linearGradient>
    </defs>
    <rect x="1" y="1" width="62" height="62" rx="16" fill={ink} stroke={teal} strokeOpacity="0.4" />
    {/* Signal ground line */}
    <path d="M6 44 L58 44" stroke={teal} strokeOpacity="0.15" strokeWidth="0.8" />
    {/* "A" as a waveform that climbs and falls through a peak */}
    <path
      d="M8 44 L16 44 L20 36 L24 44 L32 20 L40 44 L44 36 L48 44 L56 44"
      fill="none"
      stroke="url(#autiq-g)"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    {/* Crosshair at the peak */}
    <circle cx="32" cy="20" r="2.4" fill={teal} />
    <circle cx="32" cy="20" r="6" fill="none" stroke={teal} strokeOpacity="0.35" strokeWidth="0.8" />
  </svg>
);

export const BrandWordmark: React.FC<{ color?: string; teal?: string }> = ({
  color = '#E7F8F4',
  teal = '#65D6C2',
}) => (
  <div className="flex items-center gap-3">
    <BrandMark size={28} />
    <div>
      <div
        className="font-black tracking-[0.05em]"
        style={{ color, fontFamily: 'IBM Plex Sans, ui-sans-serif, system-ui', fontSize: '18px', lineHeight: 1 }}
      >
        AutiQ <span style={{ color: teal }}>Garage</span>
      </div>
      <div
        className="font-mono tracking-[0.3em] uppercase mt-0.5"
        style={{ color: '#6B8A95', fontSize: '8px' }}
      >
        OBD-II Diagnostics · Telemetry · Logging · v0.2
      </div>
    </div>
  </div>
);
