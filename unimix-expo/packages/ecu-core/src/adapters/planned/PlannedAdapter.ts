import {
  ECUCapabilities,
  ECUFamily,
  ECUMetadata,
  TelemetrySample,
  TransportKind,
  TuneData,
} from '@unimix/shared-types';
import { BaseECUAdapter } from '../base/ECUAdapter.interface';
import { NotImplementedError } from '../../utils/errors';

/**
 * Placeholder for aftermarket ECU families whose wire protocols are proprietary or need
 * vendor documentation / licensing. They register in the factory so the app, API and UI
 * can already list them; every I/O method fails with an explicit, actionable error.
 */
export abstract class PlannedAdapter extends BaseECUAdapter {
  abstract readonly family: ECUFamily;
  protected abstract readonly displayName: string;
  protected abstract readonly transports: TransportKind[];
  protected abstract readonly requirement: string;

  getCapabilities(): ECUCapabilities {
    return {
      canReadLiveData: false,
      canReadDtc: false,
      canClearDtc: false,
      canScan: false,
      canReadTune: false,
      canWriteTune: false,
      supportedTransports: this.transports,
      notes: [`${this.displayName}: not implemented yet.`, this.requirement],
    };
  }

  async detect(): Promise<boolean> {
    return false;
  }

  async connect(): Promise<void> {
    throw this.notImplemented();
  }

  async readMetadata(): Promise<ECUMetadata> {
    throw this.notImplemented();
  }

  async readTelemetry(): Promise<TelemetrySample> {
    throw this.notImplemented();
  }

  async readTuneData(): Promise<TuneData> {
    throw this.notImplemented();
  }

  protected notImplemented(): NotImplementedError {
    return new NotImplementedError(`${this.displayName} adapter is not implemented. ${this.requirement}`);
  }
}
