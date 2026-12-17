import * as fs from 'fs';
import * as path from 'path';
import { EngineProfile } from '@unimix/shared-types';

/** The JSON profiles live in packages/ecu-core/profiles, one folder per manufacturer. */
function candidateDirs(): string[] {
  return [
    path.resolve(__dirname, '../../profiles'), // dist/profiles -> package root
    path.resolve(__dirname, '../../../profiles'),
    path.resolve(process.cwd(), 'packages/ecu-core/profiles'),
  ];
}

function walkJson(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkJson(full));
    else if (entry.name.endsWith('.profile.json')) out.push(full);
  }
  return out;
}

export function loadProfiles(dir?: string): EngineProfile[] {
  const root = dir ?? candidateDirs().find((d) => fs.existsSync(d));
  if (!root) throw new Error('Engine profile directory not found');
  return walkJson(root)
    .map((file) => JSON.parse(fs.readFileSync(file, 'utf8')) as EngineProfile)
    .sort((a, b) => a.id.localeCompare(b.id));
}
