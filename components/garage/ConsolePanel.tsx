import React, { useEffect, useRef, useState } from 'react';
import type { ObdSession } from '../../lib/obd/session';
import type { CanTarget, ElmResponse, Protocol } from '../../lib/obd/elm327';
import { PROTOCOL_BY_NUMBER } from '../../lib/obd/elm327';
import { classifyCommand } from '../../lib/obd/guard';
import { explainNegative } from '../../lib/obd/negative';
import { LEXUS_MODULES } from '../../lib/obd/modules';
import type { UserSetup } from '../../lib/storage/custom';
import { Btn, C, Card, Field, Heading, Sheet, selectStyle } from './ui';

interface Props {
  session: ObdSession;
  setup: UserSetup;
  onSetup: (s: UserSetup) => void;
  disabled: boolean;
  /** Nothing that changes the car is sent while driving. */
  moving: boolean;
  onShareLog: () => void;
}

const hex = (b: number[]) => b.map((x) => x.toString(16).toUpperCase().padStart(2, '0')).join(' ');

function explain(r: ElmResponse): { ok: boolean; text: string } {
  if (r.error) return { ok: false, text: r.error === 'NO DATA' ? 'No answer. Nothing there understood it.' : r.error === '?' ? 'The adapter does not know this command.' : r.error };
  const no = r.frames.find((f) => f.service === 0x7f);
  if (no && r.frames.length === 1) return { ok: false, text: `Refused: ${explainNegative(no.data[1])}` };
  if (r.frames.length) return { ok: true, text: r.frames.map((f) => `${f.ecu ?? 'Car'}: ${hex(f.raw)}`).join('\n') };
  return { ok: true, text: r.text || 'Sent' };
}

/** Requests whose effect can outlast the session. They get a stronger warning. */
const lasting = (cmd: string) => /^(11|27|2E|34|35|36|37|3B|3D)/i.test(cmd.replace(/\s/g, ''));

