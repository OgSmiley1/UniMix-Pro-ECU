/**
 * Classifies raw terminal commands so the terminal is read-only by default.
 *
 * - read: OBD read services and harmless adapter queries.
 * - adapter: AT commands that change or reset the ADAPTER's own settings
 *   (they can break the running session but never touch the car).
 * - write: anything that clears, writes, actuates, resets or reprograms a
 *   car computer, or a service this app does not recognise.
 */
export type CommandClass = 'read' | 'adapter' | 'write';

/** OBD / UDS / KWP services that only read. */
const READ_SERVICES = new Set([0x01, 0x02, 0x03, 0x05, 0x06, 0x07, 0x09, 0x0a, 0x12, 0x13, 0x17, 0x18, 0x19, 0x1a, 0x21, 0x22, 0x3e]);

/** Adapter queries that change nothing. */
const SAFE_AT = /^AT(I|@1|@2|RV|DP|DPN|CS|MA|BD)$/;

export function classifyCommand(input: string): CommandClass {
  const cmd = input.replace(/\s+/g, '').toUpperCase();
  if (cmd.length === 0) return 'read';
  if (cmd.startsWith('AT') || cmd.startsWith('ST')) return SAFE_AT.test(cmd) ? 'read' : 'adapter';
  if (!/^([0-9A-F]{2})+[0-9A-F]?$/.test(cmd)) return 'write';
  const service = parseInt(cmd.slice(0, 2), 16);
  return READ_SERVICES.has(service) ? 'read' : 'write';
}

export function describeClass(c: CommandClass): string {
  if (c === 'read') return 'Read-only request';
  if (c === 'adapter') return 'Changes or resets the adapter settings (can break the live session)';
  return 'Clears, writes, actuates or resets a car computer';
}
