# AutiQ Garage — Android APK

Native Android host for the AutiQ Garage web UI, with an added
Bluetooth Classic SPP bridge so the $5–$15 ELM327 clones (which only
speak SPP, never BLE) can connect to the Lexus from inside the app.

## What's in the APK

- `com.autiq.garage` — package name
- `MainActivity.kt` — a locked-down `WebView` that loads the Vite
  production bundle from `assets/web/index.html` via
  `WebViewAssetLoader` so relative URLs, service workers and the
  web-side storage all work as they do in a browser.
- `BluetoothSppBridge.kt` — exposes an RFCOMM socket (`SPP_UUID
  00001101-0000-1000-8000-00805F9B34FB`) to the web layer as
  `window.AndroidBluetoothNative`. The web app wraps it as
  `AndroidBluetoothTransport` and plugs straight into the existing
  ELM327 session. Includes the reflection-based `createRfcommSocket(1)`
  fallback for the stubborn clones.
- Runtime permissions handled for pre- and post-Android 12 permission
  models (`BLUETOOTH_CONNECT` / `BLUETOOTH_SCAN` with the
  `neverForLocation` flag on 31+).
- Oscilloscope Atelier themed splash: ink `#0A1417`, signal teal
  `#65D6C2`, original waveform "A" adaptive icon.

## Building

The APK is produced automatically by the `android` job in
`.github/workflows/web-ci.yml` on every push and uploaded as the
`autiq-garage-debug-apk` artifact.

To build it on a workstation:

```bash
# From the repo root
npm ci
npm run build

cd autiq-android
gradle wrapper --gradle-version 8.10.2 --distribution-type bin
./gradlew :app:assembleDebug
```

Output: `autiq-android/app/build/outputs/apk/debug/app-debug.apk`.

The Gradle `syncWeb` task copies `/dist/` into
`app/src/main/assets/web/` before resource merge, so the APK always
ships the latest web build. No secrets, no signing keys, no Play
Store setup — this is a debug APK.

Requirements:

- JDK 17
- Android SDK: `platform-tools`, `platforms;android-34`,
  `build-tools;34.0.0`
- Gradle 8.10.x (the `gradle wrapper` command above vendors the
  wrapper; the wrapper jar is deliberately not committed to the repo).

## Installing

1. On Android, enable *Install unknown apps* for your file manager or
   browser.
2. Transfer `app-debug.apk` to the phone (USB, cloud drive, or
   `adb install`).
3. Open the file and install.
4. In Android settings, pair the ELM327 first (PIN `1234` or `0000`),
   then open **AutiQ Garage** and tap **Pair SPP**.

For BLE-only adapters (Vgate iCar 2 BLE etc.) and USB OTG adapters
(FTDI / CH340 clones) the existing Web Bluetooth / Web Serial connect
buttons work from inside the APK too, where the WebView supports
them. The SPP path is the fallback the cheap clones actually need.
