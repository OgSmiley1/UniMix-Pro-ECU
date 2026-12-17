import React, { useEffect, useRef, useState } from 'react';
import { classifyCommand, describeClass } from '../../lib/obd/guard';

export interface TerminalLine {
  dir: 'tx' | 'rx';
  text: string;
  at: number;
}

interface Props {
  lines: TerminalLine[];
  onSend?: (cmd: string) => void;
  canSend?: boolean;
}

export const TerminalPanel: React.FC<Props> = ({ lines, onSend, canSend }) => {
  const [cmd, setCmd] = useState('');
  const [unlocked, setUnlocked] = useState(false);
  const [blocked, setBlocked] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    ref.current?.scrollTo({ top: ref.current.scrollHeight });
  }, [lines.length]);
  return (
    <section className="p-5">
      <header className="flex items-center justify-between mb-3">
        <h2
          className="text-xs font-black tracking-[0.3em] uppercase"
          style={{ color: '#D9E6EA' }}
        >
          ELM327 terminal
        </h2>
        <label className="flex items-center gap-2 text-[9px] font-mono tracking-widest uppercase" style={{ color: unlocked ? '#F26A6A' : '#6B8A95' }}>
          <input
            type="checkbox"
            checked={unlocked}
            onChange={(e) => {
              if (e.target.checked) {
                const ok = window.confirm(
                  'Allow commands that clear codes, write, actuate or reset?\n\nThese can erase fault history and learned values, change adapter settings mid-session, or affect a running engine. Only continue if you know exactly what the command does. Never use this while driving.',
                );
                if (!ok) return;
              }
              setUnlocked(e.target.checked);
              setBlocked(null);
            }}
          />
          {unlocked ? 'Write commands allowed' : 'Read-only'}
        </label>
        <p className="text-[9px] font-mono tracking-widest uppercase" style={{ color: '#5B7680' }}>
          {lines.length} lines
        </p>
      </header>
      <div
        ref={ref}
        className="rounded-2xl p-3 font-mono text-[11px] overflow-y-auto"
        style={{
          background: '#07100F',
          border: '1px solid rgba(101,214,194,0.08)',
          height: '320px',
          color: '#D9E6EA',
        }}
      >
        {lines.length === 0 && (
          <div style={{ color: '#5B7680' }}>
            Waiting for traffic. Connect an adapter first.
          </div>
        )}
        {lines.map((l, i) => (
          <div key={i} style={{ color: l.dir === 'tx' ? '#65D6C2' : '#D9E6EA' }}>
            <span style={{ color: '#3E5962' }}>
              {new Date(l.at).toISOString().slice(11, 19)}
            </span>{' '}
            <span style={{ color: l.dir === 'tx' ? '#65D6C2' : '#9EB7BF' }}>
              {l.dir === 'tx' ? '»' : '«'}
            </span>{' '}
            <span>{l.text}</span>
          </div>
        ))}
      </div>
      {blocked && (
        <div className="mt-2 text-[11px] rounded-xl px-3 py-2" style={{ background: '#2A1A1F', color: '#F26A6A' }} role="alert">
          {blocked}
        </div>
      )}
      {onSend && (
        <form
          className="mt-2 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!cmd.trim()) return;
            const cls = classifyCommand(cmd);
            if (cls !== 'read' && !unlocked) {
              setBlocked(`Blocked: ${describeClass(cls)}. Turn on "write commands" above to send it.`);
              return;
            }
            setBlocked(null);
            onSend(cmd.trim());
            setCmd('');
          }}
        >
          <input
            value={cmd}
            onChange={(e) => setCmd(e.target.value)}
            placeholder="ATI, 010C, 0902…"
            disabled={!canSend}
            className="flex-1 bg-black/40 rounded-xl px-3 py-2 font-mono text-[12px] outline-none disabled:opacity-40"
            style={{
              color: '#D9E6EA',
              border: '1px solid rgba(101,214,194,0.15)',
            }}
          />
          <button
            type="submit"
            disabled={!canSend}
            className="px-4 py-2 rounded-xl text-[10px] font-black tracking-widest uppercase disabled:opacity-40"
            style={{ background: '#65D6C2', color: '#0B1518' }}
          >
            Send
          </button>
        </form>
      )}
    </section>
  );
};

export default TerminalPanel;