export const ConsolePanel: React.FC<Props> = ({ session, setup, onSetup, disabled, moving, onShareLog }) => {
  const [cmd, setCmd] = useState('');
  const [target, setTarget] = useState('');
  const [asking, setAsking] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [, tick] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 400);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  });

  const kind = classifyCommand(cmd);
  const resolve = (): CanTarget | undefined | string => {
    const t = target.trim().toUpperCase();
    if (!t) return undefined;
    const known = LEXUS_MODULES.find((m) => m.id === t);
    if (known) return known;
    const m = /^(7[0-9A-F]{2})(?::([0-9A-F]{2}))?$/.exec(t);
    if (!m) return 'Address must look like 7B0 or 750:40';
    return { tx: m[1], rx: (parseInt(m[1], 16) + 8).toString(16).toUpperCase(), sub: m[2] };
  };
  const where = LEXUS_MODULES.find((m) => m.id === target)?.name ?? (target || 'the engine, or whatever live data is using');

  const send = async (confirmed: boolean) => {
    const t = resolve();
    if (typeof t === 'string') return setResult({ ok: false, text: t });
    setBusy(true);
    setResult(null);
    try {
      setResult(explain(await session.sendCommand(cmd, t, confirmed)));
    } catch (e) {
      setResult({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!cmd.trim()) return;
    if (kind === 'read') void send(false);
    else setAsking(true);
  };
  const remember = () => onSetup({ ...setup, commands: [...setup.commands, { id: `${Date.now()}`, name: `${cmd.trim().toUpperCase()}${target ? ` to ${LEXUS_MODULES.find((m) => m.id === target)?.name ?? target}` : ''}`, target, command: cmd.trim() }] });

  return (
    <section className="p-4 grid gap-4 max-w-3xl mx-auto">
      <Heading title="Console" note="Send any command through the adapter. Anything that changes the car asks you first." />
      {session.adapterTouched && (
        <Card style={{ borderColor: 'rgba(242,182,74,0.35)' }}>
          <p className="text-[14px]" style={{ color: C.soft }}>Live gauges are paused because you changed an adapter setting.</p>
          <Btn tone="main" className="mt-3" onClick={() => void session.restoreAdapter()}>Reset adapter and go live</Btn>
        </Card>
      )}
      <form onSubmit={submit} className="grid gap-3">
        <label className="grid gap-1 text-[13px]" style={{ color: C.soft }}>
          Send to
          <select value={LEXUS_MODULES.some((m) => m.id === target) || target === '' ? target : 'other'} onChange={(e) => setTarget(e.target.value === 'other' ? '7' : e.target.value)} className="min-h-[44px] rounded-xl px-3 text-[16px]" style={selectStyle}>
            <option value="">Current module (normally the engine)</option>
            {LEXUS_MODULES.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.id})</option>)}
            <option value="other">Another address...</option>
          </select>
        </label>
        {target !== '' && !LEXUS_MODULES.some((m) => m.id === target) && <Field label="Address" value={target} onChange={(e) => setTarget(e.target.value.toUpperCase())} hint="Like 7B0, or 750:40 for a part behind the body computer" />}
        <Field label="Command" value={cmd} onChange={(e) => setCmd(e.target.value)} placeholder="010C" hint={!cmd.trim() ? 'Hex bytes for the car, or AT commands for the adapter' : kind === 'read' ? 'Only reads' : kind === 'adapter' ? 'Changes an adapter setting' : moving ? 'Can change the car, so it is blocked while driving' : 'Can change something in the car'} />
        <div className="grid grid-cols-2 gap-3">
          <Btn type="submit" tone="main" disabled={disabled || busy || !cmd.trim() || (moving && kind !== 'read')}>{busy ? 'Sending...' : 'Send'}</Btn>
          <Btn onClick={remember} disabled={!cmd.trim()}>Save command</Btn>
        </div>
      </form>
      {result && <pre role="status" className="text-[14px] whitespace-pre-wrap break-all rounded-xl p-3" style={{ background: C.card, color: result.ok ? C.text : C.amber }}>{result.text}</pre>}
      {setup.commands.length > 0 && (
        <div className="grid gap-2">
          {setup.commands.map((c) => (
            <div key={c.id} className="flex gap-2">
              <Btn className="flex-1 text-left" onClick={() => { setCmd(c.command); setTarget(c.target); }}>{c.name}</Btn>
              <Btn aria-label={`Delete ${c.name}`} onClick={() => onSetup({ ...setup, commands: setup.commands.filter((x) => x.id !== c.id) })}>Delete</Btn>
            </div>
          ))}
        </div>
      )}
      <div className="flex items-center justify-between">
        <h3 className="text-[15px] font-bold" style={{ color: C.text }}>Adapter traffic</h3>
        <Btn tone="ghost" onClick={onShareLog}>Share log</Btn>
      </div>
      <div ref={box} onScroll={(e) => { const b = e.currentTarget; stick.current = b.scrollHeight - b.scrollTop - b.clientHeight < 40; }} className="rounded-2xl p-3 font-mono text-[12px] leading-relaxed overflow-y-auto h-[300px] break-all" style={{ background: '#050B0B', border: `1px solid ${C.line}` }}>
        {session.log.slice(-250).map((l, i) => <div key={i} style={{ color: l.dir === 'tx' ? C.teal : C.soft }}>{l.dir === 'tx' ? '> ' : ''}{l.text.replace(/\n/g, ' | ')}</div>)}
      </div>
      {asking && (
        <Sheet title={kind === 'adapter' ? 'Change the adapter?' : 'Send this to the car?'} onClose={() => setAsking(false)}>
          <div className="rounded-xl p-4" style={{ background: C.bg }}>
            <div className="text-[24px] font-mono font-bold break-all" style={{ color: C.text }}>{cmd.trim().toUpperCase()}</div>
            {kind !== 'adapter' && <div className="text-[14px] mt-1" style={{ color: C.soft }}>to {where}</div>}
          </div>
          <p className="text-[14px] leading-relaxed" style={{ color: C.soft }}>
            {kind === 'adapter'
              ? 'This only changes the adapter, not the car. Live gauges pause until you reset it.'
              : lasting(cmd)
                ? 'This can permanently change or lock a computer in the car, and the app cannot undo it. Send it only if you know exactly what it does in this module.'
                : 'This can erase data or make a part of the car move or switch. Car parked, engine off unless the command needs it, hands clear.'}
          </p>
          <div className="grid grid-cols-2 gap-3">
            <Btn onClick={() => setAsking(false)}>Cancel</Btn>
            <Btn tone="danger" onClick={() => { setAsking(false); void send(true); }}>Send it</Btn>
          </div>
        </Sheet>
      )}
    </section>
  );
};

export const ProtocolPicker: React.FC<{ session: ObdSession; disabled: boolean; onDone: (ok: boolean) => void }> = ({ session, disabled, onDone }) => {
  const [busy, setBusy] = useState(false);
  return (
    <label className="grid gap-1 text-[13px]" style={{ color: C.soft }}>
      Protocol
      <select
        value={session.protocolMode}
        disabled={disabled || busy}
        onChange={async (e) => {
          setBusy(true);
          const ok = await session.useProtocol(e.target.value as Protocol).catch(() => false);
          setBusy(false);
          onDone(ok);
        }}
        className="min-h-[44px] rounded-xl px-3 text-[16px]"
        style={selectStyle}
      >
        {Object.values(PROTOCOL_BY_NUMBER).map((p) => <option key={p} value={p}>{p === 'auto' ? 'Automatic (recommended)' : p}</option>)}
      </select>
      {busy && <span style={{ color: C.dim }}>Switching...</span>}
    </label>
  );
};
