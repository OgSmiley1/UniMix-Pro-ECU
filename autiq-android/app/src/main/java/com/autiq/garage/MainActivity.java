package com.autiq.garage;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothSocket;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.graphics.Typeface;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

public class MainActivity extends Activity {
    private static final int REQUEST_BT_PERMISSIONS = 810;
    private static final int REQUEST_ENABLE_BT = 811;
    private static final UUID SPP_UUID =
            UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");

    private final Handler main = new Handler(Looper.getMainLooper());
    private final Map<String, BluetoothDevice> devices = new LinkedHashMap<>();
    private BluetoothAdapter bluetoothAdapter;
    private BluetoothSocket socket;
    private InputStream input;
    private OutputStream output;
    private ScheduledExecutorService worker;
    private boolean receiverRegistered = false;
    private boolean ecuOnline = false;

    private LinearLayout deviceList;
    private TextView bluetoothStatus;
    private TextView ecuStatus;
    private TextView adapterName;
    private TextView rpmValue;
    private TextView speedValue;
    private TextView coolantValue;
    private TextView loadValue;
    private TextView logText;
    private Button scanButton;
    private Button disconnectButton;
    private Button readDtcButton;
    private Button clearDtcButton;

    private final BroadcastReceiver bluetoothReceiver = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            String action = intent.getAction();
            if (BluetoothDevice.ACTION_FOUND.equals(action)) {
                BluetoothDevice device = getDeviceExtra(intent);
                if (device != null) addDevice(device);
            } else if (BluetoothAdapter.ACTION_DISCOVERY_FINISHED.equals(action)) {
                appendLog("Bluetooth scan finished.");
            } else if (BluetoothDevice.ACTION_BOND_STATE_CHANGED.equals(action)) {
                BluetoothDevice device = getDeviceExtra(intent);
                if (device != null) {
                    int state = intent.getIntExtra(BluetoothDevice.EXTRA_BOND_STATE, BluetoothDevice.ERROR);
                    if (state == BluetoothDevice.BOND_BONDED) {
                        appendLog("Paired: " + safeName(device));
                        connectDevice(device);
                    } else if (state == BluetoothDevice.BOND_NONE) {
                        appendLog("Pairing not completed.");
                    }
                }
            }
        }
    };

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        bluetoothAdapter = BluetoothAdapter.getDefaultAdapter();
        buildScreen();
        registerBluetoothReceiver();
        updateBluetoothState("Not connected", false);
        updateEcuState("ECU not checked", false);
        if (bluetoothAdapter == null) {
            updateBluetoothState("Bluetooth unavailable on this device", false);
            appendLog("This phone does not expose a Bluetooth adapter.");
        } else if (hasBluetoothPermissions()) {
            loadBondedDevices();
        } else {
            requestBluetoothPermissions();
        }
    }

    private void buildScreen() {
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(dp(18), dp(18), dp(18), dp(28));
        root.setBackgroundColor(0xFF090D12);
        scroll.addView(root);
        setContentView(scroll);

        TextView brand = text("AUTIQ  /  GARAGE", 13, 0xFF36C9F4, true);
        brand.setLetterSpacing(0.16f);
        root.addView(brand, matchWrap());

        TextView title = text("Vehicle diagnostics", 27, 0xFFF2F6FA, true);
        LinearLayout.LayoutParams titleLp = matchWrap();
        titleLp.topMargin = dp(8);
        root.addView(title, titleLp);

        TextView subtitle = text("Bluetooth OBD-II  •  ELM327", 13, 0xFF8795A5, false);
        LinearLayout.LayoutParams subLp = matchWrap();
        subLp.topMargin = dp(4);
        root.addView(subtitle, subLp);

        LinearLayout connectionCard = card(root, "CONNECTION");
        bluetoothStatus = text("Bluetooth: Not connected", 15, 0xFFFFC45C, true);
        connectionCard.addView(bluetoothStatus, matchWrap());
        adapterName = text("Adapter: none selected", 12, 0xFF9AA8B6, false);
        LinearLayout.LayoutParams nameLp = matchWrap();
        nameLp.topMargin = dp(6);
        connectionCard.addView(adapterName, nameLp);
        ecuStatus = text("ECU: not checked", 15, 0xFF9AA8B6, true);
        LinearLayout.LayoutParams ecuLp = matchWrap();
        ecuLp.topMargin = dp(12);
        connectionCard.addView(ecuStatus, ecuLp);

        LinearLayout controls = new LinearLayout(this);
        controls.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams controlsLp = matchWrap();
        controlsLp.topMargin = dp(12);
        connectionCard.addView(controls, controlsLp);

        scanButton = button("SCAN / PAIR", true);
        controls.addView(scanButton, new LinearLayout.LayoutParams(0, dp(48), 1));
        disconnectButton = button("DISCONNECT", false);
        LinearLayout.LayoutParams disconnectLp = new LinearLayout.LayoutParams(0, dp(48), 1);
        disconnectLp.leftMargin = dp(8);
        controls.addView(disconnectButton, disconnectLp);
        scanButton.setOnClickListener(v -> startScan());
        disconnectButton.setOnClickListener(v -> disconnect());

        LinearLayout gauges = new LinearLayout(this);
        gauges.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams gaugeLp = matchWrap();
        gaugeLp.topMargin = dp(14);
        root.addView(gauges, gaugeLp);
        rpmValue = gauge(gauges, "ENGINE RPM", "—", "rpm");
        speedValue = gauge(gauges, "VEHICLE SPEED", "—", "km/h");

        LinearLayout gauges2 = new LinearLayout(this);
        gauges2.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams gauge2Lp = matchWrap();
        gauge2Lp.topMargin = dp(9);
        root.addView(gauges2, gauge2Lp);
        coolantValue = gauge(gauges2, "COOLANT TEMP", "—", "°C");
        loadValue = gauge(gauges2, "ENGINE LOAD", "—", "%");

        LinearLayout devicesCard = card(root, "AVAILABLE ADAPTERS");
        deviceList = devicesCard;
        TextView hint = text("Pair your adapter in Android Bluetooth settings if it is not listed.", 12, 0xFF8795A5, false);
        LinearLayout.LayoutParams hintLp = matchWrap();
        hintLp.bottomMargin = dp(10);
        devicesCard.addView(hint, hintLp);

        LinearLayout diagnostics = card(root, "DIAGNOSTICS");
        TextView dtcHint = text("Read or clear generic OBD-II powertrain trouble codes. Clearing codes also resets readiness monitors.", 12, 0xFF8795A5, false);
        diagnostics.addView(dtcHint, matchWrap());
        readDtcButton = button("READ TROUBLE CODES", true);
        LinearLayout.LayoutParams readLp = matchWrap();
        readLp.topMargin = dp(10);
        diagnostics.addView(readDtcButton, readLp);
        clearDtcButton = button("CLEAR CODES  •  CONFIRMATION REQUIRED", false);
        LinearLayout.LayoutParams clearLp = matchWrap();
        clearLp.topMargin = dp(8);
        diagnostics.addView(clearDtcButton, clearLp);
        readDtcButton.setOnClickListener(v -> readDtc());
        clearDtcButton.setOnClickListener(v -> confirmClearDtc());

        LinearLayout logCard = card(root, "ACTIVITY");
        logText = text("Ready. Connect a paired ELM327 Bluetooth Classic adapter.", 12, 0xFFB8C4D0, false);
        logText.setLineSpacing(dp(3), 1f);
        logCard.addView(logText, matchWrap());

        TextView footer = text("REAL VEHICLE DATA ONLY  •  NO SIMULATED READINGS", 10, 0xFF6D7B89, true);
        footer.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams footerLp = matchWrap();
        footerLp.topMargin = dp(20);
        root.addView(footer, footerLp);
    }

    private LinearLayout card(LinearLayout parent, String heading) {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(14), dp(14), dp(14), dp(14));
        box.setBackgroundColor(0xFF151D27);
        LinearLayout.LayoutParams lp = matchWrap();
        lp.topMargin = dp(14);
        parent.addView(box, lp);
        TextView label = text(heading, 10, 0xFF36C9F4, true);
        label.setLetterSpacing(0.13f);
        LinearLayout.LayoutParams labelLp = matchWrap();
        labelLp.bottomMargin = dp(10);
        box.addView(label, labelLp);
        return box;
    }

    private TextView gauge(LinearLayout row, String title, String initial, String unit) {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(13), dp(14), dp(10), dp(13));
        box.setBackgroundColor(0xFF151D27);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, dp(112), 1);
        if (row.getChildCount() > 0) lp.leftMargin = dp(9);
        row.addView(box, lp);
        TextView cap = text(title, 9, 0xFF8795A5, true);
        box.addView(cap, matchWrap());
        TextView value = text(initial, 29, 0xFFF2F6FA, true);
        LinearLayout.LayoutParams valueLp = matchWrap();
        valueLp.topMargin = dp(9);
        box.addView(value, valueLp);
        TextView units = text(unit, 10, 0xFF36C9F4, true);
        box.addView(units, matchWrap());
        return value;
    }

    private Button button(String label, boolean primary) {
        Button b = new Button(this);
        b.setText(label);
        b.setTextSize(11);
        b.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        b.setAllCaps(false);
        b.setTextColor(primary ? 0xFF071018 : 0xFFE6EDF5);
        b.setBackgroundTintList(android.content.res.ColorStateList.valueOf(primary ? 0xFF36C9F4 : 0xFF293746));
        return b;
    }

    private TextView text(String value, int size, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setText(value);
        t.setTextSize(size);
        t.setTextColor(color);
        if (bold) t.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        return t;
    }

    private LinearLayout.LayoutParams matchWrap() {
        return new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
    }

    private int dp(float value) {
        return (int) (value * getResources().getDisplayMetrics().density + 0.5f);
    }

    @SuppressLint("MissingPermission")
    private void registerBluetoothReceiver() {
        IntentFilter filter = new IntentFilter();
        filter.addAction(BluetoothDevice.ACTION_FOUND);
        filter.addAction(BluetoothAdapter.ACTION_DISCOVERY_FINISHED);
        filter.addAction(BluetoothDevice.ACTION_BOND_STATE_CHANGED);
        try {
            if (Build.VERSION.SDK_INT >= 33) {
                registerReceiver(bluetoothReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
            } else {
                registerReceiver(bluetoothReceiver, filter);
            }
            receiverRegistered = true;
        } catch (Exception e) {
            appendLog("Bluetooth event receiver: " + e.getMessage());
        }
    }

    private boolean hasBluetoothPermissions() {
        if (Build.VERSION.SDK_INT >= 31) {
            return checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN) == PackageManager.PERMISSION_GRANTED
                    && checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED;
        }
        if (Build.VERSION.SDK_INT >= 23) {
            return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        }
        return true;
    }

    private void requestBluetoothPermissions() {
        if (Build.VERSION.SDK_INT >= 31) {
            requestPermissions(new String[]{
                    Manifest.permission.BLUETOOTH_SCAN,
                    Manifest.permission.BLUETOOTH_CONNECT
            }, REQUEST_BT_PERMISSIONS);
        } else if (Build.VERSION.SDK_INT >= 23) {
            requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION}, REQUEST_BT_PERMISSIONS);
        }
    }

    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        if (requestCode == REQUEST_BT_PERMISSIONS) {
            if (hasBluetoothPermissions()) {
                appendLog("Bluetooth permissions granted.");
                loadBondedDevices();
            } else {
                appendLog("Bluetooth permissions are required to find and connect to adapters.");
                updateBluetoothState("Permission required", false);
            }
        }
    }

    private void startScan() {
        if (bluetoothAdapter == null) {
            appendLog("Bluetooth is not available.");
            return;
        }
        if (!hasBluetoothPermissions()) {
            requestBluetoothPermissions();
            return;
        }
        try {
            if (!bluetoothAdapter.isEnabled()) {
                startActivityForResult(new Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE), REQUEST_ENABLE_BT);
                return;
            }
            devices.clear();
            if (deviceList != null) deviceList.removeViews(1, Math.max(0, deviceList.getChildCount() - 1));
            loadBondedDevices();
            if (bluetoothAdapter.isDiscovering()) bluetoothAdapter.cancelDiscovery();
            boolean started = bluetoothAdapter.startDiscovery();
            appendLog(started ? "Scanning for Bluetooth Classic devices…" : "Could not start Bluetooth scan. Check Bluetooth state and permissions.");
        } catch (SecurityException e) {
            appendLog("Bluetooth permission error: " + e.getMessage());
        } catch (Exception e) {
            appendLog("Scan failed: " + e.getMessage());
        }
    }

    @SuppressLint("MissingPermission")
    private void loadBondedDevices() {
        if (bluetoothAdapter == null || !hasBluetoothPermissions()) return;
        try {
            Set<BluetoothDevice> paired = bluetoothAdapter.getBondedDevices();
            for (BluetoothDevice device : paired) addDevice(device);
        } catch (SecurityException e) {
            appendLog("Cannot read paired adapters: " + e.getMessage());
        }
    }

    @SuppressLint("MissingPermission")
    private BluetoothDevice getDeviceExtra(Intent intent) {
        try {
            if (Build.VERSION.SDK_INT >= 33) return intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE, BluetoothDevice.class);
            return intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE);
        } catch (Exception e) {
            return null;
        }
    }

    @SuppressLint("MissingPermission")
    private void addDevice(BluetoothDevice device) {
        if (device == null) return;
        String address;
        String name;
        try {
            address = device.getAddress();
            name = safeName(device);
        } catch (SecurityException e) {
            return;
        }
        if (address == null || devices.containsKey(address)) return;
        devices.put(address, device);
        main.post(() -> addDeviceRow(device, name, address));
    }

    private void addDeviceRow(BluetoothDevice device, String name, String address) {
        if (deviceList == null) return;
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(0, dp(7), 0, dp(7));
        TextView label = text(name + "\n" + address, 12, 0xFFE6EDF5, true);
        row.addView(label, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
        Button connect = button("CONNECT", true);
        connect.setOnClickListener(v -> selectDevice(device));
        row.addView(connect, new LinearLayout.LayoutParams(dp(105), dp(42)));
        deviceList.addView(row, matchWrap());
        View line = new View(this);
        line.setBackgroundColor(0xFF273341);
        LinearLayout.LayoutParams lineLp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(1));
        deviceList.addView(line, lineLp);
    }

    @SuppressLint("MissingPermission")
    private void selectDevice(BluetoothDevice device) {
        if (!hasBluetoothPermissions()) {
            requestBluetoothPermissions();
            return;
        }
        try {
            if (device.getBondState() == BluetoothDevice.BOND_BONDED) {
                connectDevice(device);
            } else {
                appendLog("Pairing request sent. Complete the pairing prompt if Android shows one.");
                device.createBond();
            }
        } catch (SecurityException e) {
            appendLog("Cannot pair: " + e.getMessage());
        }
    }

    @SuppressLint("MissingPermission")
    private String safeName(BluetoothDevice device) {
        try {
            String n = device.getName();
            return (n == null || n.trim().isEmpty()) ? "Unknown OBD adapter" : n;
        } catch (Exception e) {
            return "Bluetooth device";
        }
    }

    @SuppressLint("MissingPermission")
    private void connectDevice(BluetoothDevice device) {
        if (!hasBluetoothPermissions()) {
            requestBluetoothPermissions();
            return;
        }
        try {
            if (bluetoothAdapter != null && bluetoothAdapter.isDiscovering()) bluetoothAdapter.cancelDiscovery();
        } catch (Exception ignored) {}

        disconnectInternal(false);
        updateBluetoothState("Connecting…", false);
        updateEcuState("Waiting for adapter", false);
        adapterName.setText("Adapter: " + safeName(device) + " • " + device.getAddress());
        appendLog("Opening Bluetooth serial connection to " + safeName(device) + "…");

        worker = Executors.newSingleThreadScheduledExecutor();
        worker.execute(() -> {
            BluetoothSocket candidate = null;
            try {
                try {
                    candidate = device.createRfcommSocketToServiceRecord(SPP_UUID);
                    candidate.connect();
                } catch (IOException secureError) {
                    if (candidate != null) try { candidate.close(); } catch (IOException ignored) {}
                    candidate = device.createInsecureRfcommSocketToServiceRecord(SPP_UUID);
                    candidate.connect();
                }

                socket = candidate;
                input = socket.getInputStream();
                output = socket.getOutputStream();
                main.post(() -> {
                    updateBluetoothState("Adapter connected", true);
                    appendLog("Bluetooth serial link established.");
                });

                initializeElm327();
            } catch (Exception e) {
                if (candidate != null) try { candidate.close(); } catch (IOException ignored) {}
                socket = null;
                input = null;
                output = null;
                main.post(() -> {
                    updateBluetoothState("Connection failed", false);
                    updateEcuState("ECU not connected", false);
                    appendLog("Bluetooth connection failed: " + safeError(e));
                });
            }
        });
    }

    private void initializeElm327() {
        try {
            sendCommand("ATZ", 3500);
            sendCommand("ATE0", 1200);
            sendCommand("ATL0", 1200);
            sendCommand("ATS0", 1200);
            sendCommand("ATH0", 1200);
            sendCommand("ATSP0", 2500);
            String probe = sendCommand("0100", 3500);
            String compact = compactHex(probe);
            boolean online = compact.contains("4100");
            ecuOnline = online;
            main.post(() -> {
                if (online) {
                    updateEcuState("ECU responding", true);
                    appendLog("ECU communication verified using Mode 01 PID 00.");
                    scheduleLiveData();
                } else {
                    updateEcuState("Adapter linked • ECU not responding", false);
                    appendLog("Adapter answered, but no valid 41 00 ECU response was received.");
                    appendLog("Check ignition state, OBD-II compatibility and adapter protocol.");
                }
            });
        } catch (Exception e) {
            ecuOnline = false;
            main.post(() -> {
                updateEcuState("ECU initialization failed", false);
                appendLog("ELM327 initialization error: " + safeError(e));
            });
        }
    }

    private void scheduleLiveData() {
        if (worker == null || worker.isShutdown()) return;
        worker.scheduleWithFixedDelay(this::pollLiveData, 0, 1200, TimeUnit.MILLISECONDS);
    }

    private void pollLiveData() {
        if (socket == null || !socket.isConnected() || !ecuOnline) return;
        try {
            String rpm = sendCommand("010C", 1800);
            String speed = sendCommand("010D", 1800);
            String coolant = sendCommand("0105", 1800);
            String load = sendCommand("0104", 1800);
            String[] values = {
                    parseRpm(rpm), parseSpeed(speed), parseCoolant(coolant), parseLoad(load)
            };
            main.post(() -> {
                if (!"—".equals(values[0])) rpmValue.setText(values[0]);
                if (!"—".equals(values[1])) speedValue.setText(values[1]);
                if (!"—".equals(values[2])) coolantValue.setText(values[2]);
                if (!"—".equals(values[3])) loadValue.setText(values[3]);
            });
        } catch (Exception e) {
            main.post(() -> appendLog("Live data read failed: " + safeError(e)));
        }
    }

    private synchronized String sendCommand(String command, int timeoutMs) throws IOException {
        if (socket == null || input == null || output == null || !socket.isConnected()) {
            throw new IOException("Adapter is disconnected");
        }
        output.write((command + "\r").getBytes("US-ASCII"));
        output.flush();
        StringBuilder response = new StringBuilder();
        long end = System.currentTimeMillis() + timeoutMs;
        while (System.currentTimeMillis() < end) {
            try {
                int b = input.read();
                if (b < 0) throw new IOException("Bluetooth stream closed");
                char c = (char) b;
                if (c == '>') break;
                if (c != '\r' && c != '\n') response.append(c);
            } catch (java.net.SocketTimeoutException timeout) {
                if (response.length() > 0) break;
            }
        }
        return response.toString().trim();
    }

    private String compactHex(String response) {
        if (response == null) return "";
        return response.toUpperCase(Locale.US).replaceAll("[^0-9A-F]", "");
    }

    private String pidBytes(String response, String header, int count) {
        String hex = compactHex(response);
        int idx = hex.indexOf(header);
        if (idx < 0 || hex.length() < idx + header.length() + count * 2) return null;
        return hex.substring(idx + header.length(), idx + header.length() + count * 2);
    }

    private String parseRpm(String response) {
        String bytes = pidBytes(response, "410C", 2);
        if (bytes == null) return "—";
        int a = Integer.parseInt(bytes.substring(0, 2), 16);
        int b = Integer.parseInt(bytes.substring(2, 4), 16);
        return String.valueOf(((a * 256) + b) / 4);
    }

    private String parseSpeed(String response) {
        String bytes = pidBytes(response, "410D", 1);
        return bytes == null ? "—" : String.valueOf(Integer.parseInt(bytes, 16));
    }

    private String parseCoolant(String response) {
        String bytes = pidBytes(response, "4105", 1);
        return bytes == null ? "—" : String.valueOf(Integer.parseInt(bytes, 16) - 40);
    }

    private String parseLoad(String response) {
        String bytes = pidBytes(response, "4104", 1);
        if (bytes == null) return "—";
        int a = Integer.parseInt(bytes, 16);
        return String.format(Locale.US, "%.0f", a * 100.0 / 255.0);
    }

    private void readDtc() {
        if (socket == null || !socket.isConnected() || worker == null || worker.isShutdown()) {
            appendLog("Connect to an ECU before reading trouble codes.");
            return;
        }
        worker.execute(() -> {
            try {
                String response = sendCommand("03", 2500);
                ArrayList<String> codes = parseDtcs(response);
                main.post(() -> {
                    if (codes.isEmpty()) {
                        appendLog("No generic powertrain DTCs returned, or the ECU did not provide a Mode 03 response.");
                    } else {
                        StringBuilder message = new StringBuilder();
                        for (String code : codes) message.append(code).append("\n");
                        new AlertDialog.Builder(this)
                                .setTitle("Stored trouble codes")
                                .setMessage(message.toString().trim())
                                .setPositiveButton("Close", null)
                                .show();
                        appendLog("Read " + codes.size() + " stored DTC(s).");
                    }
                });
            } catch (Exception e) {
                main.post(() -> appendLog("DTC read failed: " + safeError(e)));
            }
        });
    }

    private ArrayList<String> parseDtcs(String response) {
        ArrayList<String> result = new ArrayList<>();
        String hex = compactHex(response);
        int start = hex.indexOf("43");
        if (start < 0) return result;
        String data = hex.substring(start + 2);
        for (int i = 0; i + 4 <= data.length(); i += 4) {
            String pair = data.substring(i, i + 4);
            if ("0000".equals(pair)) continue;
            int a = Integer.parseInt(pair.substring(0, 2), 16);
            int b = Integer.parseInt(pair.substring(2, 4), 16);
            String[] prefix = {"P", "C", "B", "U"};
            String code = prefix[(a >> 6) & 3]
                    + ((a >> 4) & 3)
                    + Integer.toHexString(a & 15).toUpperCase(Locale.US)
                    + Integer.toHexString((b >> 4) & 15).toUpperCase(Locale.US)
                    + Integer.toHexString(b & 15).toUpperCase(Locale.US);
            result.add(code);
        }
        return result;
    }

    private void confirmClearDtc() {
        if (socket == null || !socket.isConnected() || worker == null || worker.isShutdown()) {
            appendLog("Connect to an ECU before clearing codes.");
            return;
        }
        new AlertDialog.Builder(this)
                .setTitle("Clear diagnostic trouble codes?")
                .setMessage("This sends generic OBD-II Mode 04. It may erase stored emissions-related fault data and reset readiness monitors. Repair the underlying fault first.")
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Clear codes", (dialog, which) -> worker.execute(() -> {
                    try {
                        String response = sendCommand("04", 2500);
                        main.post(() -> appendLog("Clear request response: " + response));
                    } catch (Exception e) {
                        main.post(() -> appendLog("Clear request failed: " + safeError(e)));
                    }
                })).show();
    }

    private void disconnect() {
        disconnectInternal(true);
    }

    private void disconnectInternal(boolean announce) {
        ecuOnline = false;
        if (worker != null) {
            worker.shutdownNow();
            worker = null;
        }
        BluetoothSocket old = socket;
        socket = null;
        input = null;
        output = null;
        if (old != null) {
            try { old.close(); } catch (IOException ignored) {}
        }
        main.post(() -> {
            updateBluetoothState("Not connected", false);
            updateEcuState("ECU not checked", false);
            rpmValue.setText("—");
            speedValue.setText("—");
            coolantValue.setText("—");
            loadValue.setText("—");
            if (announce) appendLog("Disconnected.");
        });
    }

    private void updateBluetoothState(String state, boolean connected) {
        bluetoothStatus.setText("Bluetooth: " + state);
        bluetoothStatus.setTextColor(connected ? 0xFF53D69A : 0xFFFFC45C);
    }

    private void updateEcuState(String state, boolean connected) {
        ecuStatus.setText("ECU: " + state);
        ecuStatus.setTextColor(connected ? 0xFF53D69A : 0xFF9AA8B6);
    }

    private void appendLog(String line) {
        if (logText == null) return;
        main.post(() -> {
            String prior = logText.getText().toString();
            String[] lines = (prior + "\n• " + line).split("\n");
            StringBuilder out = new StringBuilder();
            int start = Math.max(0, lines.length - 7);
            for (int i = start; i < lines.length; i++) {
                if (out.length() > 0) out.append("\n");
                out.append(lines[i]);
            }
            logText.setText(out.toString());
        });
    }

    private String safeError(Exception e) {
        String m = e.getMessage();
        return (m == null || m.trim().isEmpty()) ? e.getClass().getSimpleName() : m;
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQUEST_ENABLE_BT) {
            if (resultCode == RESULT_OK) startScan();
            else appendLog("Bluetooth was not enabled.");
        }
    }

    @Override protected void onDestroy() {
        disconnectInternal(false);
        if (receiverRegistered) {
            try { unregisterReceiver(bluetoothReceiver); } catch (Exception ignored) {}
        }
        super.onDestroy();
    }
}
