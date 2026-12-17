import React, { useEffect, useState } from 'react';
import { DriveLogSummary, csvFileName, toCsv } from '../../lib/logging/recorder';
import { LogStore, exportCsv } from '../../lib/logging/store';

interface Props {
  store: LogStore;
  recording: boolean;
  rowCount: number;
  canRecord: boolean;
  onStart: () => void;
  onStop: () => void;
  /** Bumped by the parent after a log is saved, to refresh the list. */
  version: number;
}

const fmtDur = (ms: number) => {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
};

const PEAK_KEYS = ['RPM', 'SPD', 'LOAD', 'ECT', 'IAT', 'STFT1', 'LTFT1', 'MAF', 'TP', 'ADV'];

export const LogsPanel: React.FC<Props> = ({ store, recording, rowCount, canRecord, onStart, onStop, version }) => {
  const [list, setList] = useState<DriveLogSummary[]>([]);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    store.list().then(setList).catch(() => setList([]));
  }, [store, version]);

  const doExport = async (id: string, how: 'save' | 'share') => {
    const log = await store.get(id);
    if (!log) return;
    const res = exportCsv(csvFileName(log), toCsv(log), how);
    setMsg(res.ok ? `CSV ${how === 'save' ? 'saved to' : 'sent to'} ${res.where}` : `Export failed: ${res.where}`);
  };

  return (
    <section className="p-5 grid gap-4">
      <header className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-xs font-black tracking-[0.3em] uppercase" style={{ color: '#D9E6EA' }}>
            Drive logs
          </h2>
          <p className="text-[10px] mt-1" style={{ color: '#6B8A95' }}>
            Records every polled reading with a timestamp. Start it before you drive; never handle the phone while driving.
          </p>
        </div>
        {recording ? (
          <button
            onClick={onStop}
            className="px-5 py-2 rounded-xl text-[10px] font-black tracking-widest uppercase"
            style={{ background: '#F26A6A', color: '#0B1518' }}
          >
            ■ Stop & save ({rowCount} rows)
          </button>
        ) : (
          <button
            onClick={onStart}
            disabled={!canRecord}
            className="px-5 py-2 rounded-xl text-[10px] font-black tracking-widest uppercase disabled:opacity-40"
            style={{ background: '#65D6C2', color: '#0B1518' }}
          >
            ● Start recording
          </button>
        )}
      </header>
      {msg && (
        <div className="text-[11px]" style={{ color: '#9EB7BF' }} role="status">
          {msg}
        </div>
      )}
      {list.length === 0 ? (
        <p className="text-[11px]" style={{ color: '#6B8A95' }}>
          No saved logs yet.
        </p>
      ) : (
        <ul className="grid gap-3">
          {list.map((l) => (
            <li key={l.id} className="rounded-2xl p-4" style={{ background: '#0F1A1E', border: '1px solid rgba(101,214,194,0.08)' }}>
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div>
                  <div className="text-[12px] font-black" style={{ color: '#E7F8F4' }}>
                    {new Date(l.startedAt).toLocaleString()} → {new Date(l.endedAt).toLocaleTimeString()}
                  </div>
                  <div className="text-[10px] font-mono tracking-widest" style={{ color: '#6B8A95' }}>
                    {fmtDur(l.endedAt - l.startedAt)} · {l.rowCount} rows · {l.columnCount} channels
                    {l.vehicle ? ` · ${l.vehicle}` : ''}
                  </div>
                </div>
                <div className="flex gap-2">
                  <button onClick={() => doExport(l.id, 'save')} className="px-3 py-1.5 rounded-lg text-[9px] font-black tracking-widest uppercase" style={{ background: '#1D2F35', color: '#D9E6EA' }}>
                    Save CSV
                  </button>
                  <button onClick={() => doExport(l.id, 'share')} className="px-3 py-1.5 rounded-lg text-[9px] font-black tracking-widest uppercase" style={{ background: '#1D2F35', color: '#D9E6EA' }}>
                    Share
                  </button>
                  <button
                    onClick={async () => {
                      if (!window.confirm('Delete this log?')) return;
                      await store.remove(l.id);
                      setList(await store.list());
                    }}
                    className="px-3 py-1.5 rounded-lg text-[9px] font-black tracking-widest uppercase"
                    style={{ background: 'transparent', color: '#F26A6A', border: '1px solid rgba(242,106,106,0.3)' }}
                  >
                    Delete
                  </button>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {PEAK_KEYS.filter((k) => l.peaks[k]).map((k) => (
                  <span key={k} className="px-2 py-1 rounded-lg text-[10px] font-mono" style={{ background: '#132124', color: '#9EB7BF' }}>
                    {k} max {l.peaks[k].max} · avg {l.peaks[k].avg}
                  </span>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

export default LogsPanel;
