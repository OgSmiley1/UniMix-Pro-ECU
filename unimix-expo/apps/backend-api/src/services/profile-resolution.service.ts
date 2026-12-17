import { EngineProfile } from '@unimix/shared-types';
import { findProfileById, matchProfilesByVin } from '@unimix/ecu-core';
import { loadProfiles } from '@unimix/ecu-core/dist/node';
import { HttpError } from '../utils/http-error';

export class ProfileResolutionService {
  private readonly profiles: EngineProfile[];

  constructor(profiles?: EngineProfile[]) {
    this.profiles = profiles ?? loadProfiles();
  }

  list(): EngineProfile[] {
    return this.profiles;
  }

  get(id: string): EngineProfile {
    const profile = findProfileById(this.profiles, id);
    if (!profile) throw new HttpError(404, `Unknown engine profile "${id}"`);
    return profile;
  }

  /** WMI matching returns manufacturer-level candidates; the user confirms the engine. */
  matchVin(vin: string): EngineProfile[] {
    if (!/^[A-HJ-NPR-Z0-9]{17}$/i.test(vin)) throw new HttpError(400, 'VIN must be 17 characters (no I, O or Q)');
    return matchProfilesByVin(this.profiles, vin);
  }
}
