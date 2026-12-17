import { SerialPortHandle, SerialPortProvider } from '@unimix/ecu-core';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Node implementation of SerialPortProvider on top of the optional `serialport` package.
 * It is loaded lazily so the API still starts (simulator only) when it is not installed
 * or its native binding is unavailable.
 */
export function loadSerialModule(): any | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('serialport');
  } catch {
    return null;
  }
}

export function createNodeSerialProvider(): SerialPortProvider | null {
  const mod = loadSerialModule();
  if (!mod) return null;
  return {
    async list() {
      const ports = (await mod.SerialPort.list()) as Array<{ path: string; manufacturer?: string }>;
      return ports.map((p) => ({ path: p.path, label: p.manufacturer ? `${p.path} (${p.manufacturer})` : p.path }));
    },
    open(path: string, baudRate: number): Promise<SerialPortHandle> {
      return new Promise((resolve, reject) => {
        const port = new mod.SerialPort({ path, baudRate, autoOpen: false });
        port.open((err: Error | null) => {
          if (err) return reject(err);
          resolve({
            write: (data: string) =>
              new Promise<void>((res, rej) => port.write(data, (e: Error | null | undefined) => (e ? rej(e) : res()))),
            close: () => new Promise<void>((res) => port.close(() => res())),
            onData(listener: (chunk: string) => void) {
              const handler = (buf: Buffer): void => listener(buf.toString('latin1'));
              port.on('data', handler);
              return () => port.off('data', handler);
            },
          });
        });
      });
    },
  };
}
