import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AndroidBluetoothTransport } from '../lib/transport/android-bt';

const dev = { name: 'OBDII', address: 'AA', bondState: 12, deviceClass: 0 };
let calls: { address: string; id: string }[];
let closed: number;
const emit = (t: any, p: object = {}) => (window as any).AndroidBluetooth.__emit(t, p);

beforeEach(() => {
  calls = [];
  closed = 0;
  (globalThis as any).window = {
    AndroidBluetoothNative: {
      connectAsync: (address: string, id: string) => calls.push({ address, id }),
      disconnect: () => closed++,
      writeHex: () => '{"ok":true}',
    },
  };
});
afterEach(() => delete (globalThis as any).window);

describe('Android Bluetooth bridge', () => {
  it('waits for its own connect result, then passes data', async () => {
    const t = new AndroidBluetoothTransport(dev);
    const got: number[] = [];
    t.onData((b) => got.push(...b));
    const p = t.connect();
    emit('connected', { id: 'someone-else' });
    expect(t.state()).toBe('connecting');
    emit('connected', { id: calls[0].id });
    await p;
    emit('data', { hex: '4F4B0D3E' });
    expect(String.fromCharCode(...got)).toBe('OK\r>');
    emit('disconnected');
    expect(t.state()).toBe('disconnected');
  });

  it('a failed attempt cleans up, and the next one works', async () => {
    const t = new AndroidBluetoothTransport(dev);
    const p = t.connect();
    emit('connect-failed', { id: calls[0].id, message: 'Bluetooth is turned off' });
    await expect(p).rejects.toThrow('Bluetooth is turned off');
    expect(closed).toBe(1);
    expect((window as any).AndroidBluetooth._subscribers.size).toBe(0);
    const again = t.connect();
    emit('connected', { id: calls[1].id });
    await again;
    expect(t.state()).toBe('connected');
  });

  it('closing one connection leaves another listener alone', async () => {
    const a = new AndroidBluetoothTransport(dev);
    const b = new AndroidBluetoothTransport(dev);
    const pa = a.connect();
    emit('connected', { id: calls[0].id });
    await pa;
    const pb = b.connect();
    emit('connected', { id: calls[1].id });
    await pb;
    await a.disconnect();
    const got: number[] = [];
    b.onData((x) => got.push(...x));
    emit('data', { hex: '3E' });
    expect(got).toEqual([0x3e]);
  });
});
