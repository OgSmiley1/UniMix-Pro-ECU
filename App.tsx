import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ObdSession, SessionPhase, LinkStatus } from './lib/obd/session';
import type { FreezeFrame, Readiness, ReadingSample } from './lib/obd/modes';
import type { ClearReport, ModuleReport, ScanProgress } from './lib/obd/modules';
import type { SelfTestResult } from './lib/obd/selftest';
import { ExtrasPoller, TOYOTA_READINGS } from './lib/obd/extras';
import { describeDtc } from './lib/obd/dtc';
import { DriveRecorder } from './lib/logging/recorder';
import { createLogStore, exportCsv } from './lib/logging/store';
import { evaluateHealth } from './lib/vehicles/health';
import type { Transport } from './lib/transport/types';
import { LexusIsVariant, bestLexusIsGuess, LEXUS_IS_VARIANTS, thresholdsFor } from './lib/vehicles/lexus-is';
import { SprintTimer, TripMeter } from './lib/vehicles/trip';
import { CodeNote, loadHistory, recordClears, recordScan, saveHistory } from './lib/storage/history';
import { loadLastAdapter, saveLastAdapter } from './lib/storage/adapter';
import type { Point } from './components/garage/Graph';
import { UserSetup, loadSetup, saveSetup } from './lib/storage/custom';
import { Dashboard } from './components/garage/Dashboard';
import { CodesPanel } from './components/garage/CodesPanel';
import { DataPanel } from './components/garage/DataPanel';
import { ConsolePanel, ProtocolPicker } from './components/garage/ConsolePanel';
import { ConnectScreen } from './components/garage/ConnectScreen';
import { LogsPanel } from './components/garage/LogsPanel';
import { VehiclePanel } from './components/garage/VehiclePanel';
import { AnalysisPanel } from './components/garage/AnalysisPanel';
import { BrandMark } from './components/garage/Brand';
import { Btn, C, Card, Heading } from './components/garage/ui';

const VERSION = __APP_VERSION__;
const SAVED_VARIANT_KEY = 'autiq.variantId';
const TABS = [
  ['live', 'Live'],
  ['codes', 'Codes'],
  ['data', 'Data'],
  ['console', 'Console'],
  ['more', 'More'],
] as const;
/** How much of each reading the graphs keep. */
const TRACE_MS = 120_000;
type Tab = (typeof TABS)[number][0];

