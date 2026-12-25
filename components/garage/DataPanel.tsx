import React, { useMemo, useState } from 'react';
import type { ReadingSample } from '../../lib/obd/modes';
import { ExtraReading, ExtrasPoller, TOYOTA_READINGS, validateReading } from '../../lib/obd/extras';
import { NOT_LIVE, PID_BY_CODE } from '../../lib/obd/pids';
import type { ReadingEdit } from '../../lib/obd/session';
import type { ScanProgress } from '../../lib/obd/modules';
import { UserSetup, nextCustomKey } from '../../lib/storage/custom';
import { Btn, C, Card, Field, Heading, Progress, Sheet } from './ui';
import { show } from './Dashboard';

interface Props {
  readings: Record<number, ReadingSample>;
  supported: number[];
  poller: ExtrasPoller | null;
  setup: UserSetup;
  onSetup: (s: UserSetup) => void;
  onTryUnlisted: () => void;
  progress: ScanProgress | null;
  disabled: boolean;
}

interface Row {
  key: number;
  group: string;
  name: string;
  unit: string;
  formula: string;
  request: string;
  source: 'standard' | 'toyota' | 'custom';
  def?: ExtraReading;
}

const GROUP: Record<string, string> = { '7E0': 'Engine and gearbox, Toyota data', '7C4': 'Climate', '7B0': 'Brakes and movement', '7C0': 'Dashboard computer', '750': 'Tyres' };
const blank = { name: '', unit: '', tx: '7E0', rx: '7E8', sub: '', request: '', formula: 'A' };

