package com.autiq.garage

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothSocket
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import androidx.core.content.FileProvider
import java.io.File
import android.webkit.JavascriptInterface
import android.webkit.WebView
import java.io.InputStream
import java.io.OutputStream
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread
import org.json.JSONArray
import org.json.JSONObject

/**
 * JavaScript bridge to Android's Bluetooth Classic SPP stack. Exposed to
 * the web as `window.AndroidBluetoothNative`; the web app wraps it in a
 * friendlier `window.AndroidBluetooth` API (see web/android-bluetooth.ts).
 *
 * Why this exists: cheap ELM327 clones (the $5-15 units most Lexus owners
 * actually buy) only speak Bluetooth Classic SPP. Web Bluetooth only
 * supports BLE. A WebView that doesn't bridge SPP can't reach those
 * adapters at all, so this native layer closes the gap while the rest of
 * the app stays browser-grade.
 */
class BluetoothSppBridge(
    private val activity: MainActivity,
    private val webView: WebView,
) {
    private val SPP_UUID: UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB")

    private val adapter: BluetoothAdapter? = BluetoothAdapter.getDefaultAdapter()
    private var socket: BluetoothSocket? = null
    private var input: InputStream? = null
    private var output: OutputStream? = null
    private val reading = AtomicBoolean(false)
    private var reader: Thread? = null

    @JavascriptInterface
    fun isAvailable(): Boolean = adapter != null

    @JavascriptInterface
    fun isEnabled(): Boolean = adapter?.isEnabled == true

    @JavascriptInterface
    fun requestPermissions() {
        activity.runOnUiThread { activity.requestBluetoothPermissions() }
    }

    /**
     * Return paired devices as a JSON array of { name, address, major,
     * bondState }. The web layer filters for ELM327-shaped names.
     */
    @SuppressLint("MissingPermission")
    @JavascriptInterface
    fun listPairedDevicesJson(): String {
        val a = adapter ?: return "[]"
        val arr = JSONArray()
        try {
            for (d in a.bondedDevices) {
                val row = JSONObject()
                row.put("name", d.name ?: "")
                row.put("address", d.address)
                row.put("bondState", d.bondState)
                row.put("deviceClass", d.bluetoothClass?.deviceClass ?: 0)
                arr.put(row)
            }
        } catch (se: SecurityException) {
            emit("error", "{\"message\":\"Bluetooth permission denied\"}")
        }
        return arr.toString()
    }

    /**
     * Open an SPP socket to the given MAC address. Falls back to the
     * reflection-based insecure channel 1 when secure RFCOMM fails, which
     * is a well-known workaround for bargain adapters.
     */
    @SuppressLint("MissingPermission")
    @JavascriptInterface
    fun connect(address: String): String {
        val a = adapter ?: return error("Bluetooth adapter not available")
        return try {
            val device: BluetoothDevice = a.getRemoteDevice(address)
            a.cancelDiscovery()

            val s = try {
                device.createRfcommSocketToServiceRecord(SPP_UUID).also { it.connect() }
            } catch (first: Throwable) {
                try {
                    val fallback = device.javaClass
                        .getMethod("createRfcommSocket", Int::class.javaPrimitiveType)
                        .invoke(device, 1) as BluetoothSocket
                    fallback.connect()
                    fallback
                } catch (second: Throwable) {
                    return error(
                        "SPP connect failed: ${first.message ?: first.javaClass.simpleName}" +
                            " / fallback: ${second.message ?: second.javaClass.simpleName}",
                    )
                }
            }
            socket = s
            input = s.inputStream
            output = s.outputStream
            reading.set(true)
            reader = thread(start = true, name = "AutiQ-SPP-reader") { readLoop() }
            emit("connected", JSONObject().put("address", address).toString())
            ok(JSONObject().put("address", address))
        } catch (se: SecurityException) {
            error("Bluetooth permission denied")
        } catch (t: Throwable) {
            error(t.message ?: t.javaClass.simpleName)
        }
    }

    @JavascriptInterface
    fun disconnect() {
        reading.set(false)
        try { input?.close() } catch (_: Throwable) {}
        try { output?.close() } catch (_: Throwable) {}
        try { socket?.close() } catch (_: Throwable) {}
        input = null; output = null; socket = null
        reader?.interrupt()
        reader = null
        emit("disconnected", "{}")
    }

    /**
     * Write ASCII bytes represented as a JavaScript hex string, e.g.
     * "41 54 5A 0D" for "ATZ\r". We also accept raw ASCII (no spaces, not
     * hex-only) as a convenience, which is what the ELM327 session sends.
     */
    @JavascriptInterface
    fun writeHex(hex: String): String {
        val o = output ?: return error("Not connected")
        return try {
            val bytes = decode(hex)
            o.write(bytes)
            o.flush()
            ok(JSONObject().put("wrote", bytes.size))
        } catch (t: Throwable) {
            error(t.message ?: "write failed")
        }
    }

    fun shutdown() {
        disconnect()
    }

    private fun readLoop() {
        val buf = ByteArray(256)
        try {
            val stream = input ?: return
            while (reading.get()) {
                val n = stream.read(buf)
                if (n <= 0) continue
                val hex = buildString(n * 2) {
                    for (i in 0 until n) {
                        val b = buf[i].toInt() and 0xff
                        append(HEX[b ushr 4])
                        append(HEX[b and 0x0f])
                    }
                }
                emit("data", JSONObject().put("hex", hex).toString())
            }
        } catch (t: Throwable) {
            if (reading.get()) emit("error", JSONObject().put("message", t.message ?: "read failed").toString())
        } finally {
            emit("disconnected", "{}")
        }
    }

    /**
     * Save a text file (drive-log CSV) where the user can find it.
     * Android 10+: the public Downloads folder through MediaStore, no
     * permission needed. Older: the app's own Downloads folder.
     */
    @JavascriptInterface
    fun saveFile(name: String, mime: String, text: String): String {
        val safe = sanitize(name)
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, safe)
                    put(MediaStore.Downloads.MIME_TYPE, mime)
                    put(MediaStore.Downloads.IS_PENDING, 1)
                }
                val resolver = activity.contentResolver
                val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                    ?: return error("Could not create the file in Downloads")
                resolver.openOutputStream(uri)?.use { it.write(text.toByteArray(Charsets.UTF_8)) }
                    ?: return error("Could not write the file")
                values.clear()
                values.put(MediaStore.Downloads.IS_PENDING, 0)
                resolver.update(uri, values, null, null)
                ok(JSONObject().put("where", "Downloads/$safe"))
            } else {
                val dir = activity.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
                    ?: return error("Storage not available")
                dir.mkdirs()
                val f = File(dir, safe)
                f.writeText(text, Charsets.UTF_8)
                ok(JSONObject().put("where", f.absolutePath))
            }
        } catch (t: Throwable) {
            error(t.message ?: "save failed")
        }
    }

    /** Open the Android share sheet (WhatsApp, Drive, email...) for a text file. */
    @JavascriptInterface
    fun shareFile(name: String, mime: String, text: String): String {
        return try {
            val dir = File(activity.cacheDir, "exports").apply { mkdirs() }
            val f = File(dir, sanitize(name))
            f.writeText(text, Charsets.UTF_8)
            val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.files", f)
            val send = Intent(Intent.ACTION_SEND).apply {
                type = mime
                putExtra(Intent.EXTRA_STREAM, uri)
                putExtra(Intent.EXTRA_SUBJECT, f.name)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            activity.runOnUiThread {
                activity.startActivity(Intent.createChooser(send, "Share drive log"))
            }
            ok(JSONObject().put("where", "share sheet"))
        } catch (t: Throwable) {
            error(t.message ?: "share failed")
        }
    }

    private fun sanitize(name: String): String =
        name.replace(Regex("[^A-Za-z0-9._-]"), "_").take(120).ifEmpty { "export.csv" }

    private fun emit(type: String, payloadJson: String) {
        webView.post {
            webView.evaluateJavascript(
                "window.AndroidBluetooth && window.AndroidBluetooth.__emit(" +
                    JSONObject.quote(type) + ", " + payloadJson + ")",
                null,
            )
        }
    }

    private fun ok(payload: JSONObject): String =
        JSONObject().put("ok", true).put("value", payload).toString()

    private fun error(message: String): String =
        JSONObject().put("ok", false).put("error", message).toString()

    private fun decode(input: String): ByteArray {
        val cleaned = input.replace(Regex("[^0-9A-Fa-f]"), "")
        if (cleaned.length % 2 != 0) {
            // Treat as plain ASCII if not even-length hex — typed commands.
            return input.toByteArray(Charsets.US_ASCII)
        }
        val out = ByteArray(cleaned.length / 2)
        for (i in out.indices) {
            out[i] = ((Character.digit(cleaned[i * 2], 16) shl 4) +
                Character.digit(cleaned[i * 2 + 1], 16)).toByte()
        }
        return out
    }

    companion object {
        private val HEX = "0123456789ABCDEF".toCharArray()
    }
}
