import React, { useState } from 'react';
import type { ClearReport, ModuleReport, ScanProgress } from '../../lib/obd/modules';
import type { FreezeFrame, Readiness } from '../../lib/obd/modes';
import { describeDtc } from '../../lib/obd/dtc';
import { CodeNote, noteKey } from '../../lib/storage/history';
import { LEXUS_MODULES } from '../../lib/obd/modules';
import { Btn, C, Card, Heading, Progress, Raw, Sheet } from './ui';
import { show } from './Dashboard';

interface Props {
  reports: ModuleReport[] | null;
  clears: ClearReport[];
  notes: Record<string, CodeNote>;
  busy: boolean;
  progress: ScanProgress | null;
  disabled: boolean;
  /** Clearing is blocked while driving and warned about while the engine runs. */
  moving: boolean;
  speed: number;
  running: boolean;
  onScan: () => void;
  onDeepSearch: () => void;
  onClear: (targets: ModuleReport[]) => void;
  onShare: () => void;
  /** undefined = not read yet, null = none stored. */
  freezeFrame?: FreezeFrame | null;
  readiness: Readiness | null;
}

const KIND = {
  stored: { label: 'Stored', color: C.red },
  pending: { label: 'Pending', color: C.amber },
  permanent: { label: 'Permanent', color: C.soft },
};
const OUTCOME: Record<ClearReport['outcome'], { label: string; color: string }> = {
  cleared: { label: 'Cleared', color: C.good },
  'came-back': { label: 'Still there', color: C.amber },
  refused: { label: 'Refused', color: C.red },
  'no-answer': { label: 'No answer', color: C.red },
  unverified: { label: 'Not checked', color: C.amber },
};
const day = (t: number) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const noteText = (n: CodeNote) => (n.kind === 'new' ? 'First time seen' : n.kind === 'back' ? `Came back after the clear on ${day(n.since)}` : `Seen since ${day(n.since)}`);
const count = (n: number) => (n === 0 ? 'No codes' : n === 1 ? '1 code' : `${n} codes`);