export const DataPanel: React.FC<Props> = ({ readings, supported, poller, setup, onSetup, onTryUnlisted, progress, disabled }) => {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Row | null>(null);
  const [form, setForm] = useState<typeof blank | null>(null);
  const [error, setError] = useState<string | null>(null);

  const rows = useMemo<Row[]>(() => [
    ...setup.readings.map((d): Row => ({ key: d.key, group: 'Added by you', name: d.name, unit: d.unit, formula: d.formula, request: d.request, source: 'custom', def: d })),
    ...[...new Set([...supported, 0x42])].filter((p) => !NOT_LIVE.has(p)).sort((a, b) => a - b).map((p): Row => {
      const d = PID_BY_CODE.get(p);
      return { key: p, group: 'Standard', name: d?.name ?? `Reading ${p.toString(16).toUpperCase()} (raw bytes)`, unit: d?.unit ?? '', formula: d?.formula ?? 'A', request: `01${p.toString(16).toUpperCase().padStart(2, '0')}`, source: 'standard' };
    }),
    ...TOYOTA_READINGS.map((d): Row => ({ key: d.key, group: GROUP[d.tx], name: d.name, unit: d.unit, formula: d.formula, request: d.request, source: 'toyota', def: d })),
  ], [setup.readings, supported]);

  const unanswered = rows.filter((r) => r.def && poller?.statusOf(r.def) === 'unsupported' && !readings[r.key]);
  const visible = rows.filter((r) => !unanswered.includes(r) && `${setup.edits[r.key]?.name ?? r.name} ${r.group}`.toLowerCase().includes(q.trim().toLowerCase()));
  const groups = [...new Set(visible.map((r) => r.group))];

  const edit = (r: Row) => {
    const e = setup.edits[r.key];
    setError(null);
    setOpen(r);
    setForm({ ...blank, name: e?.name ?? r.name, unit: e?.unit ?? r.unit, formula: e?.formula ?? r.formula, request: r.request, ...(r.def ? { tx: r.def.tx, rx: r.def.rx, sub: r.def.sub ?? '' } : {}) });
  };
  const close = () => { setOpen(null); setForm(null); };
  const save = () => {
    if (!form) return;
    const clean = { ...form, tx: form.tx.trim().toUpperCase(), rx: form.rx.trim().toUpperCase(), sub: form.sub.trim().toUpperCase() || undefined, request: form.request.replace(/\s/g, '').toUpperCase(), name: form.name.trim() };
    const bad = validateReading(clean);
    if (bad) return setError(bad);
    if (open && open.source !== 'custom') {
      const e: ReadingEdit = { name: clean.name, unit: clean.unit, formula: clean.formula };
      onSetup({ ...setup, edits: { ...setup.edits, [open.key]: e } });
    } else {
      const key = open?.key ?? nextCustomKey(setup.readings);
      const def: ExtraReading = { ...clean, key, short: `MY${key & 0xfff}`, min: 0, max: 100, source: 'custom' };
      onSetup({ ...setup, readings: open ? setup.readings.map((r) => (r.key === key ? def : r)) : [...setup.readings, def] });
    }
    close();
  };
  const reset = () => {
    if (!open) return;
    const edits = { ...setup.edits };
    delete edits[open.key];
    onSetup({ ...setup, edits });
    close();
  };
  const remove = () => {
    if (!open) return;
    onSetup({ ...setup, readings: setup.readings.filter((r) => r.key !== open.key), pins: setup.pins.filter((p) => p !== open.key) });
    close();
  };
  const pin = (key: number) => onSetup({ ...setup, pins: setup.pins.includes(key) ? setup.pins.filter((p) => p !== key) : [...setup.pins, key] });
  const set = (k: keyof typeof blank) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => f && { ...f, [k]: e.target.value });
  const adapterVolts = open?.key === 0x42 && !supported.includes(0x42);
  const bytes = open ? readings[open.key]?.bytes : undefined;

  return (
    <section className="p-4 grid gap-4 max-w-3xl mx-auto">
      <Heading title="All readings" note={`${rows.filter((r) => readings[r.key]?.ok).length} live now. Tap one to rename it, change its formula or pin it to Live.`} />
      <Field label="Find a reading" value={q} onChange={(e) => setQ(e.target.value)} placeholder="air, temperature, fuel..." />
      <div className="grid grid-cols-2 gap-3">
        <Btn tone="main" onClick={() => { setError(null); setOpen(null); setForm(blank); }}>Add a reading</Btn>
        <Btn onClick={onTryUnlisted} disabled={disabled || !!progress}>Try unlisted ones</Btn>
      </div>
      {progress && <Card><Progress {...progress} /></Card>}
      {groups.map((g) => (
        <div key={g}>
          <h3 className="text-[14px] font-semibold mb-2" style={{ color: C.soft }}>{g}</h3>
          <Card className="!p-0 overflow-hidden">
            {visible.filter((r) => r.group === g).map((r, i) => {
              const s = readings[r.key];
              return (
                <button key={r.key} onClick={() => edit(r)} className="w-full text-left min-h-[52px] px-4 py-2 flex items-center justify-between gap-4" style={{ borderTop: i ? `1px solid ${C.line}` : 'none' }}>
                  <span className="text-[14px] leading-snug min-w-0" style={{ color: C.soft }}>
                    {setup.edits[r.key]?.name ?? r.name}
                    {setup.edits[r.key] && <span className="text-[12px]" style={{ color: C.gold }}> edited</span>}
                    {setup.pins.includes(r.key) && <span className="text-[12px]" style={{ color: C.dim }}> pinned</span>}
                  </span>
                  <span className={`font-semibold tabular-nums text-right max-w-[55%] break-words ${s?.text ? 'text-[13px]' : 'text-[16px] shrink-0'}`} style={{ color: s?.ok ? C.text : C.dim }}>{s ? show(s) : 'waiting'}</span>
                </button>
              );
            })}
          </Card>
          {g !== 'Standard' && g !== 'Added by you' && <p className="text-[12px] mt-1.5" style={{ color: C.dim }}>Unconfirmed for your model year. Compare with what you know before trusting a number.</p>}
        </div>
      ))}
      {unanswered.length > 0 && (
        <Card>
          <p className="text-[14px] leading-relaxed" style={{ color: C.soft }}>{unanswered.length} readings got no answer from this car: {unanswered.map((r) => r.name.toLowerCase()).join(', ')}.</p>
          <Btn className="mt-3" onClick={() => poller?.retry()}>Ask for them again</Btn>
        </Card>
      )}
      <p className="text-[12px] leading-relaxed" style={{ color: C.dim }}>Toyota data definitions adapted from OBDb Lexus-IS, CC BY-SA 4.0.</p>

      {form && (
        <Sheet title={open ? 'Edit reading' : 'Add a reading'} onClose={close}>
          {open && <div className="text-[28px] font-bold tabular-nums" style={{ color: C.text }}>{show(readings[open.key])}</div>}
          {adapterVolts ? (
            <p className="text-[14px] leading-relaxed" style={{ color: C.soft }}>Measured by the adapter at the OBD plug, so there is no formula to change.</p>
          ) : (
            <>
              <Field label="Name" value={form.name} onChange={set('name')} />
              <div className="grid grid-cols-2 gap-3">
                <Field label="Unit" value={form.unit} onChange={set('unit')} placeholder="°C" />
                <Field label="Request" value={form.request} onChange={set('request')} placeholder="2101" disabled={!!open && open.source !== 'custom'} />
              </div>
              {(!open || open.source === 'custom') && (
                <div className="grid grid-cols-3 gap-3">
                  <Field label="Module" value={form.tx} onChange={(e) => {
                    const tx = e.target.value.toUpperCase();
                    // Toyota modules answer on their own address + 8.
                    setForm({ ...form, tx, rx: /^7[0-9A-F]{2}$/.test(tx) ? (parseInt(tx, 16) + 8).toString(16).toUpperCase() : form.rx });
                  }} />
                  <Field label="Reply" value={form.rx} onChange={set('rx')} />
                  <Field label="Part" value={form.sub} onChange={set('sub')} placeholder="none" />
                </div>
              )}
              <Field label="Formula" value={form.formula} onChange={set('formula')} hint="A is the first data byte, B the second. Example: (A*256+B)/100" />
              {bytes && <p className="text-[13px] break-all" style={{ color: C.dim }}>Bytes now: {bytes.map((b, i) => `${i < 26 ? String.fromCharCode(65 + i) : 'A' + String.fromCharCode(39 + i)}=${b}`).join('  ')}</p>}
              {error && <p role="alert" className="text-[14px]" style={{ color: C.red }}>{error}</p>}
            </>
          )}
          <div className="grid grid-cols-2 gap-3">
            {open && <Btn onClick={() => { pin(open.key); close(); }}>{setup.pins.includes(open.key) ? 'Remove from Live' : 'Pin to Live'}</Btn>}
            {!adapterVolts && <Btn tone="main" className={open ? '' : 'col-span-2'} onClick={save}>Save</Btn>}
            {open?.source === 'custom' && <Btn tone="danger" className="col-span-2" onClick={remove}>Delete this reading</Btn>}
            {open && setup.edits[open.key] && <Btn className="col-span-2" onClick={reset}>Back to the original</Btn>}
          </div>
        </Sheet>
      )}
    </section>
  );
};
