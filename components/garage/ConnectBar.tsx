import React, { useEffect, useState } from 'react';
import { WebBluetoothTransport } from '../../lib/transport/web-bluetooth';
import { WebSerialTransport } from '../../lib/transport/web-serial';
import { DemoTransport } from '../../lib/transport/demo';
import {
  AndroidBluetoothTransport,
  PairedDevice,
} from '../../lib/transport/android-bt';
import { Transport } from '../../lib/transport/types';

interface Props {
  connected: boolean;
  phase: string;
  protocol: string;
  adapterLabel: string;
  voltage: number;
  onConnect: (t: Transport) => void;
  onDisconnect: () => void;
}

export const ConnectBar: React.FC<Props> = ({
  connected,
  phase,
  protocol,
  adapterLabel,
  voltage,
  onConnect,
  onDisconnect,
}) => {
  const ble = WebBluetoothTransport.available();
  const serial = WebSerialTransport.available();
  const android = AndroidBluetoothTransport.available();
  const [showPicker, setShowPicker] = useState(false);
  const [paired, setPaired] = useState<PairedDevice[]>([]);
  const [pickerError, setPickerError] = useState<string | null>(null);

  const openPairedPicker = async () => {
    setPickerError(null);
    const ok = await AndroidBluetoothTransport.requestPermissions();
    if (!ok) {
      setPickerError('Bluetooth permission denied — grant it in Android settings and retry.');
      return;
    }
    const list = AndroidBluetoothTransport.listPairedDevices();
    // Favour ELM-looking names, but show everything so the user can pick
    // oddly-named clones.
    list.sort((a, b) => {
      const score = (n: string) => (/elm|obd|v-?link|vgate|icar/i.test(n) ? 0 : 1);
      return score(a.name) - score(b.name);
    });
    setPaired(list);
    setShowPicker(true);
  };

  useEffect(() => {
    if (!showPicker) return;
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') setShowPicker(false); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [showPicker]);

  return (
    <div
      className="w-full px-5 py-3 border-b flex flex-wrap items-center gap-3 relative"
      style={{
        background: '#0B1518',
        borderColor: 'rgba(101,214,194,0.08)',
      }}
    >
      <div className="flex items-center gap-2">
        <span
          className="w-2 h-2 rounded-full"
          style={{
            background: connected ? '#65D6C2' : '#4B6670',
            boxShadow: connected ? '0 0 10px rgba(101,214,194,0.6)' : 'none',
          }}
        />
        <span
          className="text-[9px] font-black tracking-[0.25em] uppercase"
          style={{ color: connected ? '#65D6C2' : '#6B8A95' }}
        >
          {connected ? 'Adapter linked' : 'Disconnected'}
        </span>
      </div>

      <div className="flex-1 min-w-[200px] flex gap-6 text-[9px] font-mono tracking-[0.2em] uppercase" style={{ color: '#6B8A95' }}>
        <div>
          <div style={{ color: '#3E5962' }}>Protocol</div>
          <div style={{ color: '#D9E6EA' }}>{protocol || '—'}</div>
        </div>
        <div>
          <div style={{ color: '#3E5962' }}>Adapter</div>
          <div style={{ color: '#D9E6EA' }}>{adapterLabel || '—'}</div>
        </div>
        <div>
          <div style={{ color: '#3E5962' }}>Battery</div>
          <div style={{ color: voltage && voltage < 12.2 ? '#F2B64A' : '#D9E6EA' }}>
            {voltage ? `${voltage.toFixed(1)} V` : '—'}
          </div>
        </div>
        <div>
          <div style={{ color: '#3E5962' }}>Status</div>
          <div style={{ color: '#D9E6EA' }}>{phase}</div>
        </div>
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        {!connected && (
          <>
            {android && (
              <button
                onClick={openPairedPicker}
                className="px-4 py-2 rounded-xl text-[10px] font-black tracking-widest uppercase"
                style={{ background: '#65D6C2', color: '#0B1518' }}
                title="Classic Bluetooth SPP — works with cheap ELM327 clones"
              >
                Pair SPP
              </button>
            )}
            <button
              disabled={!ble}
              onClick={() => onConnect(new WebBluetoothTransport())}
              className="px-4 py-2 rounded-xl text-[10px] font-black tracking-widest uppercase disabled:opacity-40"
              style={{ background: android ? '#1D2F35' : '#65D6C2', color: android ? '#D9E6EA' : '#0B1518', border: android ? '1px solid rgba(101,214,194,0.2)' : 'none' }}
              title={ble ? 'Pair over Bluetooth LE' : 'Web Bluetooth not supported'}
            >
              Connect BLE
            </button>
            <button
              disabled={!serial}
              onClick={() => onConnect(new WebSerialTransport())}
              className="px-4 py-2 rounded-xl text-[10px] font-black tracking-widest uppercase disabled:opacity-40"
              style={{ background: '#1D2F35', color: '#D9E6EA', border: '1px solid rgba(101,214,194,0.2)' }}
            >
              Connect USB
            </button>
            <button
              onClick={() => onConnect(new DemoTransport())}
              className="px-3 py-2 rounded-xl text-[9px] font-mono tracking-widest uppercase"
              style={{ background: 'transparent', color: '#6B8A95', border: '1px dashed rgba(107,138,149,0.3)' }}
              title="Simulated adapter — demo only, clearly labelled"
            >
              Demo mode
            </button>
          </>
        )}
        {connected && (
          <button
            onClick={onDisconnect}
            className="px-4 py-2 rounded-xl text-[10px] font-black tracking-widest uppercase"
            style={{ background: '#2A1A1F', color: '#F26A6A', border: '1px solid rgba(242,106,106,0.3)' }}
          >
            Disconnect
          </button>
        )}
      </div>

      {showPicker && (
        <div
          className="absolute inset-x-0 top-full z-50 mx-auto max-w-lg mt-1 rounded-2xl p-4"
          style={{ background: '#0F1A1E', border: '1px solid rgba(101,214,194,0.2)', boxShadow: '0 20px 40px rgba(0,0,0,0.5)' }}
        >
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-[10px] font-black tracking-[0.3em] uppercase" style={{ color: '#D9E6EA' }}>
              Paired Bluetooth devices
            </h3>
            <button
              onClick={() => setShowPicker(false)}
              className="text-[9px] font-mono tracking-widest uppercase"
              style={{ color: '#6B8A95' }}
            >
              Close
            </button>
          </div>
          {pickerError && (
            <div className="text-[11px] mb-2" style={{ color: '#F26A6A' }}>
              {pickerError}
            </div>
          )}
          {paired.length === 0 ? (
            <div className="text-[11px]" style={{ color: '#6B8A95' }}>
              No paired devices. Pair the ELM327 in Android settings first (PIN 1234 or 0000).
            </div>
          ) : (
            <ul className="space-y-1 max-h-64 overflow-y-auto">
              {paired.map((d) => (
                <li key={d.address}>
                  <button
                    onClick={() => {
                      setShowPicker(false);
                      onConnect(new AndroidBluetoothTransport(d));
                    }}
                    className="w-full text-left rounded-xl p-2"
                    style={{ background: '#132124', border: '1px solid rgba(101,214,194,0.08)' }}
                  >
                    <div className="text-[12px] font-black" style={{ color: '#E7F8F4' }}>
                      {d.name || 'Unnamed'}
                    </div>
                    <div className="text-[9px] font-mono tracking-widest" style={{ color: '#6B8A95' }}>
                      {d.address}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};

export default ConnectBar;
