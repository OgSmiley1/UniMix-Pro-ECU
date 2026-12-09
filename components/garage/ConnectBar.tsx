import React from 'react';
import { WebBluetoothTransport } from '../../lib/transport/web-bluetooth';
import { WebSerialTransport } from '../../lib/transport/web-serial';
import { DemoTransport } from '../../lib/transport/demo';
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
  return (
    <div
      className="w-full px-5 py-3 border-b flex flex-wrap items-center gap-3"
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

      <div className="flex items-center gap-2">
        {!connected && (
          <>
            <button
              disabled={!ble}
              onClick={() => onConnect(new WebBluetoothTransport())}
              className="px-4 py-2 rounded-xl text-[10px] font-black tracking-widest uppercase disabled:opacity-40"
              style={{ background: '#65D6C2', color: '#0B1518' }}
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
    </div>
  );
};

export default ConnectBar;
