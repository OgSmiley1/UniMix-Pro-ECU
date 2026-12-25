import React, { useEffect, useState } from 'react';
import { WebBluetoothTransport } from '../../lib/transport/web-bluetooth';
import { WebSerialTransport } from '../../lib/transport/web-serial';
import { DemoTransport } from '../../lib/transport/demo';
import { AndroidBluetoothTransport, PairedDevice } from '../../lib/transport/android-bt';
import { Elm327 } from '../../lib/obd/elm327';
import { autoFindAdapter, rankCandidates } from '../../lib/obd/selftest';
import type { Transport } from '../../lib/transport/types';
import { loadLastAdapter } from '../../lib/storage/adapter';
import { BrandMark } from './Brand';
import { Btn, C, Card } from './ui';

/** The simulated adapter exists for development only, never in a release build. */
const SHOW_DEMO = import.meta.env.DEV;

export const ConnectScreen: React.FC<{ connecting: string | null; error: string | null; onConnect: (t: Transport) => void; onCancel: () => void; autoConnect: boolean }> = ({ connecting, error, onConnect, onCancel, autoConnect }) => {
  const android = AndroidBluetoothTransport.available();
  const [devices, setDevices] = useState<PairedDevice[] | null>(null);
  const [finding, setFinding] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const paired = async (): Promise<PairedDevice[] | null> => {
    setProblem(null);
    if (!(await AndroidBluetoothTransport.requestPermissions())) {
      setProblem('Android has not allowed Bluetooth for this app. Allow it in the phone settings, then try again.');
      return null;
    }
    const list = rankCandidates(AndroidBluetoothTransport.listPairedDevices());
    if (!list.length) setProblem('No paired devices. Pair the adapter in the phone’s Bluetooth settings first. The PIN is usually 1234 or 0000.');
    return list;
  };
  const find = async () => {
    const list = await paired();
    if (!list?.length) return;
    const hit = await autoFindAdapter(
      list,
      async (d) => {
        const t = new AndroidBluetoothTransport(d);
        const elm = new Elm327(t);
        try {
          await t.connect();
          await elm.open(true);
          return elm.adapterId;
        } finally {
          await elm.close();
          await t.disconnect().catch(() => undefined);
        }
      },
      (d, i, n) => setFinding(`Trying ${d.name || d.address} (${i + 1} of ${n})`),
    );
    setFinding(null);
    if (hit) return onConnect(new AndroidBluetoothTransport(hit.device));
    setProblem('No paired device answered like an OBD adapter. Is it plugged in, and is the ignition ON?');
    setDevices(list);
  };
  const last = android ? loadLastAdapter() : null;
  const reconnect = async () => {
    const list = await paired();
    const d = list?.find((x) => x.address === last?.address);
    if (d) onConnect(new AndroidBluetoothTransport(d));
    else if (list?.length) setProblem(`${last?.name || 'The last adapter'} is no longer paired with this phone.`);
  };
  useEffect(() => {
    if (autoConnect && last) void reconnect();
    // Only once, when the app opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const waiting = connecting ?? finding;

  return (
    <main className="flex-1 overflow-y-auto grid place-items-center p-5">
      <div className="w-full max-w-md grid gap-6">
        <div className="grid gap-5">
          <BrandMark size={64} />
          <h1 className="text-[34px] leading-[1.05] font-bold tracking-tight" style={{ color: C.text }}>Plug in the adapter and turn the ignition ON.</h1>
        </div>
        {waiting ? (
          <Card role="status">
            <p className="text-[16px] font-semibold" style={{ color: C.text }}>{waiting}</p>
            <p className="text-[13px] mt-1" style={{ color: C.dim }}>Finding the protocol can take up to a minute on an older car.</p>
            {connecting && <Btn className="mt-4" onClick={onCancel}>Cancel</Btn>}
          </Card>
        ) : (
          <div className="grid gap-3">
            {android ? (
              <>
                {last && <Btn tone="main" className="min-h-[56px] text-[17px]" onClick={() => void reconnect()}>Connect to {last.name || 'my adapter'}</Btn>}
                <Btn tone={last ? 'plain' : 'main'} className={last ? '' : 'min-h-[56px] text-[17px]'} onClick={() => void find()}>{last ? 'Find another adapter' : 'Find my adapter'}</Btn>
                <Btn onClick={() => void paired().then((l) => l && setDevices(l))}>Choose from paired devices</Btn>
              </>
            ) : (
              <>
                <Btn tone="main" className="min-h-[56px] text-[17px]" disabled={!WebBluetoothTransport.available()} onClick={() => onConnect(new WebBluetoothTransport())}>Connect by Bluetooth LE</Btn>
                <Btn disabled={!WebSerialTransport.available()} onClick={() => onConnect(new WebSerialTransport())}>Connect by USB</Btn>
              </>
            )}
            {SHOW_DEMO && <Btn tone="ghost" onClick={() => onConnect(new DemoTransport())}>Simulated car (development only)</Btn>}
          </div>
        )}
        {(problem || error) && !waiting && <p role="alert" className="text-[14px] leading-relaxed" style={{ color: C.amber }}>{problem ?? error}</p>}
        {devices && devices.length > 0 && !waiting && (
          <Card className="!p-0 overflow-hidden">
            {devices.map((d, i) => (
              <button key={d.address} onClick={() => onConnect(new AndroidBluetoothTransport(d))} className="w-full min-h-[56px] px-4 py-2 text-left" style={{ borderTop: i ? `1px solid ${C.line}` : 'none' }}>
                <div className="text-[16px] font-semibold" style={{ color: C.text }}>{d.name || 'Unnamed device'}</div>
                <div className="text-[12px]" style={{ color: C.dim }}>{d.address}</div>
              </button>
            ))}
          </Card>
        )}
      </div>
    </main>
  );
};
