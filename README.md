# AutiQ Garage — OBD-II Diagnostics, Live Telemetry & Data Logging

A Lexus-focused workshop app for real ELM327 OBD-II adapters (Bluetooth
Classic / BLE / USB). It **reads** the car: live data, trouble codes, freeze
frames, readiness and module scans, and it **logs** drives to CSV.

It does **not** tune, remap or reflash an engine computer. A generic ELM327
cannot reprogram a stock Toyota/Lexus ECU, and this app does not pretend to.

## What it does

- **Adapters**: Android Bluetooth Classic (SPP) through the native shell, with
  **Auto-find** (tries each paired device, likely adapters first, and connects
  to the first that answers like an ELM327); Web Bluetooth (BLE) and Web
  Serial (USB) in Chrome. A **Self-test** proves the chain end to end: adapter
  ID, voltage at the OBD port, engine reply and round-trip time, fast-link
  status.
- **No simulated data in a release build.** The demo adapter only exists in
  `npm run dev` and in tests; it is compiled out of production. If the link
  drops, the app says **Reconnecting** / **Disconnected** and dims every value
  as stale — it never fills the gap with made-up numbers.
- **Fast live data**:
  - On connect the app reads the supported-PID bitmaps (01 00 / 20 / 40 …)
    and polls **only PIDs the engine says it supports**.
  - On CAN it talks to the engine computer only (7E0) and appends the ELM327
    "expect 1 reply" suffix, so the adapter answers immediately instead of
    waiting out its timeout for the gearbox's duplicate reply (this was the
    ~2 s lag on the IS 300). Both steps are tested at connect and dropped if
    the adapter doesn't support them.
  - **Fast tier** every round: RPM, speed, throttle, load, timing, MAF.
    **Slow tier** rotates: coolant, intake air, fuel trims (both banks),
    voltage, fuel level and the rest. No fixed pause between rounds.
- **Disconnect handling**: transport drop or 3 rounds with no answer →
  automatic reconnect with exponential backoff (1, 2, 4, 8, 16, 30 s, up to
  10 tries), plus a **Reconnect now** button.
- **Toyota/Lexus Mode 21 enhanced PIDs** (advisory): each PID is asked once at
  the engine (7E0); any PID that answers NO DATA or a negative reply is
  dropped for the session, so one unsupported PID never stalls live data.
- **Trouble codes**: Mode 03 / 07 / 0A from every computer (functional 7DF),
  decoded correctly for CAN (count byte) and K-line (no count byte).
  Negative replies such as `7F 0A 11` ("service not supported") are never
  shown as codes. **Mode 02 freeze frame** shows the triggering DTC and the
  stored engine conditions. **Mode 04 clear** needs an explicit confirmation.
- **Drive logs**: Start/Stop recording of every polled value with timestamps;
  saved sessions (IndexedDB) with start/end time and min/max/avg per channel;
  **CSV export** to Downloads or the Android share sheet.
- **Health vs normal ranges** for the selected engine (coolant, charging
  voltage, fuel trim per bank and bank-to-bank balance, warm idle).
- **Vehicle profiles**: Lexus IS XE10/XE20 including the **2006–2013 IS 300
  (GSE22, 3GR-FE 3.0 V6, Middle East/China market)**. Many GCC cars do not
  answer the VIN request, so the vehicle is chosen manually and remembered.
- **Terminal**: read-only by default. Clear, write, actuation, reset,
  security-access, programming and adapter-changing AT commands are blocked
  until the user turns on "write commands" and confirms a warning.

## 3GR-FE (IS 300 GSE22) profile

| Item | Value |
| --- | --- |
| Engine | 3GR-FE 2,995 cc V6, port injection, Dual VVT-i, timing chain |
| Output | 228 hp @ 6,200 rpm · 300 Nm @ 4,400 rpm |
| OBD | ISO 15765-4 CAN 11-bit 500 kbit/s; engine 7E0/7E8, gearbox 7E1/7E9 |
| Tach redline used | 6,500 rpm — **not confirmed** from a Lexus document |
| Coolant normal / hot | 80–100 °C / ≥ 108 °C |
| Charging (running) | 13.2–14.8 V |
| Fuel trim (short + long, per bank) | watch ≥ ±10 %, fault ≥ ±25 % |

## Run, test, build

```sh
npm ci
npm test           # vitest: protocol, DTC, 3GR-FE profile, Mode 21, Mode 02, reconnect, CSV, guards
npx tsc --noEmit
npm run build      # dist/
cd autiq-android && gradle wrapper --gradle-version 8.10.2 && ./gradlew assembleDebug
```

The Android shell (`autiq-android/`) loads `dist/` from app assets and adds
the native Bluetooth SPP bridge plus file save/share for CSV export.

## Safety

Read-only by default. Mode 04 is the only write the UI offers, behind a
confirmation. Never operate the app while driving — start a recording
before you set off and look at it after you stop.

## Other code in this repo

`unimix-expo/` is the earlier UniMix prototype (React Native / Expo app,
backend API and `apps/car-bridge`, an MCP server that lets Claude read the
car through the adapter). It is kept for reference and is **not** the
production app; AutiQ Garage above is. It has its own pnpm workspace and is
not part of this project's build or tests.
