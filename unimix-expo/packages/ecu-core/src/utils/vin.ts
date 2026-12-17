/** Coarse WMI (first 2-3 VIN characters) -> manufacturer lookup. Not exhaustive. */
const WMI_PREFIXES: Array<[string, string]> = [
  ['JT', 'Toyota'],
  ['4T', 'Toyota'],
  ['5T', 'Toyota'],
  ['2T', 'Toyota'],
  ['JN', 'Nissan'],
  ['1N', 'Nissan'],
  ['3N', 'Nissan'],
  ['5N', 'Nissan'],
  ['JH', 'Honda'],
  ['JF', 'Subaru'],
  ['JM', 'Mazda'],
  ['JS', 'Suzuki'],
  ['1C', 'Chrysler / Dodge'],
  ['2C', 'Chrysler / Dodge'],
  ['3C', 'Chrysler / Dodge'],
  ['2B', 'Dodge'],
  ['1B', 'Dodge'],
  ['1G', 'General Motors'],
  ['1F', 'Ford'],
  ['WBA', 'BMW'],
  ['WDB', 'Mercedes-Benz'],
  ['WVW', 'Volkswagen'],
];

export function isValidVin(vin: string): boolean {
  return /^[A-HJ-NPR-Z0-9]{17}$/i.test(vin);
}

export function wmiOf(vin: string): string {
  return vin.slice(0, 3).toUpperCase();
}

export function manufacturerFromVin(vin: string): string | undefined {
  const v = vin.toUpperCase();
  const hit = WMI_PREFIXES.find(([prefix]) => v.startsWith(prefix));
  return hit ? hit[1] : undefined;
}
