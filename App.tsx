import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ObdSession, SessionPhase, LinkStatus } from './lib/obd/session';
import { EnhancedPoller } from './lib/obd/enhanced';
import { isToyotaFamily } from './lib/obd/toyota';
import type { FreezeFrame } from './lib/obd/modes';
import type { SelfTestResult } from './lib/obd/selftest';
import { DriveRecorder } from './lib/logging/recorder';
import { createLogStore } from './lib/logging/store';
import { LogsPanel } from './components/garage/LogsPanel';
import { evaluateHealth } from './lib/vehicles/health';
import { Transport } from './lib/transport/types';
import { ReadingSample } from './lib/obd/modes';
import type { Dtc } from './lib/obd/dtc';
import type { EcuProbeResult, EcuDescriptor } from './lib/obd/scan';
import {
  LexusIsVariant,
  bestLexusIsGuess,
  LEXUS_IS_VARIANTS,
  thresholdsFor,
} from './lib/vehicles/lexus-is';
import { ConnectBar } from './components/garage/ConnectBar';
import { Dashboard } from './components/garage/Dashboard';
import { DtcPanel } from './components/garage/DtcPanel';
import { EcuScanPanel } from './components/garage/EcuScanPanel';
import { VehiclePanel } from './components/garage/VehiclePanel';
import { TerminalPanel, TerminalLine } from './components/garage/TerminalPanel';
import { AnalysisPanel } from './components/garage/AnalysisPanel';
import { BrandWordmark } from './components/garage/Brand';
import { upsertFromDetection, saveInspection } from './lib/storage/profiles';

type Tab = 'dashboard' | 'codes' | 'logs' | 'scan' | 'vehicle' | 'analysis' | 'terminal';

// Requested PIDs. Only the ones the engine reports as supported are polled;
// the session splits them into a fast tier (every round) and a slow tier.
const DEFAULT_POLL = [
  0x0c, 0x0d, 0x11, 0x04, 0x0e, 0x10, 0x0b, // fast: rpm, speed, throttle, load, timing, MAF, MAP
  0x05, 0x0f, 0x06, 0x07, 0x08, 0x09, 0x42, 0x2f, 0x46, 0x5c, 0x33, 0x1f, // slow
];
const ENHANCED_KEY_MIN = 0x100;
const SAVED_VARIANT_KEY = 'autiq.variantId';

