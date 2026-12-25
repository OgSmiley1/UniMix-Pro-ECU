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
import java.io.IOException
import android.webkit.JavascriptInterface
import android.webkit.WebView
import java.io.InputStream
import java.io.OutputStream
import java.util.UUID
import java.util.concurrent.atomic.AtomicInteger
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
    @Volatile private var socket: BluetoothSocket? = null
    @Volatile private var output: OutputStream? = null

    /** Raised by every connect and disconnect, so a slow attempt can tell it was replaced. */
    private val generation = AtomicInteger(0)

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
     * Open an SPP socket without blocking the page. The result arrives as a
     * "connected" or "connect-failed" event carrying the same id.
     */
    @JavascriptInterface
    fun connectAsync(address: String, id: String) {
        val mine = generation.incrementAndGet()
        closeSocket()
        thread(start = true, name = "AutiQ-SPP-connect") {
            val failure = try {
                val s = openSocket(address, mine)
                val current = synchronized(this) {
                    if (generation.get() == mine) {
                        socket = s
                        output = s.outputStream
                        true
                    } else false
                }
                if (current) {
                    emit("connected", JSONObject().put("address", address).put("id", id).toString())
                    readLoop(s, s.inputStream)
                    return@thread
                }
                closeQuietly(s)
                "Cancelled"
            } catch (se: SecurityException) {
                "Bluetooth permission denied"
            } catch (t: Throwable) {
                t.message ?: t.javaClass.simpleName
            }
            emit("connect-failed", JSONObject().put("id", id).put("message", failure).toString())
        }
    }

    /**
     * Try the standard SPP service first, then the same without encryption,
     * then RFCOMM channel 1 directly: bargain adapters often accept only one.
     */
    @SuppressLint("MissingPermission")
    private fun openSocket(address: String, mine: Int): BluetoothSocket {
        val a = adapter ?: throw IOException("This phone has no Bluetooth")
        if (!a.isEnabled) throw IOException("Bluetooth is turned off")
        val device: BluetoothDevice = a.getRemoteDevice(address)
        try {
            a.cancelDiscovery()
        } catch (_: SecurityException) {
            // Only needed when a scan is running; the connection can go ahead.
        }
        val ways = listOf<() -> BluetoothSocket>(
            { device.createRfcommSocketToServiceRecord(SPP_UUID) },
            { device.createInsecureRfcommSocketToServiceRecord(SPP_UUID) },
            {
                device.javaClass
                    .getMethod("createRfcommSocket", Int::class.javaPrimitiveType)
                    .invoke(device, 1) as BluetoothSocket
            },
        )
        var first: String? = null
        for ((i, open) in ways.withIndex()) {
            if (generation.get() != mine) break
            // Give the radio a moment to let go of the failed attempt.
            if (i > 0) Thread.sleep(400)
            var s: BluetoothSocket? = null
            try {
                s = open()
                s.connect()
                return s
            } catch (se: SecurityException) {
                s?.let { closeQuietly(it) }
                throw se
            } catch (e: Exception) {
                s?.let { closeQuietly(it) }
                if (first == null) first = e.message
            }
        }
        throw IOException("The adapter did not accept the connection (${first ?: "cancelled"})")
    }

    @JavascriptInterface
    fun disconnect() {
        generation.incrementAndGet()
        closeSocket()
    }

    @Synchronized
    private fun closeSocket() {
        socket?.let { closeQuietly(it) }
        socket = null
        output = null
    }

    private fun closeQuietly(s: BluetoothSocket) {
        try { s.close() } catch (_: Throwable) {}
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

    /** Forward bytes until this socket ends. A replaced socket ends silently. */
    private fun readLoop(mine: BluetoothSocket, stream: InputStream) {
        val buf = ByteArray(1024)
        try {
            while (socket === mine) {
                val n = stream.read(buf)
                if (n < 0) break
                val hex = buildString(n * 2) {
                    for (i in 0 until n) {
                        val b = buf[i].toInt() and 0xff
                        append(HEX[b ushr 4])
                        append(HEX[b and 0x0f])
                    }
                }
                if (socket === mine) emit("data", JSONObject().put("hex", hex).toString())
            }
        } catch (_: IOException) {
            // Out of range, unplugged or closed: reported below when still current.
        }
        if (socket === mine) {
            closeSocket()
            emit("disconnected", "{}")
        }
    }

    /**
     * Save a text file (CSV or report) where the user can find it.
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
                activity.startActivity(Intent.createChooser(send, "Share file"))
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
