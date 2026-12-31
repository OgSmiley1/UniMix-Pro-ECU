/**
 * Small, safe formula language for turning reply bytes into a value.
 * A = first data byte, B = second ... Z = 26th, AA = 27th, AB = 28th (the
 * convention other OBD apps use). Supports numbers, + - * /, brackets,
 * SIGNED(A) for a signed byte and {A:3} for a single bit (0 = lowest).
 * No eval: a pasted formula can only do arithmetic.
 */
export type Formula = (bytes: number[]) => number | null;

const byteIndex = (name: string) =>
  name.length === 1 ? name.charCodeAt(0) - 65 : (name.charCodeAt(0) - 64) * 26 + name.charCodeAt(1) - 65;

export function compileFormula(source: string): Formula {
  const src = source.replace(/\s+/g, '').toUpperCase();
  if (!src) throw new Error('Formula is empty');
  let i = 0;
  type Node = (b: number[]) => number;

  const expr = (): Node => {
    let left = term();
    while (src[i] === '+' || src[i] === '-') {
      const op = src[i++];
      const l = left;
      const r = term();
      left = op === '+' ? (b) => l(b) + r(b) : (b) => l(b) - r(b);
    }
    return left;
  };
  const term = (): Node => {
    let left = factor();
    while (src[i] === '*' || src[i] === '/') {
      const op = src[i++];
      const l = left;
      const r = factor();
      left = op === '*' ? (b) => l(b) * r(b) : (b) => l(b) / r(b);
    }
    return left;
  };
  const factor = (): Node => {
    const c = src[i];
    if (c === '-') {
      i++;
      const f = factor();
      return (b) => -f(b);
    }
    if (c === '(') {
      i++;
      const e = expr();
      if (src[i++] !== ')') throw new Error('Missing closing bracket');
      return e;
    }
    const num = /^\d+(\.\d+)?/.exec(src.slice(i));
    if (num) {
      i += num[0].length;
      const n = parseFloat(num[0]);
      return () => n;
    }
    if (src.startsWith('SIGNED(', i)) {
      i += 6;
      const e = factor();
      return (b) => ((e(b) + 128) % 256) - 128;
    }
    const bit = /^\{([A-Z]{1,2}):([0-7])\}/.exec(src.slice(i));
    if (bit) {
      i += bit[0].length;
      const k = byteIndex(bit[1]);
      const n = Number(bit[2]);
      return (b) => (k < b.length ? (b[k] >> n) & 1 : NaN);
    }
    const name = /^[A-Z]+/.exec(src.slice(i))?.[0];
    if (name) {
      if (name.length > 2) throw new Error(`"${name}" is not a byte: put * between bytes to multiply`);
      i += name.length;
      const k = byteIndex(name);
      return (b) => (k < b.length ? b[k] : NaN);
    }
    throw new Error(c ? `Unexpected "${c}" in formula` : 'Formula ends too early');
  };

  const root = expr();
  if (i < src.length) throw new Error(`Unexpected "${src[i]}" in formula`);
  return (bytes) => {
    const v = root(bytes);
    return Number.isFinite(v) ? v : null;
  };
}
