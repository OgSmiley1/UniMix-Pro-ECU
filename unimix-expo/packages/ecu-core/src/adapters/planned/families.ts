import { TransportKind } from '@unimix/shared-types';
import { PlannedAdapter } from './PlannedAdapter';

export class UnichipAdapter extends PlannedAdapter {
  readonly family = 'unichip' as const;
  protected readonly displayName = 'Unichip';
  protected readonly transports: TransportKind[] = ['usb-serial'];
  protected readonly requirement =
    'Needs the Unichip interface cable and protocol documentation from the manufacturer (Unichip/Dastek).';
}

export class HaltechAdapter extends PlannedAdapter {
  readonly family = 'haltech' as const;
  protected readonly displayName = 'Haltech';
  protected readonly transports: TransportKind[] = ['can', 'usb-serial'];
  protected readonly requirement =
    'Live data is available over CAN using Haltech\'s published CAN broadcast protocol; tune access needs their NSP/ECU-Manager protocol documentation and a supported CAN/USB interface.';
}

export class MotecAdapter extends PlannedAdapter {
  readonly family = 'motec' as const;
  protected readonly displayName = 'MoTeC';
  protected readonly transports: TransportKind[] = ['can', 'usb-serial'];
  protected readonly requirement =
    'Needs the MoTeC CAN configuration and a supported interface (e.g. their UTC/USB-CAN adapter) plus the protocol documentation MoTeC provides to partners.';
}

export class ApexiAdapter extends PlannedAdapter {
  readonly family = 'apexi' as const;
  protected readonly displayName = "A'PEXi";
  protected readonly transports: TransportKind[] = ['usb-serial'];
  protected readonly requirement =
    "Needs the A'PEXi Power FC serial/K-Line protocol details and a compatible USB-serial interface.";
}
