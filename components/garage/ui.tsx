import React, { useEffect } from 'react';

export const C = {
  bg: '#080C14', card: '#101826', raised: '#1A2538', line: 'rgba(160,185,230,0.13)', well: '#060910',
  text: '#F3F1EA', soft: '#B4BECF', dim: '#8290A8', gold: '#E8C89A', good: '#7FD6A8', amber: '#F5B14C', red: '#FF7D74',
};

type Tone = 'main' | 'plain' | 'danger' | 'ghost';
const TONES: Record<Tone, React.CSSProperties> = {
  main: { background: C.gold, color: '#231A0C' },
  plain: { background: C.raised, color: C.text, border: `1px solid ${C.line}` },
  danger: { background: '#33191C', color: '#FFA3A3', border: '1px solid rgba(244,124,124,0.35)' },
  ghost: { background: 'transparent', color: C.gold },
};

export const Btn: React.FC<React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone }> = ({ tone = 'plain', className = '', style, ...p }) => (
  <button
    type="button"
    {...p}
    className={`min-h-[44px] px-4 rounded-xl text-[14px] font-semibold disabled:opacity-40 active:scale-[0.98] transition-transform ${className}`}
    style={{ ...TONES[tone], ...style }}
  />
);

export const Card: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({ className = '', style, ...p }) => (
  <div {...p} className={`rounded-2xl p-4 ${className}`} style={{ background: C.card, border: `1px solid ${C.line}`, ...style }} />
);

export const Heading: React.FC<{ title: string; note?: string; children?: React.ReactNode }> = ({ title, note, children }) => (
  <header className="flex items-start justify-between gap-3">
    <div className="min-w-0">
      <h2 className="text-[20px] font-bold tracking-tight" style={{ color: C.text }}>{title}</h2>
      {note && <p className="text-[13px] mt-0.5 leading-snug" style={{ color: C.dim }}>{note}</p>}
    </div>
    {children}
  </header>
);

export const Progress: React.FC<{ done: number; total: number; label: string }> = ({ done, total, label }) => (
  <div role="status">
    <div className="flex justify-between text-[13px]" style={{ color: C.soft }}>
      <span className="truncate">{label}</span>
      <span className="tabular-nums">{done} / {total}</span>
    </div>
    <div className="mt-2 h-1.5 rounded-full overflow-hidden" style={{ background: C.raised }}>
      <div className="h-full rounded-full" style={{ width: `${(done / Math.max(1, total)) * 100}%`, background: C.gold, transition: 'width 200ms' }} />
    </div>
  </div>
);

/** Bottom sheet used for every confirmation and edit form. */
export const Sheet: React.FC<{ title: string; onClose: () => void; children: React.ReactNode }> = ({ title, onClose, children }) => {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center" style={{ background: 'rgba(0,0,0,0.65)' }} onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[88vh] overflow-y-auto rounded-t-3xl md:rounded-3xl p-5 grid gap-4"
        style={{ background: '#131D2E', border: `1px solid ${C.line}` }}
      >
        <h3 className="text-[18px] font-bold" style={{ color: C.text }}>{title}</h3>
        {children}
      </div>
    </div>
  );
};

export const Field: React.FC<React.InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }> = ({ label, hint, className = '', ...p }) => (
  <label className={`grid gap-1 text-[13px] ${className}`} style={{ color: C.soft }}>
    {label}
    <input
      {...p}
      autoCapitalize="off"
      autoCorrect="off"
      spellCheck={false}
      className="min-h-[44px] w-full rounded-xl px-3 text-[16px] outline-none focus:ring-2 focus:ring-[#E8C89A]"
      style={{ background: C.bg, color: C.text, border: `1px solid ${C.line}` }}
    />
    {hint && <span className="text-[12px]" style={{ color: C.dim }}>{hint}</span>}
  </label>
);

export const selectStyle: React.CSSProperties = { background: C.bg, color: C.text, border: `1px solid ${C.line}` };
export const Raw: React.FC<{ exchange: { sent: string; reply: string }[] }> = ({ exchange }) => (
  <pre className="text-[12px] leading-relaxed whitespace-pre-wrap break-all rounded-xl p-3" style={{ background: C.bg, color: C.soft }}>
    {exchange.map((x) => `> ${x.sent}\n${x.reply || '(nothing)'}`).join('\n')}
  </pre>
);
