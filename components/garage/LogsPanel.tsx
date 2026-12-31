import React, { useEffect, useState } from 'react';
import { DriveLogSummary, csvFileName, toCsv } from '../../lib/logging/recorder';
import { LogStore, exportCsv } from '../../lib/logging/store';
import { Btn, C, Card, Heading } from './ui';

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
  const [msg, setMsg] = useState<{ id: string; text: string; ok: boolean } | null>(null);

  useEffect(() => {
    store.list().then(setList).catch(() => setList([]));
  }, [store, version]);

  const doExport = async (id: string, how: 'save' | 'share') => {
    const log = await store.get(id).catch(() => null);
    if (!log) return setMsg({ id, ok: false, text: 'This log could not be opened.' });
    const res = exportCsv(csvFileName(log), toCsv(log), how);
    setMsg({ id, ok: res.ok, text: res.ok ? `CSV ${how === 'save' ? 'saved to' : 'sent to'} ${res.where}` : `Export failed: ${res.where}` });
  };

  return (
    <section className="grid gap-3">
      <Heading title="Drive logs" note="Saves every live reading with the time. Start before you drive and leave the phone alone until you stop.">
        {recording ? (
          <Btn tone="danger" className="shrink-0" onClick={onStop}>Stop ({rowCount})</Btn>
        ) : (
          <Btn tone="main" className="shrink-0" onClick={onStart} disabled={!canRecord}>Record</Btn>
        )}
      </Heading>
      {list.map((l) => (
        <Card key={l.id}>
          <div className="text-[15px] font-semibold">{new Date(l.startedAt).toLocaleString()}</div>
          <p className="text-[13px]" style={{ color: C.dim }}>{fmtDur(l.endedAt - l.startedAt)}, {l.columnCount} readings</p>
          <p className="text-[13px] mt-2 leading-relaxed" style={{ color: C.soft }}>
            {PEAK_KEYS.filter((k) => l.peaks[k]).map((k) => `${k} max ${Math.round(l.peaks[k].max * 10) / 10}`).join(', ')}
          </p>
          <div className="mt-3 grid grid-cols-3 gap-2">
            <Btn className="!px-2" onClick={() => doExport(l.id, 'save')}>Save CSV</Btn>
            <Btn className="!px-2" onClick={() => doExport(l.id, 'share')}>Share</Btn>
            <Btn
              tone="danger"
              className="!px-2"
              onClick={async () => {
                if (!window.confirm('Delete this log?')) return;
                await store.remove(l.id);
                setList(await store.list());
              }}
            >
              Delete
            </Btn>
          </div>
          {msg?.id === l.id && <p role="status" className="text-[13px] mt-2" style={{ color: msg.ok ? C.good : C.amber }}>{msg.text}</p>}
        </Card>
      ))}
    </section>
  );
};