export const CodesPanel: React.FC<Props> = ({ reports, clears, notes, busy, progress, disabled, moving, speed, running, onScan, onDeepSearch, onClear, onShare, freezeFrame, readiness }) => {
  const [asking, setAsking] = useState<ModuleReport[] | null>(null);
  const [withSafety, setWithSafety] = useState(false);
  const there = (reports ?? []).filter((r) => r.status === 'read' || r.status === 'refused');
  const failed = (reports ?? []).filter((r) => r.status === 'error');
  const silent = (reports ?? []).filter((r) => r.status === 'silent');
  const total = there.reduce((n, r) => n + r.codes.length, 0);
  const sorted = [...there].sort((a, b) => b.codes.length - a.codes.length);
  const all = there.filter((r) => r.status === 'read');
  const safety = all.filter((r) => r.module.safety);
  const everything = asking?.length === all.length && all.length > 1;
  const chosen = asking ? (everything && !withSafety ? asking.filter((r) => !r.module.safety) : asking) : [];

  return (
    <section className="p-4 grid gap-4 max-w-3xl mx-auto">
      {reports ? (
        <header>
          <h2 className="text-[34px] leading-[1.05] font-semibold tracking-tight" style={{ color: total ? C.text : C.good }}>
            {total ? `${count(total)} in ${sorted.filter((r) => r.codes.length).length} of ${there.length} modules` : busy ? 'Reading your car' : there.length ? 'No codes found' : 'No module answered'}
          </h2>
          <ul className="flex flex-wrap gap-2 mt-4" aria-label="Modules checked">
            {[...LEXUS_MODULES, ...reports.map((r) => r.module).filter((m) => !LEXUS_MODULES.some((x) => x.id === m.id))].map((m) => {
              const r = reports.find((x) => x.module.id === m.id);
              if (!r && !busy) return null;
              const color = !r || r.status === 'silent' ? C.dim : r.codes.length ? C.red : r.status === 'read' ? C.good : C.amber;
              const quiet = !r || r.status === 'silent';
              return (
                <li key={m.id} className="px-3 py-1.5 rounded-lg text-[13px]" style={{ color: quiet ? C.dim : C.text, background: quiet ? 'transparent' : C.card, border: `1px solid ${quiet ? C.line : color}`, opacity: quiet ? 0.6 : 1 }}>
                  {m.name}{r?.codes.length ? <b style={{ color }}> {r.codes.length}</b> : null}
                </li>
              );
            })}
          </ul>
        </header>
      ) : (
        <Heading title="Trouble codes" note="Engine, gearbox, brakes, airbags, body, climate and more." />
      )}
      <div className="grid grid-cols-2 gap-3">
        <Btn tone="main" onClick={onScan} disabled={busy || disabled}>{busy ? 'Working...' : reports ? 'Read again' : 'Read all modules'}</Btn>
        <Btn tone="danger" onClick={() => { setWithSafety(false); setAsking(all); }} disabled={busy || disabled || moving || all.length === 0}>Clear all codes</Btn>
      </div>
      {moving && !!reports && <p role="status" className="text-[14px] leading-relaxed" style={{ color: C.amber }}>Clearing is off because the car reports {Math.round(speed)} km/h. Stop the car, ignition ON and engine off, then clear.</p>}
      {!reports && !busy && <p className="text-[14px] leading-relaxed" style={{ color: C.soft }}>Turn the ignition ON. Read first, then clear: the app needs to know which modules are there. Live gauges pause while it works.</p>}
      {busy && progress && <Card><Progress {...progress} /></Card>}

      {clears.length > 0 && (
        <Card aria-live="polite">
          <h3 className="text-[15px] font-bold" style={{ color: C.text }}>Result of the last clear</h3>
          <ul className="grid gap-3 mt-3">
            {clears.map((c) => (
              <li key={c.module.id} className="text-[14px]">
                <div className="flex justify-between gap-3">
                  <span style={{ color: C.text }}>{c.module.name}</span>
                  <b style={{ color: OUTCOME[c.outcome].color }}>{OUTCOME[c.outcome].label}</b>
                </div>
                <p className="text-[13px] mt-0.5 leading-snug" style={{ color: C.soft }}>{c.detail}</p>
                <details className="mt-1">
                  <summary className="text-[13px] py-1 cursor-pointer" style={{ color: C.dim }}>What was sent</summary>
                  <Raw exchange={c.exchange} />
                </details>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {sorted.map((r) => (
        <Card key={r.module.id}>
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-[16px] font-bold" style={{ color: C.text }}>{r.module.name}</h3>
              <p className="text-[13px]" style={{ color: r.codes.length ? C.red : r.status === 'refused' ? C.amber : C.good }}>
                {r.status === 'refused' ? 'Found, but would not give its codes' : count(r.codes.length)}
              </p>
            </div>
            {r.status === 'read' && <Btn onClick={() => { setWithSafety(true); setAsking([r]); }} disabled={busy || disabled || moving}>Clear</Btn>}
          </div>
          {r.detail && <p className="text-[13px] mt-2" style={{ color: C.soft }}>{r.detail}</p>}
          {r.codes.length > 0 && (
            <ul className="mt-3 grid gap-3">
              {r.codes.map((d) => (
                <li key={d.code + d.kind} className="border-t pt-3" style={{ borderColor: C.line }}>
                  <div className="flex items-baseline gap-3">
                    <span className="text-[20px] font-bold tabular-nums" style={{ color: C.text }}>{d.code}{d.failure ? `-${d.failure.toString(16).toUpperCase().padStart(2, '0')}` : ''}</span>
                    <span className="text-[13px] font-semibold" style={{ color: KIND[d.kind].color }}>{KIND[d.kind].label}</span>
                  </div>
                  <p className="text-[14px] leading-snug mt-0.5" style={{ color: C.soft }}>{describeDtc(d.code)}</p>
                  {notes[noteKey(r.module.id, d.code)] && <p className="text-[13px] mt-1" style={{ color: notes[noteKey(r.module.id, d.code)].kind === 'back' ? C.amber : C.dim }}>{noteText(notes[noteKey(r.module.id, d.code)])}</p>}
                </li>
              ))}
            </ul>
          )}
          <details className="mt-2">
            <summary className="text-[13px] py-2 cursor-pointer" style={{ color: C.dim }}>Raw replies from address {r.module.tx}{r.module.sub ? `, part ${r.module.sub}` : ''}</summary>
            <Raw exchange={r.exchange} />
          </details>
        </Card>
      ))}

      {freezeFrame && (
        <Card>
          <h3 className="text-[15px] font-bold" style={{ color: C.text }}>When {freezeFrame.dtc} was set</h3>
          <div className="grid grid-cols-2 gap-x-4 gap-y-2 mt-3">
            {freezeFrame.values.map((v) => (
              <div key={v.pid} className="text-[13px]" style={{ color: C.dim }}>{v.name}<div className="text-[16px] font-semibold" style={{ color: C.text }}>{show(v)}</div></div>
            ))}
          </div>
        </Card>
      )}
      {readiness && (
        <Card>
          <h3 className="text-[15px] font-bold" style={{ color: C.text }}>Check-engine light: {readiness.milOn ? 'ON' : 'off'}</h3>
          <p className="text-[13px] mt-1 leading-snug" style={{ color: C.soft }}>
            {readiness.monitors.some((m) => m.supported && !m.ready)
              ? `Self-checks not finished yet: ${readiness.monitors.filter((m) => m.supported && !m.ready).map((m) => m.name.toLowerCase()).join(', ')}. They finish during normal driving.`
              : 'All engine self-checks are finished.'}
          </p>
        </Card>
      )}

      {reports && !busy && (
        <div className="grid gap-2">
          {failed.map((r) => <p key={r.module.id} className="text-[13px]" style={{ color: C.amber }}>{r.module.name}: {r.detail}</p>)}
          {silent.length > 0 && <p className="text-[13px] leading-relaxed" style={{ color: C.dim }}>No reply from: {silent.map((r) => r.module.name.toLowerCase()).join(', ')}. Your car may not have them, or uses another address.</p>}
          <Btn onClick={onDeepSearch} disabled={disabled}>Search every address for more modules</Btn>
          <Btn tone="ghost" onClick={onShare}>Share this report</Btn>
        </div>
      )}

      {asking && (
        <Sheet title={everything ? 'Clear codes in every module?' : `Clear ${asking[0].module.name}?`} onClose={() => setAsking(null)}>
          <div className="text-[14px] leading-relaxed grid gap-2" style={{ color: C.soft }}>
            <p>This erases the codes in: {chosen.map((r) => r.module.name).join(', ')}.</p>
            {chosen.some((r) => /^7E|^F:/.test(r.module.id)) && <p>For the engine it also erases the saved fault snapshot, the emissions self-checks and some learned fuel values.</p>}
            <p>Ignition ON, engine OFF, car parked. If a module asks for its diagnostic mode, the app opens it. Each module is read again afterwards, so you see what really cleared. A fault that is still present comes back.</p>
            {running && <p style={{ color: C.amber }}>The engine is running now. Turn it off first, then ignition ON. Many modules refuse to clear with it running.</p>}
            {chosen.some((r) => r.module.safety) && <p style={{ color: C.amber }}>This includes airbags or an unknown module. Clearing does not repair an airbag fault. Have it checked if the light returns.</p>}
          </div>
          {everything && safety.length > 0 && (
            <label className="flex items-center gap-3 min-h-[44px] text-[14px]" style={{ color: C.text }}>
              <input type="checkbox" className="w-5 h-5 accent-[#E8C89A]" checked={withSafety} onChange={(e) => setWithSafety(e.target.checked)} />
              Also clear: {safety.map((r) => r.module.name).join(', ')}
            </label>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Btn onClick={() => setAsking(null)}>Cancel</Btn>
            <Btn tone="danger" disabled={!chosen.length} onClick={() => { setAsking(null); onClear(chosen); }}>Clear now</Btn>
          </div>
        </Sheet>
      )}
    </section>
  );
};