const App: React.FC = () => {
  const [session, setSession] = useState<ObdSession | null>(null);
  const [phase, setPhase] = useState<SessionPhase>('idle');
  const [phaseMsg, setPhaseMsg] = useState('');
  const [link, setLink] = useState<LinkStatus>({ state: 'disconnected', attempt: 0 });
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('live');
  const [readings, setReadings] = useState<Record<number, ReadingSample>>({});
  const [setup, setSetup] = useState<UserSetup>(loadSetup);
  const [variant, setVariant] = useState<LexusIsVariant | null>(() => {
    try {
      const id = localStorage.getItem(SAVED_VARIANT_KEY);
      return LEXUS_IS_VARIANTS.find((x) => x.id === id) ?? null;
    } catch {
      return null;
    }
  });

  const [reports, setReports] = useState<ModuleReport[] | null>(null);
  const [clears, setClears] = useState<ClearReport[]>([]);
  const [job, setJob] = useState<'codes' | 'data' | null>(null);
  const [progress, setProgress] = useState<ScanProgress | null>(null);
  const [freezeFrame, setFreezeFrame] = useState<FreezeFrame | null | undefined>();
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [selfTest, setSelfTest] = useState<SelfTestResult | null>(null);

  const [notes, setNotes] = useState<Record<string, CodeNote>>({});
  const traces = useRef<Record<number, Point[]>>({});
  const trip = useRef(new TripMeter());
  const [sprint, setSprint] = useState<SprintTimer | null>(null);
  const sprintRef = useRef<SprintTimer | null>(null);
  // Go back to the last adapter by itself only when the app opens, not after a disconnect.
  const [autoConnect, setAutoConnect] = useState(true);

  const recorder = useRef(new DriveRecorder());
  const [recording, setRecording] = useState(false);
  const [logVersion, setLogVersion] = useState(0);
  const logStore = useMemo(() => createLogStore(), []);

  const settingUp = phase === 'connecting' || phase === 'initializing' || phase === 'identifying';
  // The first connection shows the connect screen; a later reconnect keeps the app open.
  const [opened, setOpened] = useState(false);
  const linkDown = link.state !== 'live' || settingUp;

  const pickVariant = useCallback((v: LexusIsVariant | null) => {
    setVariant(v);
    try {
      if (v) localStorage.setItem(SAVED_VARIANT_KEY, v.id);
      else localStorage.removeItem(SAVED_VARIANT_KEY);
    } catch {
      /* private mode: the choice lasts until the app closes */
    }
  }, []);

  const changeSetup = useCallback((s: UserSetup) => {
    setSetup(s);
    saveSetup(s);
  }, []);

  useEffect(() => {
    if (!session) return;
    const defs = [...TOYOTA_READINGS, ...setup.readings];
    if (session.extrasPoller) session.extrasPoller.setReadings(defs);
    else session.setExtras(new ExtrasPoller(defs));
  }, [session, setup.readings]);
  useEffect(() => session?.setEdits(setup.edits), [session, setup.edits]);

  const connect = useCallback(async (transport: Transport) => {
    setError(null);
    setReadings({});
    setReports(null);
    setClears([]);
    setFreezeFrame(undefined);
    setReadiness(null);
    setSelfTest(null);
    setNotes({});
    setAutoConnect(false);
    traces.current = {};
    trip.current = new TripMeter();
    sprintRef.current = null;
    setSprint(null);
    const s = new ObdSession(transport, { hint: loadLastAdapter()?.protocol });
    s.on('link', (l) => {
      setLink(l);
      if (l.state === 'waiting') setError(null);
      if (l.state !== 'live') return;
      const guess = bestLexusIsGuess(s.summary.vin);
      if (guess) setVariant((v) => v ?? guess);
      const info = transport.info();
      if (info?.deviceId && info.vendor?.startsWith('SPP')) saveLastAdapter({ name: info.label, address: info.deviceId, protocol: s.summary.protocol });
    });
    s.on('warning', setError);
    s.on('phase', ({ phase: p, message }) => {
      setPhase(p);
      setPhaseMsg(message);
      if (p === 'ready') setError(null);
    });
    // Readings arrive many times a second; draw them in groups.
    let queue: Record<number, ReadingSample> = {};
    let timer: ReturnType<typeof setTimeout> | null = null;
    s.on('reading', (r) => {
      queue[r.pid] = r;
      recorder.current.add(r);
      trip.current.add(r);
      const timing = sprintRef.current;
      if (timing) {
        timing.add(r);
        if (timing.state === 'done' || timing.state === 'aborted') s.setFocus(null);
      }
      if (r.ok && r.value !== null) {
        const line = (traces.current[r.pid] ??= []);
        line.push({ t: r.ts, v: r.value });
        while (line[0].t < r.ts - TRACE_MS) line.shift();
      }
      timer ??= setTimeout(() => {
        const batch = queue;
        queue = {};
        timer = null;
        setReadings((cur) => ({ ...cur, ...batch }));
      }, 60);
    });
    setSession(s);
    try {
      await s.start();
      s.pollEverything();
      s.startPolling();
      setOpened(true);
    } catch (e) {
      await s.stop().catch(() => undefined);
      setSession(null);
      setError(`${(e as Error)?.message || 'Could not connect'}. Check that the adapter is plugged in and the ignition is ON.`);
    }
  }, []);

  const stopRecording = async () => {
    const log = recorder.current.stop();
    setRecording(false);
    if (!log.rows.length) return;
    await logStore.save(log).catch((e) => setError(`Could not save the log: ${e?.message ?? e}`));
    setLogVersion((n) => n + 1);
  };

  const disconnect = async () => {
    if (recorder.current.recording) await stopRecording();
    await session?.stop();
    setSession(null);
    setOpened(false);
    setTab('live');
  };

  /** Run one long job; polling waits by itself while it holds the adapter. */
  const run = async (kind: 'codes' | 'data', work: (s: ObdSession) => Promise<void>) => {
    if (!session || job) return;
    setJob(kind);
    setNotice(null);
    try {
      await work(session);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setJob(null);
      setProgress(null);
    }
  };

  const engineDetails = async (s: ObdSession, list: ModuleReport[]) => {
    setReadiness(await s.readReadiness().catch(() => null));
    const engineHasCodes = list.some((r) => /^(7E0|F:)/.test(r.module.id) && r.codes.length);
    setFreezeFrame(engineHasCodes ? await s.readFreezeFrame().catch(() => null) : null);
  };
  const startSprint = (on: boolean) => {
    const t = on ? new SprintTimer() : null;
    sprintRef.current = t;
    setSprint(t);
    session?.setFocus(on ? [0x0d] : null);
  };
  const remember = (list: ModuleReport[]) => {
    const { history, notes: found } = recordScan(loadHistory(), list);
    saveHistory(history);
    setNotes(found);
  };
  const scan = () =>
    run('codes', async (s) => {
      setClears([]);
      setReports([]);
      const list = await s.scanModules(undefined, setProgress, (r) => setReports((cur) => [...(cur ?? []), r]));
      setReports(list);
      remember(list);
      await engineDetails(s, list);
    });
  const deepSearch = () =>
    run('codes', async (s) => {
      const found = await s.searchAllModules(setProgress);
      setReports((cur) => [...(cur ?? []).filter((r) => !found.some((f) => f.module.id === r.module.id)), ...found]);
      remember([...(reports ?? []), ...found]);
      setNotice(found.length ? `Found ${found.length} more module${found.length === 1 ? '' : 's'}.` : 'No other modules answered.');
    });
  const clear = (targets: ModuleReport[]) =>
    run('codes', async (s) => {
      setClears([]);
      const done = await s.clearModules(true, targets, setProgress, (c) => setClears((cur) => [...cur, c]));
      saveHistory(recordClears(loadHistory(), targets, done));
      const next = (reports ?? []).map((r) => done.find((c) => c.module.id === r.module.id)?.after ?? r);
      setReports(next);
      await engineDetails(s, next);
    });
  const tryUnlisted = () =>
    run('data', async (s) => {
      const found = await s.tryUnlisted(setProgress);
      s.extrasPoller?.retry();
      setNotice(found.length ? `Found ${found.length} more reading${found.length === 1 ? '' : 's'}.` : 'No unlisted standard readings answered.');
    });

  const share = (name: string, text: string) => {
    const r = exportCsv(`${name}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.txt`, text, 'share', 'text/plain');
    if (!r.ok) setError(`Could not share: ${r.where}`);
  };
  const head = () => {
    const x = session?.summary;
    return [`AutiQ Garage ${VERSION}`, variant?.engine ?? 'Vehicle not chosen', `Adapter: ${x?.adapterLabel}`, `Protocol: ${x?.protocol}`, `Standard readings: ${x?.supported.map((p) => p.toString(16).toUpperCase()).join(' ')}`, ''];
  };
  const shareLog = () => session && share('autiq-adapter-log', [...head(), ...session.log.map((l) => `${new Date(l.at).toISOString().slice(11, 23)} ${l.dir === 'tx' ? '>' : ' '} ${l.text.replace(/[\r\n]+/g, ' | ')}`)].join('\n'));
  const shareReport = () =>
    share('autiq-codes', [
      ...head(),
      ...(reports ?? []).flatMap((r) => [
        `${r.module.name} (${r.module.id}): ${r.status}${r.detail ? `, ${r.detail}` : ''}`,
        ...r.codes.map((d) => `  ${d.code} ${d.kind}: ${describeDtc(d.code)}`),
        ...r.exchange.map((x) => `    > ${x.sent}  ${x.reply.replace(/[\r\n]+/g, ' | ')}`),
      ]),
      ...clears.map((c) => `Clear ${c.module.name}: ${c.outcome}. ${c.detail}`),
    ].join('\n'));

  const health = useMemo(() => evaluateHealth(readings, thresholdsFor(variant)), [readings, variant]);
  const codes = (reports ?? []).flatMap((r) => r.codes);
  const speed = readings[0x0d]?.value ?? 0;
  const rpm = readings[0x0c]?.value ?? 0;
  const status = link.state === 'live' && !settingUp ? (job ? 'Working' : session?.adapterTouched ? 'Paused' : 'Live') : link.state === 'waiting' && !settingUp ? 'Waiting' : link.state === 'disconnected' && !settingUp ? 'Disconnected' : 'Reconnecting';

  const shell = (children: React.ReactNode) => (
    <div className="app-height flex flex-col overflow-hidden" style={{ background: C.bg, color: C.text, paddingTop: 'env(safe-area-inset-top)' }}>{children}</div>
  );

  if (!session || !opened) {
    return shell(<ConnectScreen connecting={session ? phaseMsg || 'Connecting' : null} error={error} onConnect={(t) => void connect(t)} onCancel={() => void disconnect()} autoConnect={autoConnect} />);
  }

  const tabs = (cls: string) => (
    <nav className={cls} style={{ borderColor: C.line }} aria-label="Sections">
      {TABS.map(([id, label]) => (
        <button
          key={id}
          onClick={() => setTab(id)}
          aria-current={tab === id ? 'page' : undefined}
          className="flex-1 md:flex-none min-h-[56px] md:min-h-[44px] md:px-4 text-[14px] font-semibold relative"
          style={{ color: tab === id ? C.gold : C.dim }}
        >
          {label}
          {id === 'codes' && codes.length > 0 && <span className="ml-1 tabular-nums" style={{ color: C.red }}>{codes.length}</span>}
          {id === 'more' && recording && <span className="ml-1" style={{ color: C.red }}>rec</span>}
          {tab === id && <span className="absolute left-1/2 -translate-x-1/2 top-0 h-[3px] w-8 rounded-b-full" style={{ background: C.gold }} />}
        </button>
      ))}
    </nav>
  );

  return shell(
    <>
      <header className="flex items-center justify-between gap-3 px-4 py-2 border-b" style={{ borderColor: C.line }}>
        <div className="flex items-center gap-3 min-w-0">
          <BrandMark size={32} />
          <div className="min-w-0">
            <div className="text-[15px] font-bold truncate">{variant ? `Lexus ${variant.engine.replace(/.*\((.*)\)/, '$1')}` : 'AutiQ Garage'}</div>
            <div className="text-[12px] truncate" style={{ color: C.dim }}>{session.summary.protocol === 'unknown' ? session.summary.adapterLabel : session.summary.protocol}</div>
          </div>
        </div>
        {tabs('hidden md:flex')}
        <div className="flex items-center gap-2 text-[13px] font-semibold shrink-0" role="status" style={{ color: status === 'Live' ? C.good : C.amber }}>
          <span className="w-2 h-2 rounded-full" style={{ background: 'currentColor' }} />
          {status}
        </div>
      </header>

      {link.state !== 'live' && (
        <div className="flex items-center justify-between gap-3 px-4 py-2 text-[14px]" style={{ background: '#2A2218', color: C.amber }}>
          <span>{settingUp ? phaseMsg : link.state === 'waiting' ? 'Adapter connected. Turn the ignition ON and the app carries on by itself.' : link.state === 'reconnecting' ? `Lost the car. Trying again (${link.attempt}).` : 'Disconnected. The values shown are old.'}</span>
          <Btn onClick={() => session.reconnectNow()} disabled={settingUp}>Reconnect</Btn>
        </div>
      )}
      {(error || notice) && (
        <div role="alert" className="flex items-center justify-between gap-3 px-4 py-2 text-[14px]" style={{ background: error ? '#2A1A1F' : '#13271F', color: error ? '#FFA3A3' : C.good }}>
          <span className="leading-snug">{error ?? notice}</span>
          <Btn tone="ghost" onClick={() => { setError(null); setNotice(null); }}>Close</Btn>
        </div>
      )}

      <main className="flex-1 overflow-y-auto overscroll-contain">
        {tab === 'live' && (
          <Dashboard
            readings={readings}
            redline={variant?.redlineRpm ?? 6500}
            redlineVerified={!!variant?.redlineVerified}
            linkDown={linkDown}
            busy={!!job || session.adapterTouched}
            supported={session.summary.supported}
            health={health}
            pins={setup.pins}
            traces={traces.current}
            trip={trip.current.totals()}
            onResetTrip={() => (trip.current = new TripMeter())}
            sprint={sprint}
            onSprint={startSprint}
            onOpenData={() => setTab('data')}
          />
        )}
        {tab === 'codes' && (
          <CodesPanel
            reports={reports}
            clears={clears}
            notes={notes}
            busy={job === 'codes'}
            progress={progress}
            disabled={linkDown || !!job}
            moving={speed > 0}
            speed={speed}
            running={rpm > 0}
            onScan={() => void scan()}
            onDeepSearch={() => void deepSearch()}
            onClear={(t) => void clear(t)}
            onShare={shareReport}
            freezeFrame={freezeFrame}
            readiness={readiness}
          />
        )}
        {tab === 'data' && (
          <DataPanel
            readings={readings}
            supported={session.summary.supported}
            poller={session.extrasPoller}
            setup={setup}
            onSetup={changeSetup}
            onTryUnlisted={() => void tryUnlisted()}
            progress={job === 'data' ? progress : null}
            disabled={linkDown || !!job}
          />
        )}
        {tab === 'console' && <ConsolePanel session={session} setup={setup} onSetup={changeSetup} disabled={linkDown || !!job} moving={speed > 0} onShareLog={shareLog} />}
        {tab === 'more' && (
          <div className="p-4 grid gap-6 max-w-3xl mx-auto">
            <LogsPanel
              store={logStore}
              recording={recording}
              rowCount={recorder.current.rowCount}
              canRecord={!linkDown}
              onStart={() => {
                recorder.current.start({ vehicle: variant?.engine, vin: session.summary.vin, adapter: session.summary.adapterLabel, protocol: session.summary.protocol });
                setRecording(true);
              }}
              onStop={() => void stopRecording()}
              version={logVersion}
            />
            <AnalysisPanel readings={readings} dtcs={codes} />
            <VehiclePanel vin={session.summary.vin} cals={session.summary.cals} variant={variant} onPick={pickVariant} />
            <section className="grid gap-3">
              <Heading title="Connection" />
              <ProtocolPicker session={session} disabled={linkDown || !!job} onDone={(ok) => setNotice(ok ? `Connected with ${session.summary.protocol}.` : null)} />
              {selfTest && (
                <Card>
                  <ul className="grid gap-2 text-[14px]">
                    {selfTest.checks.map((c) => (
                      <li key={c.name} style={{ color: C.soft }}><b style={{ color: c.ok ? C.good : C.amber }}>{c.ok ? 'OK' : 'Problem'}</b> {c.name}: {c.detail}</li>
                    ))}
                  </ul>
                </Card>
              )}
              <div className="grid grid-cols-2 gap-3">
                <Btn onClick={() => void session.selfTest().then(setSelfTest, (e) => setError(e.message))} disabled={linkDown || !!job}>Test adapter</Btn>
                <Btn onClick={shareLog}>Share adapter log</Btn>
                <Btn tone="danger" className="col-span-2" onClick={() => void disconnect()}>Disconnect</Btn>
              </div>
              <p className="text-[12px] leading-relaxed" style={{ color: C.dim }}>
                AutiQ Garage {VERSION}. Toyota data definitions adapted from OBDb Lexus-IS, CC BY-SA 4.0. Module addresses from commaai/opendbc, MIT.
              </p>
            </section>
          </div>
        )}
      </main>
      {tabs('md:hidden flex border-t')}
      <div className="md:hidden" style={{ height: 'env(safe-area-inset-bottom)' }} />
    </>,
  );
};

export default App;
