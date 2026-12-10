import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ObdSession, SessionPhase } from './lib/obd/session';
import { Transport } from './lib/transport/types';
import { ReadingSample } from './lib/obd/modes';
import type { Dtc } from './lib/obd/dtc';
import type { EcuProbeResult, EcuDescriptor } from './lib/obd/scan';
import {
  LexusIsVariant,
  bestLexusIsGuess,
  LEXUS_IS_VARIANTS,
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

type Tab = 'dashboard' | 'codes' | 'scan' | 'vehicle' | 'analysis' | 'terminal';

const DEFAULT_POLL = [0x0c, 0x0d, 0x05, 0x0f, 0x10, 0x11, 0x04, 0x06, 0x07, 0x0e, 0x2f, 0x42];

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

  const connected = phase === 'ready' || phase === 'initializing' || phase === 'identifying';

  const redline = useMemo(() => {
    if (!variant) return 7000;
    if (variant.engineCode === '2JZ-GE') return 6800;
    if (variant.engineCode === '3S-GE') return 7700;
    if (variant.engineCode === '1G-FE') return 6600;
    if (variant.engineCode === '2GR-FSE') return 6700;
    if (variant.engineCode === '4GR-FSE') return 6400;
    if (variant.engineCode === '2UR-GSE') return 6900;
    return 7000;
  }, [variant]);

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
    const s = new ObdSession(transport);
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
    });
    s.on('reading', (r) => {
      setReadings((cur) => ({ ...cur, [r.pid]: r }));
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
      s.setPollInterval(220);
      s.startPolling();
      if (s.summary.vin) {
        upsertFromDetection(s.summary.vin, variant);
      }
    } catch (e: any) {
      setError(e?.message || 'Connect failed');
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
    await session.stop();
    setSession(null);
  }, [session, dtcs, summary.vin, summary.protocol, summary.adapterLabel]);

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

  const sendRaw = useCallback(
    (cmd: string) => {
      session?.elm.send(cmd).catch(() => {});
    },
    [session],
  );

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
      />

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
              AutiQ Garage talks to real ELM327 adapters over Bluetooth LE and USB. No fake data,
              no pretend readings — if nothing is connected, this screen stays honest.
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
            />
          )}
          {tab === 'codes' && (
            <DtcPanel
              stored={dtcs.stored}
              pending={dtcs.pending}
              permanent={dtcs.permanent}
              busy={dtcBusy}
              onRead={readCodes}
              onClear={clearCodes}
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
              onPick={setVariant}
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