const App: React.FC = () => {
  const [session, setSession] = useState<ObdSession | null>(null);
  const [phase, setPhase] = useState<SessionPhase>('idle');
  const [phaseMsg, setPhaseMsg] = useState('Waiting for adapter');
  const [tab, setTab] = useState<Tab>('dashboard');
  const [readings, setReadings] = useState<Record<number, ReadingSample>>({});
  const tracesRef = useRef<Record<number, number[]>>({});
  const [, forceTick] = useState(0);
  const [terminal, setTerminal] = useState<TerminalLine[]>([]);
  const [dtcs, setDtcs] = useState<{ stored: Dtc[]; pending: Dtc[]; permanent: Dtc[] }>({
    stored: [],
    pending: [],
    permanent: [],
  });
  const [dtcBusy, setDtcBusy] = useState(false);
  const [scanBusy, setScanBusy] = useState(false);
  const [scanProgress, setScanProgress] = useState<{ done: number; total: number; label: string } | null>(null);
  const [scanResults, setScanResults] = useState<EcuProbeResult[]>([]);
  const [variant, setVariant] = useState<LexusIsVariant | null>(null);
  const [summary, setSummary] = useState({
    vin: null as string | null,
    cals: [] as { id: string; cvn?: string }[],
    protocol: '',
    adapterLabel: '',
    voltage: 0,
  });
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<LinkStatus>({ state: 'disconnected', attempt: 0 });
  const [freezeFrame, setFreezeFrame] = useState<FreezeFrame | null | undefined>(undefined);
  const [selfTest, setSelfTest] = useState<SelfTestResult | null>(null);
  const [fastPath, setFastPath] = useState(false);
  const recorderRef = useRef(new DriveRecorder());
  const [recording, setRecording] = useState(false);
  const [logVersion, setLogVersion] = useState(0);
  const logStore = useMemo(() => createLogStore(), []);

  const connected = phase === 'ready' || phase === 'initializing' || phase === 'identifying';

  const redline = variant?.redlineRpm ?? 7000;
  const thresholds = thresholdsFor(variant);
  const linkDown = link.state !== 'live';

  // Remember a manually chosen vehicle: many GCC cars never answer the VIN request.
  useEffect(() => {
    try {
      const id = localStorage.getItem(SAVED_VARIANT_KEY);
      const v = id ? LEXUS_IS_VARIANTS.find((x) => x.id === id) : undefined;
      if (v) setVariant(v);
    } catch {}
  }, []);
  const pickVariant = useCallback((v: LexusIsVariant | null) => {
    setVariant(v);
    try {
      if (v) localStorage.setItem(SAVED_VARIANT_KEY, v.id);
      else localStorage.removeItem(SAVED_VARIANT_KEY);
    } catch {}
  }, []);

  // Toyota/Lexus enhanced (Mode 21) PIDs ride in the slow tier on a Toyota-family engine.
  useEffect(() => {
    if (!session) return;
    if (variant && isToyotaFamily('Lexus', variant.engineCode)) {
      if (!session.enhancedPoller) session.enableEnhanced(new EnhancedPoller());
    } else session.disableEnhanced();
  }, [session, variant]);

  // Guess a Lexus IS variant from the VIN the ECM returns.
  useEffect(() => {
    if (!summary.vin || variant) return;
    const g = bestLexusIsGuess(summary.vin);
    if (g) setVariant(g);
  }, [summary.vin, variant]);

  const connect = useCallback(async (transport: Transport) => {
    setError(null);
    setReadings({});
    tracesRef.current = {};
    setTerminal([]);
    setFreezeFrame(undefined);
    setSelfTest(null);
    const s = new ObdSession(transport);
    s.on('link', (l) => setLink(l));
    s.on('warning', (w) => setError(w));
    s.on('phase', ({ phase: p, message }) => {
      setPhase(p);
      setPhaseMsg(message);
      setSummary((cur) => ({
        ...cur,
        protocol: s.summary.protocol,
        adapterLabel: s.summary.adapterLabel,
        voltage: s.summary.voltage,
        vin: s.summary.vin,
        cals: s.summary.cals,
      }));
      setFastPath(s.summary.fastPath);
      if (p === 'ready') setError(null);
    });
    s.on('reading', (r) => {
      setReadings((cur) => ({ ...cur, [r.pid]: r }));
      recorderRef.current.add(r);
      if (r.ok && r.value !== null) {
        const t = tracesRef.current;
        const arr = t[r.pid] || [];
        arr.push(r.value as number);
        if (arr.length > 60) arr.shift();
        t[r.pid] = arr;
        forceTick((n) => (n + 1) % 1e9);
      }
    });
    s.on('log', (l) => {
      setTerminal((cur) => {
        const next = [...cur, l];
        return next.length > 200 ? next.slice(-200) : next;
      });
    });
    try {
      setSession(s);
      await s.start();
      s.setPollingPids(DEFAULT_POLL);
      s.startPolling();
      if (s.summary.vin) {
        upsertFromDetection(s.summary.vin, variant);
      }
    } catch (e: any) {
      setError(`${e?.message || 'Connect failed'}. Check the adapter is plugged in and the ignition is ON, then try again.`);
      try {
        await s.stop();
      } catch {}
      setSession(null);
    }
  }, [variant]);

  const disconnect = useCallback(async () => {
    if (!session) return;
    try {
      // Persist an inspection record for this session.
      saveInspection({
        id: `ins_${Date.now()}`,
        vehicleId: summary.vin || 'unknown',
        startedAt: Date.now() - 1,
        endedAt: Date.now(),
        protocol: summary.protocol,
        adapter: summary.adapterLabel,
        dtcs: [...dtcs.stored, ...dtcs.pending, ...dtcs.permanent].map((d) => ({
          code: d.code,
          kind: d.kind,
          ecu: d.ecu,
          description: d.description,
        })),
      });
    } catch {}
    if (recorderRef.current.recording) await stopRecording();
    await session.stop();
    setSession(null);
    setLink({ state: 'disconnected', attempt: 0 });
  }, [session, dtcs, summary.vin, summary.protocol, summary.adapterLabel]);

  const startRecording = useCallback(() => {
    recorderRef.current.start({
      vehicle: variant?.engine,
      vin: summary.vin,
      adapter: summary.adapterLabel,
      protocol: summary.protocol,
    });
    setRecording(true);
  }, [variant, summary.vin, summary.adapterLabel, summary.protocol]);

  async function stopRecording() {
    const log = recorderRef.current.stop();
    setRecording(false);
    if (log.rows.length > 0) {
      await logStore.save(log).catch((e) => setError(`Could not save the log: ${e?.message ?? e}`));
      setLogVersion((n) => n + 1);
    }
  }

  const readFreeze = useCallback(async () => {
    if (!session) return;
    setDtcBusy(true);
    try {
      setFreezeFrame(await session.readFreezeFrame());
    } finally {
      setDtcBusy(false);
    }
  }, [session]);

  const runSelfTestNow = useCallback(async () => {
    if (!session) return;
    session.stopPolling();
    try {
      setSelfTest(await session.selfTest());
    } finally {
      session.startPolling();
    }
  }, [session]);

  const readCodes = useCallback(async () => {
    if (!session) return;
    setDtcBusy(true);
    try {
      const r = await session.readAllDtcs();
      setDtcs(r);
    } finally {
      setDtcBusy(false);
    }
  }, [session]);

  const clearCodes = useCallback(async () => {
    if (!session) return;
    setDtcBusy(true);
    try {
      const ok = await session.clearDtcsWithConfirm(true);
      if (ok) setDtcs({ stored: [], pending: [], permanent: [] });
    } finally {
      setDtcBusy(false);
    }
  }, [session]);

  const scanEcus = useCallback(async () => {
    if (!session) return;
    setScanBusy(true);
    setScanResults([]);
    setScanProgress({ done: 0, total: 0, label: 'Starting' });
    try {
      const r = await session.scanAllEcus((p) => {
        setScanProgress({
          done: p.done,
          total: p.total,
          label: `${p.current.label} (${p.current.reqHeader})`,
        });
      });
      setScanResults(r);
    } finally {
      setScanBusy(false);
      setScanProgress(null);
    }
  }, [session]);

  // The terminal itself blocks write/reset commands unless the user unlocks them.
  const sendRaw = useCallback(
    (cmd: string) => {
      session?.elm.send(cmd).catch(() => {});
    },
    [session],
  );

  const health = useMemo(() => evaluateHealth(readings, thresholds), [readings, thresholds]);
  const enhancedReadings = Object.values(readings).filter((r) => r.pid >= ENHANCED_KEY_MIN);
  const bank2 = [0x08, 0x09].map((p) => readings[p]).filter(Boolean);

  const tabBtn = (t: Tab, label: string) => (
    <button
      key={t}
      onClick={() => setTab(t)}
      className="px-3 py-2 rounded-xl text-[10px] font-black tracking-[0.25em] uppercase"
      style={{
        background: tab === t ? '#132124' : 'transparent',
        color: tab === t ? '#E7F8F4' : '#6B8A95',
        border: `1px solid ${tab === t ? 'rgba(101,214,194,0.25)' : 'transparent'}`,
      }}
    >
      {label}
    </button>
  );

  return (
    <div
      className="h-screen w-screen flex flex-col overflow-hidden"
      style={{ background: '#07100F', color: '#D9E6EA', fontFamily: 'IBM Plex Sans, ui-sans-serif, system-ui' }}
    >
      <header
        className="flex items-center justify-between px-5 py-3 border-b"
        style={{ borderColor: 'rgba(101,214,194,0.08)' }}
      >
        <BrandWordmark />
        <div className="hidden md:flex gap-1">
          {tabBtn('dashboard', 'Live')}
          {tabBtn('codes', 'Codes')}
          {tabBtn('logs', recording ? '● Logs' : 'Logs')}
          {tabBtn('scan', 'ECUs')}
          {tabBtn('vehicle', 'Vehicle')}
          {tabBtn('analysis', 'Analysis')}
          {tabBtn('terminal', 'Terminal')}
        </div>
      </header>

      <ConnectBar
        connected={connected}
        phase={phaseMsg}
        protocol={summary.protocol}
        adapterLabel={summary.adapterLabel}
        voltage={summary.voltage}
        onConnect={connect}
        onDisconnect={disconnect}
        link={connected ? link : undefined}
        onReconnect={() => session?.reconnectNow()}
        onSelfTest={runSelfTestNow}
      />
      {connected && (
        <div className="px-5 py-1.5 text-[10px] font-mono tracking-wider flex flex-wrap gap-4" style={{ background: '#09130F', color: '#6B8A95' }}>
          <span>{variant ? variant.engine : 'Vehicle not chosen — pick it in the Vehicle tab'}</span>
          <span>{session?.activePids.length ?? 0} live PIDs</span>
          <span>{fastPath ? 'Fast link: engine-only' : 'Standard link'}</span>
          {recording && <span style={{ color: '#F26A6A' }}>● Recording</span>}
          <span>Do not use the screen while driving</span>
        </div>
      )}
      {selfTest && (
        <div className="px-5 py-3 text-[11px] border-b" style={{ background: '#0F1A1E', borderColor: 'rgba(101,214,194,0.08)' }}>
          <div className="flex items-center justify-between">
            <span className="font-black tracking-widest uppercase text-[10px]" style={{ color: selfTest.ok ? '#65D6C2' : '#F26A6A' }}>
              Self-test {selfTest.ok ? 'passed' : 'failed'}
            </span>
            <button onClick={() => setSelfTest(null)} className="text-[9px] font-mono uppercase" style={{ color: '#6B8A95' }}>Close</button>
          </div>
          <ul className="mt-1 grid gap-0.5">
            {selfTest.checks.map((c) => (
              <li key={c.name} style={{ color: c.ok ? '#9EB7BF' : '#F2B64A' }}>
                {c.ok ? '✓' : '✗'} {c.name}: {c.detail}
              </li>
            ))}
          </ul>
        </div>
      )}

      {error && (
        <div
          className="px-5 py-2 text-[11px]"
          style={{ background: '#2A1A1F', color: '#F26A6A', borderBottom: '1px solid rgba(242,106,106,0.3)' }}
        >
          {error}
        </div>
      )}

      {!connected && (
        <div className="flex-1 flex items-center justify-center p-8">
          <div
            className="max-w-xl w-full rounded-3xl p-8 text-center"
            style={{ background: '#0F1A1E', border: '1px solid rgba(101,214,194,0.1)' }}
          >
            <BrandWordmark />
            <h1 className="mt-6 text-2xl font-black tracking-tight" style={{ color: '#E7F8F4' }}>
              Connect your adapter
            </h1>
            <p className="mt-2 text-[12px] leading-relaxed" style={{ color: '#9EB7BF' }}>
              OBD-II diagnostics, live telemetry and data logging over a real ELM327 adapter
              (Bluetooth or USB). No simulated data: if nothing is connected, nothing is shown.
              This app reads the car; it does not tune or reflash the engine computer.
            </p>
            <ul
              className="mt-4 text-[11px] tracking-wider uppercase font-mono grid gap-1 text-left mx-auto max-w-sm"
              style={{ color: '#6B8A95' }}
            >
              <li>· BLE: Vgate, BlueDriver clones, Nordic UART ELM327</li>
              <li>· USB: FTDI / CH340 ELM327 over Web Serial</li>
              <li>· Protocols: CAN 11/29-bit, ISO-9141, KWP2000</li>
            </ul>
            <p className="mt-6 text-[10px]" style={{ color: '#5B7680' }}>
              Workshop use only. Keep ignition on for most reads; follow adapter and vehicle
              service procedures before clearing codes.
            </p>
          </div>
        </div>
      )}

      {connected && (
        <main className="flex-1 overflow-y-auto">
          {tab === 'dashboard' && (
            <Dashboard
              readings={readings}
              traces={tracesRef.current}
              lastTickAt={Date.now()}
              redline={redline}
              linkDown={linkDown}
            />
          )}
          {tab === 'dashboard' && (
            <section className="px-5 pb-24 grid gap-4">
              {health.length > 0 && (
                <div className="rounded-2xl p-4" style={{ background: '#0F1A1E', border: '1px solid rgba(101,214,194,0.08)', opacity: linkDown ? 0.4 : 1 }}>
                  <h3 className="text-[10px] font-black tracking-[0.3em] uppercase" style={{ color: '#D9E6EA' }}>
                    Health vs {variant ? variant.engineCode : 'generic'} normal ranges
                  </h3>
                  <ul className="mt-2 grid gap-1 text-[11px]">
                    {health.map((h) => (
                      <li key={h.key} style={{ color: h.level === 'fault' ? '#F26A6A' : h.level === 'watch' ? '#F2B64A' : '#9EB7BF' }}>
                        {h.level === 'ok' ? '●' : '▲'} <b>{h.label}</b> — {h.detail}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {(bank2.length > 0 || enhancedReadings.length > 0) && (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-2" style={{ opacity: linkDown ? 0.4 : 1 }}>
                  {[...bank2, ...enhancedReadings].map((r) => (
                    <div key={r.pid} className="rounded-xl p-3" style={{ background: '#132124' }}>
                      <div className="text-[9px] font-mono tracking-widest uppercase" style={{ color: '#6B8A95' }}>
                        {r.name}
                        {r.pid >= ENHANCED_KEY_MIN && <span style={{ color: '#F2B64A' }}> · advisory</span>}
                      </div>
                      <div className="text-[15px] font-black" style={{ color: '#E7F8F4' }}>
                        {r.value === null ? '—' : `${r.value} ${r.unit}`}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {variant?.redlineVerified === false && (
                <p className="text-[10px]" style={{ color: '#5B7680' }}>
                  Tach redline {variant.redlineRpm} rpm is not confirmed from a factory document for this engine.
                </p>
              )}
            </section>
          )}
          {tab === 'codes' && (
            <DtcPanel
              stored={dtcs.stored}
              pending={dtcs.pending}
              permanent={dtcs.permanent}
              busy={dtcBusy}
              onRead={readCodes}
              onClear={clearCodes}
              freezeFrame={freezeFrame}
              onReadFreezeFrame={readFreeze}
            />
          )}
          {tab === 'logs' && (
            <LogsPanel
              store={logStore}
              recording={recording}
              rowCount={recorderRef.current.rowCount}
              canRecord={!linkDown}
              onStart={startRecording}
              onStop={() => void stopRecording()}
              version={logVersion}
            />
          )}
          {tab === 'scan' && (
            <EcuScanPanel
              busy={scanBusy}
              progress={scanProgress}
              results={scanResults}
              onScan={scanEcus}
            />
          )}
          {tab === 'vehicle' && (
            <VehiclePanel
              vin={summary.vin}
              cals={summary.cals}
              protocol={summary.protocol}
              variant={variant}
              onPick={pickVariant}
            />
          )}
          {tab === 'analysis' && (
            <AnalysisPanel
              readings={readings}
              dtcs={[...dtcs.stored, ...dtcs.pending, ...dtcs.permanent]}
              vin={summary.vin}
              profile={variant?.engine}
            />
          )}
          {tab === 'terminal' && (
            <TerminalPanel lines={terminal} onSend={sendRaw} canSend={connected} />
          )}
        </main>
      )}

      {connected && (
        <nav
          className="md:hidden fixed bottom-0 left-0 right-0 flex overflow-x-auto border-t"
          style={{ background: '#0B1518', borderColor: 'rgba(101,214,194,0.08)' }}
        >
          {tabBtn('dashboard', 'Live')}
          {tabBtn('codes', 'Codes')}
          {tabBtn('logs', recording ? '● Logs' : 'Logs')}
          {tabBtn('scan', 'ECUs')}
          {tabBtn('vehicle', 'Vehicle')}
          {tabBtn('analysis', 'Analysis')}
          {tabBtn('terminal', 'Terminal')}
        </nav>
      )}
    </div>
  );
};

export default App;
