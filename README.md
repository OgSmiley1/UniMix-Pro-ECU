# AutiQ Garage

A Lexus-focused garage app for ordinary ELM327 OBD-II adapters (Bluetooth
Classic, BLE or USB). It reads live data and trouble codes from every module
that answers, clears codes and checks that they really went away, and can send
any command through the adapter after showing what it is about to send.

It does **not** remap or reflash an engine computer. That needs a flashing
interface and security keys that a generic ELM327 does not have.

## What it does

- **Connection**: goes back to the last adapter and protocol by itself. With the
  ignition off it keeps the adapter and waits for the car. Slow modules get the
  full reply time, and older clones without extended addressing can still ask
  the body modules.
- **Protocol**: automatic search first, then every protocol by hand (CAN,
  KWP2000, ISO 9141-2, J1850). A fixed protocol can be chosen in More.
- **Codes**: engine and gearbox through the standard services 03, 07 and 0A.
  Other modules through 13, 18 and 19 at their Toyota addresses. A full search
  can try every diagnostic address. Raw replies are always one tap away.
- **Clearing**: service 04 for the engine and gearbox, 14 for other modules.
  Each module is read again afterwards and reported as cleared, still there,
  refused (with the reason it gave) or no answer. Airbags are left out of
  "clear all" unless ticked. Clearing is blocked while the car moves.
- **Live**: speed, rpm, airflow, outside, intake and cabin temperature,
  coolant, battery, fuel trims, timing, and anything the user pins.
- **Trip and timer**: distance, fuel use estimated from airflow, 0 to 100 km/h
  with its margin, and a two-minute graph for each reading.
- **Code history**: marks codes as new, seen before, or back after a clear.
  Kept on the phone.
- **Data**: every reading the car lists, plus 60 Toyota readings. Any reading
  can be renamed or given another formula, and new ones can be added with a
  request, a module address and a formula such as `(A*256+B)/100`.
- **Console**: any hex or AT command, to any module. Commands that can change
  the car show a confirmation first and are blocked while driving.
- **Drive logs** with CSV export, and a shareable adapter log.
- No simulated data in a release build. When the link drops, values dim.

## What has and has not been checked

Checked by automated tests against a simulated adapter, including replies
captured from a 2008 IS 300 (3GR-FE, ELM327 v1.5): engine data, airflow and
engine codes. **Not yet confirmed on that car**: the module addresses, the
code and clear requests for modules other than the engine, and all Toyota
readings (cabin and outside temperature included). The app marks those as
unconfirmed.

## 3GR-FE (IS 300 GSE22) profile

| Item | Value |
| --- | --- |
| Engine | 3GR-FE 2,995 cc V6, port injection, Dual VVT-i, timing chain |
| Output | 228 hp @ 6,200 rpm · 300 Nm @ 4,400 rpm |
| OBD | ISO 15765-4 CAN 11-bit 500 kbit/s; engine 7E0/7E8 |
| Tach redline used | 6,500 rpm — **not confirmed** from a Lexus document |
| Coolant normal / hot | 80–100 °C / ≥ 108 °C |
| Charging (running) | 13.2–14.8 V |
| Fuel trim (short + long, per bank) | watch ≥ ±10 %, fault ≥ ±25 % |

## Run, test, build

```sh
npm ci
npm test
npm run build      # type check, then dist/
cd autiq-android && gradle :app:assembleDebug
```

The Android shell loads `dist/` from the app's assets and adds Bluetooth
Classic plus saving and sharing files.

## Credits

- Toyota readings in `lib/obd/data/obdb-lexus-is.ts` are adapted from
  [OBDb/Lexus-IS](https://github.com/OBDb/Lexus-IS), CC BY-SA 4.0. That file
  stays under the same licence. OBDb asks people shipping a product with this
  data to contact them first.
- Typeface: [Archivo](https://github.com/Omnibus-Type/Archivo), SIL Open Font License 1.1.
- Module addresses come from [commaai/opendbc](https://github.com/commaai/opendbc), MIT.

## Other code in this repo

`unimix-expo/` is the earlier UniMix prototype (React Native / Expo app,
backend API and `apps/car-bridge`, an MCP server that lets Claude read the
car through the adapter). It is kept for reference and is **not** the
production app; AutiQ Garage above is. It has its own pnpm workspace and is
not part of this project's build or tests.
