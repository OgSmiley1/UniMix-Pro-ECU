/** Plain-language meaning of a refusal (7F <service> <code>), ISO 14229 / 14230. */
const REASONS: Record<number, string> = {
  0x10: 'general refusal',
  0x11: 'this module does not support that request',
  0x12: 'this module does not support that option',
  0x13: 'the request has the wrong length',
  0x21: 'busy, try again',
  0x22: 'conditions are not right. Turn the ignition ON with the engine OFF and the car standing still, then try again',
  0x24: 'the request came in the wrong order',
  0x31: 'the value asked for is out of range',
  0x33: 'locked: it needs a security key',
  0x35: 'the security key was wrong',
  0x36: 'too many wrong keys',
  0x37: 'wait before trying another key',
  0x70: 'upload or download not accepted',
  0x72: 'writing failed',
  0x78: 'still working on it',
  0x7e: 'not available in this diagnostic session',
  0x7f: 'not available in this diagnostic session',
};

export function explainNegative(code: number | undefined): string {
  if (code === undefined) return 'refused without a reason';
  return REASONS[code] ?? `refused (reason code ${code.toString(16).toUpperCase().padStart(2, '0')})`;
}
