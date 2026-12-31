# AutiQ Garage handoff

Android OBD app for a 2008 Lexus IS 300 (GSE22, 3GR-FE V6, CAN 11-bit 500k), used with an ELM327 v1.5 clone adapter.

## Current build

`releases/AutiQ-Garage-PRO-0.5.5.apk`. Checked with tests and a simulated car; not yet run on the real car or phone.

## Where things are

| Path | What it is |
| --- | --- |
| `autiq-pro/web/` | PRO app web code. Only the built, minified form exists; edit it with care |
| `lib/`, `src/`, `components/` | TypeScript source of the standard app (0.4.1). PRO is NOT built from it |
| `autiq-android/` | Android WebView host with the Bluetooth bridge |
| `tests/` | `npx vitest run` |
| `tools/sim-car/run.sh` | Runs the PRO app against a simulated car |
| `handoff/drive-logs/` | CSV logs recorded in the car |
| `handoff/old-apks/` | PRO 0.5.2 and 0.5.3, kept for reference. 0.5.3 does not open (`dm` declared twice). Do not build on them |

## Build PRO

    cd autiq-android && ANDROID_HOME=<sdk path> gradle :app:assembleDebug -Ppro

## Drive logs

One row per poll; an empty cell means that reading was not polled in that row.

- The `2026-12-29` file was uploaded twice with identical content; it is stored once. Its name says 2JZ-GE because the wrong vehicle was selected in the app. The car is the 3GR-FE.
- `VLOAD`, `ODO` and `BATA` in these logs are wrong decodes. Ignore them. PRO 0.5.5 no longer reads them.
- Long-term fuel trim is negative on both banks (about -14% and -12% at 119 km/h on 29 Dec). This is a car fault to have a mechanic check, not an app bug.

## Rules for changes

- An ELM327 cannot reprogram the engine computer. Do not present it as if it can.
- Anything that writes to the car needs a preview and a confirmation.
- No demo values in a real session.
