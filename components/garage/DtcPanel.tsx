import React, { useState } from 'react';
import { Dtc, describeDtc } from '../../lib/obd/dtc';
import type { FreezeFrame } from '../../lib/obd/modes';

interface Props {
  stored: Dtc[];
  pending: Dtc[];
  permanent: Dtc[];
  busy: boolean;
  onRead: () => void;
  onClear: () => Promise<void> | void;
  /** undefined = not read yet, null = the ECU holds no freeze frame. */
  freezeFrame?: FreezeFrame | null;
  onReadFreezeFrame?: () => void;
}

const chip = (kind: Dtc['kind']) => {
  if (kind === 'stored') return { c: '#F26A6A', bg: '#2A1A1F', label: 'STORED' };
  if (kind === 'pending') return { c: '#F2B64A', bg: '#2A2218', label: 'PENDING' };
  return { c: '#9EB7BF', bg: '#1D262A', label: 'PERMANENT' };
};

export const DtcPanel: React.FC<Props> = ({ stored, pending, permanent, busy, onRead, onClear, freezeFrame, onReadFreezeFrame }) => {
  const all = [...stored, ...pending, ...permanent];
  const [confirming, setConfirming] = useState(false);

  return (
    <section className="p-5">
      <header className="flex items-center justify-between mb-4">
        <div>
          <h2
            className="text-xs font-black tracking-[0.3em] uppercase"
            style={{ color: '#D9E6EA' }}
          >
            Trouble codes
          </h2>
          <p className="text-[10px] mt-1" style={{ color: '#6B8A95' }}>
            Modes 03 · 07 · 0A across responding ECUs
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={onRead}
            disabled={busy}
            className="px-4 py-2 rounded-xl text-[10px] font-black tracking-widest uppercase disabled:opacity-40"
            style={{ background: '#65D6C2', color: '#0B1518' }}
          >
            {busy ? 'Reading…' : 'Read codes'}
          </button>
          <button
            onClick={() => setConfirming(true)}
            disabled={busy || all.length === 0}
            className="px-4 py-2 rounded-xl text-[10px] font-black tracking-widest uppercase disabled:opacity-40"
            style={{
              background: '#2A1A1F',
              color: '#F26A6A',
              border: '1px solid rgba(242,106,106,0.3)',
            }}
          >
            Clear codes
          </button>
        </div>
      </header>

      {confirming && (
        <div
          className="mb-4 rounded-2xl p-4"
          style={{ background: '#1A1114', border: '1px solid rgba(242,106,106,0.3)' }}
        >
          <h3
            className="text-[10px] font-black tracking-[0.3em] uppercase mb-2"
            style={{ color: '#F26A6A' }}
          >
            Confirm Mode 04 — clear emissions DTCs
          </h3>
          <p className="text-[11px] leading-relaxed" style={{ color: '#D9E6EA' }}>
            This sends Mode 04 to the ECM. It erases stored DTCs, freeze-frame
            data, I/M readiness and some learned values. It does not reset
            transmission adaptations or immobilizer data. Do this only after
            the underlying fault is fixed, and record the codes first.
          </p>
          <div className="mt-3 flex gap-2">
            <button
              onClick={async () => {
                setConfirming(false);
                await onClear();
              }}
              className="px-4 py-2 rounded-xl text-[10px] font-black tracking-widest uppercase"
              style={{ background: '#F26A6A', color: '#0B1518' }}
            >
              Yes, clear codes now
            </button>
            <button
              onClick={() => setConfirming(false)}
              className="px-4 py-2 rounded-xl text-[10px] font-mono tracking-widest uppercase"
              style={{ color: '#6B8A95', border: '1px solid rgba(107,138,149,0.2)' }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {all.length === 0 ? (
        <div
          className="rounded-2xl p-6 text-center"
          style={{ background: '#0F1A1E', border: '1px dashed rgba(101,214,194,0.15)' }}
        >
          <div className="text-[10px] tracking-[0.3em] uppercase" style={{ color: '#6B8A95' }}>
            No trouble codes found in the last read
          </div>
        </div>
      ) : (
        <ul className="space-y-2">
          {all.map((d, i) => {
            const c = chip(d.kind);
            const desc = d.description || describeDtc(d.code) || 'No stored description';
            return (
              <li
                key={`${d.code}-${d.kind}-${i}`}
                className="rounded-2xl p-3 flex items-start gap-3"
                style={{ background: '#0F1A1E', border: '1px solid rgba(101,214,194,0.08)' }}
              >
                <span
                  className="px-2 py-1 rounded-md text-[8px] font-black tracking-[0.2em]"
                  style={{ background: c.bg, color: c.c }}
                >
                  {c.label}
                </span>
                <div className="flex-1">
                  <div
                    className="font-mono font-black tracking-wider"
                    style={{ color: '#E7F8F4' }}
                  >
                    {d.code}
                  </div>
                  <div className="text-[11px] mt-0.5" style={{ color: '#D9E6EA' }}>
                    {desc}
                  </div>
                  {d.ecu && (
                    <div
                      className="text-[9px] font-mono tracking-widest uppercase mt-1"
                      style={{ color: '#5B7680' }}
                    >
                      ECU {d.ecu}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {onReadFreezeFrame && (
        <div className="mt-6 rounded-2xl p-4" style={{ background: '#0F1A1E', border: '1px solid rgba(101,214,194,0.08)' }}>
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-[10px] font-black tracking-[0.3em] uppercase" style={{ color: '#D9E6EA' }}>
                Freeze frame (Mode 02)
              </h3>
              <p className="text-[10px] mt-1" style={{ color: '#6B8A95' }}>
                Engine conditions saved at the moment the fault was set. Read it before clearing: clearing erases it.
              </p>
            </div>
            <button
              onClick={onReadFreezeFrame}
              disabled={busy}
              className="px-4 py-2 rounded-xl text-[10px] font-black tracking-widest uppercase disabled:opacity-40"
              style={{ background: '#1D2F35', color: '#D9E6EA', border: '1px solid rgba(101,214,194,0.2)' }}
            >
              Read freeze frame
            </button>
          </div>
          {freezeFrame === null && (
            <p className="mt-3 text-[11px]" style={{ color: '#9EB7BF' }}>
              No freeze frame stored. That is normal when there is no stored fault.
            </p>
          )}
          {freezeFrame && (
            <div className="mt-3">
              <div className="text-[11px]" style={{ color: '#F2B64A' }}>
                Triggered by <span className="font-mono font-black">{freezeFrame.dtc}</span>
                {freezeFrame.ecu ? ` · ECU ${freezeFrame.ecu}` : ''}
              </div>
              <div className="mt-2 grid grid-cols-2 md:grid-cols-3 gap-2">
                {freezeFrame.values.map((v) => (
                  <div key={v.pid} className="rounded-xl p-2" style={{ background: '#132124' }}>
                    <div className="text-[9px] font-mono tracking-widest uppercase" style={{ color: '#6B8A95' }}>{v.name}</div>
                    <div className="text-[13px] font-black" style={{ color: '#E7F8F4' }}>
                      {v.value === null ? '—' : `${v.value} ${v.unit}`}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};

export default DtcPanel;
