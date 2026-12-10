# AutiQ Garage

A precise Lexus-focused workshop companion that talks to real ELM327 OBD-II
adapters over Bluetooth LE and USB from the browser — no simulated data in a
hardware session, no pretend writes.

Design: **Oscilloscope Atelier.** Signal teal `#65D6C2` on deep ink
`#14232A`, IBM Plex Sans + monospaced numerals, one primary connection rail,
single-handed thumb reach.

## What it does

- **Transports**: Web Bluetooth (Nordic UART / FFF0 / FFE0 ELM327 variants) and
  Web Serial (FTDI / CH340 USB adapters). A labelled demo transport is used
  only for development.
- **Protocol**: ELM327 command queue with `>` prompt framing, ATH1 header
  capture, ISO-TP single / first / consecutive frame reassembly, 11-bit and
  29-bit CAN addressing, auto-protocol fallback (ISO 15765, ISO 14230, ISO
  9141, SAE J1850).
- **Live dashboard**: RPM, speed, coolant, intake, MAF, throttle, load,
  STFT, LTFT, timing advance, fuel level, control-module voltage. Every
  reading carries a freshness dot and its decoded unit, and traces a 60-sample
  mini-signal so drift is visible at a glance. No value is shown without a
  real decoded frame underneath it.
- **Trouble codes**: Mode 03 stored, Mode 07 pending, Mode 0A permanent;
  Mode 04 clear with a two-step confirmation that explains exactly what the
  clear erases. SAE generic + documented Toyota DTCs translated to plain
  text; unknown codes show their raw ID.
- **Multi-ECU scan**: sweeps the standard 11-bit (7E0–7E7) and 29-bit
  (18DAxxF1) addresses with Mode 01 PID 00 and pulls DTCs from every
  responding module — ECM, TCM, ABS, SRS, BCM, HVAC, immobilizer, cluster.
- **Vehicle identity**: Mode 09 VIN + CAL-ID / CVN reads, then a VIN-hint
  match against the 2002–2010 Lexus IS catalogue (IS 200 / IS 300 / Altezza
  RS200 SXE10 / IS 250 GSE20 / IS 350 GSE21 / IS F USE20, all markets inc.
  GCC and JDM). Ambiguity is always resolved by the user, never guessed.
- **Analysis**: a deterministic, local rule set that cross-references the
  current live sample with any active DTCs and produces severity-coded
  findings with evidence and next diagnostic steps. Nothing leaves the
  device and no AI route is called by default.
- **Terminal**: full ELM327 command log with a send box for ad-hoc AT and
  OBD commands, so a technician can issue manufacturer PIDs (Mode 21 / 22)
  directly when a vehicle profile isn't on the shortlist.

## What it does NOT do

- No ECU reflashing. A generic ELM327 adapter and ISO-TP CAN are not a safe
  reflash interface, and no Lexus write command set is published here.
- No fabricated live data. If no adapter is connected, the screen says so.
- No cloud upload. The optional analysis endpoint in `server/` is a stub
  reserved for a future authenticated route; the shipped client calls
  nothing external.

## Protocol targets

| Lexus IS variant                | Years     | Markets                   | Engine     | OBD-II                     |
| ------------------------------- | --------- | ------------------------- | ---------- | -------------------------- |
| IS 200 (XE10)                   | 1999–2005 | EU / GCC / JDM            | 1G-FE 2.0  | ISO 9141-2 (K-line)        |
| IS 300 (XE10)                   | 2001–2005 | US / EU / GCC / JDM       | 2JZ-GE 3.0 | ISO 9141 / CAN (`04`+)    |
| Altezza RS200 (SXE10)           | 1998–2005 | JDM / GCC import          | 3S-GE 2.0  | ISO 9141-2 (K-line)        |
| IS 250 (GSE20)                  | 2005–2013 | US / EU / GCC / JDM       | 4GR-FSE    | ISO 15765-4 CAN 11-bit 500 |
| IS 350 (GSE21)                  | 2005–2013 | US / GCC / JDM            | 2GR-FSE    | ISO 15765-4 CAN 11-bit 500 |
| IS F (USE20)                    | 2008–2014 | US / GCC / JDM            | 2UR-GSE    | ISO 15765-4 CAN 11-bit 500 |

## Running it

```sh
npm install
npm run dev        # Vite on :5000
npm run build      # typed build into dist/
npm test           # 23 vitest specs for protocol / DTC / Lexus matching
```

For the Android build, point Bubblewrap at `dist/` and package the PWA as a
TWA (Trusted Web Activity). Web Bluetooth and Web Serial both work inside a
TWA on Chrome ≥ 90.

## Repository layout

```
lib/
  transport/   Web Bluetooth, Web Serial and a clearly-labelled demo
  obd/         ELM327 session, J1979 PID decoders, DTC parser, multi-ECU scan, Toyota Mode 21 PIDs
  vehicles/    Lexus IS 2002–2010 variant catalogue with VIN-hint matching
  storage/     local vehicle profiles and inspection history
components/garage/
  Brand, ConnectBar, Dashboard, TachArc, InstrumentCard, DtcPanel,
  EcuScanPanel, VehiclePanel, AnalysisPanel, TerminalPanel
tests/         deterministic unit coverage
```

## Safety

Every destructive operation (today only Mode 04 clear) asks for an explicit
confirmation and tells the user what it erases. The app warns about ignition
state and battery voltage at the top rail at all times. Workshop use only;
never operate the app and drive the vehicle at the same time.
