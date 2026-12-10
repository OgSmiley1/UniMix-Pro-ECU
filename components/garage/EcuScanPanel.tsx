import React from 'react';
import type { EcuProbeResult } from '../../lib/obd/scan';
import { describeDtc } from '../../lib/obd/dtc';

interface Props {
  busy: boolean;
  progress: { done: number; total: number; label: string } | null;
  results: EcuProbeResult[];
  onScan: () => void;
}

export const EcuScanPanel: React.FC<Props> = ({ busy, progress, results, onScan }) => {
  return (
    <section className="p-5">
      <header className="flex items-center justify-between mb-4">
        <div>
          <h2
            className="text-xs font-black tracking-[0.3em] uppercase"
            style={{ color: '#D9E6EA' }}
          >
            Multi-ECU scan
          </h2>
          <p className="text-[10px] mt-1" style={{ color: '#6B8A95' }}>
            Probes 11-bit and 29-bit CAN addresses for every responding module
          </p>
        </div>
        <button
          onClick={onScan}
          disabled={busy}
          className="px-4 py-2 rounded-xl text-[10px] font-black tracking-widest uppercase disabled:opacity-40"
          style={{ background: '#65D6C2', color: '#0B1518' }}
        >
          {busy ? 'Scanning…' : 'Scan all ECUs'}
        </button>
      </header>

      {busy && progress && (
        <div className="mb-3">
          <div className="flex justify-between text-[9px] font-mono tracking-widest uppercase" style={{ color: '#6B8A95' }}>
            <span>{progress.label}</span>
            <span>
              {progress.done} / {progress.total}
            </span>
          </div>
          <div className="mt-1 h-[3px] rounded-full overflow-hidden" style={{ background: '#1A262B' }}>
            <div
              className="h-full"
              style={{
                width: `${(progress.done / Math.max(1, progress.total)) * 100}%`,
                background: '#65D6C2',
                transition: 'width 200ms linear',
              }}
            />
          </div>
        </div>
      )}

      <div className="grid gap-2">
        {results.map((r) => {
          const codes = [...r.stored, ...r.pending, ...r.permanent];
          return (
            <div
              key={r.descriptor.address}
              className="rounded-2xl p-3"
              style={{
                background: '#0F1A1E',
                border: `1px solid ${r.responded ? 'rgba(101,214,194,0.15)' : 'rgba(107,138,149,0.1)'}`,
                opacity: r.responded ? 1 : 0.55,
              }}
            >
              <div className="flex items-center justify-between">
                <div>
                  <div
                    className="text-[11px] font-black tracking-wider"
                    style={{ color: r.responded ? '#E7F8F4' : '#6B8A95' }}
                  >
                    {r.descriptor.label}
                  </div>
                  <div className="text-[9px] font-mono tracking-widest" style={{ color: '#5B7680' }}>
                    REQ {r.descriptor.reqHeader} → RESP {r.descriptor.respHeader} ·{' '}
                    {r.descriptor.bus === '11bit' ? '11-bit CAN' : '29-bit CAN'}
                  </div>
                </div>
                <div
                  className="text-[9px] font-mono tracking-[0.25em] uppercase px-2 py-1 rounded-md"
                  style={{
                    background: r.responded ? '#122520' : '#1A1E22',
                    color: r.responded ? '#65D6C2' : '#6B8A95',
                  }}
                >
                  {r.responded ? `${codes.length} codes` : 'No reply'}
                </div>
              </div>
              {codes.length > 0 && (
                <ul className="mt-2 grid gap-1">
                  {codes.map((c, i) => (
                    <li
                      key={`${c.code}-${i}`}
                      className="text-[11px] flex items-center gap-2"
                      style={{ color: '#D9E6EA' }}
                    >
                      <span
                        className="font-mono font-black px-1.5 py-0.5 rounded text-[9px] tracking-wider"
                        style={{
                          background: c.kind === 'stored' ? '#2A1A1F' : c.kind === 'pending' ? '#2A2218' : '#1D262A',
                          color: c.kind === 'stored' ? '#F26A6A' : c.kind === 'pending' ? '#F2B64A' : '#9EB7BF',
                        }}
                      >
                        {c.code}
                      </span>
                      <span style={{ color: '#D9E6EA' }}>{describeDtc(c.code) || 'No stored description'}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
};

export default EcuScanPanel;
