package com.autiq.garage

import android.Manifest
import android.annotation.SuppressLint
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewAssetLoader.AssetsPathHandler

/**
 * Hosts the AutiQ Garage web UI inside a WebView and exposes the native
 * Bluetooth Classic SPP bridge so cheap ELM327 clones (which only speak
 * SPP, never BLE) can talk to the web layer. BLE and USB adapters remain
 * reachable through the browser's Web Bluetooth / Web Serial APIs where
 * the WebView supports them; the SPP bridge covers the common gap.
 */
class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var bridge: BluetoothSppBridge

    private val runtimePermissionRequest =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
            val missing = granted.filterValues { !it }.keys
            if (missing.isNotEmpty()) {
                webView.evaluateJavascript(
                    "window.AndroidBluetooth && window.AndroidBluetooth.__onPermissionDenied(${jsStringArray(missing)})",
                    null,
                )
            } else {
                webView.evaluateJavascript(
                    "window.AndroidBluetooth && window.AndroidBluetooth.__onPermissionGranted()",
                    null,
                )
            }
        }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.setFlags(
            WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON,
            WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON,
        )
        // Workshop feel: ink surface before web content paints.
        window.decorView.setBackgroundColor(0xFF0A1417.toInt())
        window.decorView.systemUiVisibility = (
            View.SYSTEM_UI_FLAG_LAYOUT_STABLE or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
        )

        webView = WebView(this)
        setContentView(webView)

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", AssetsPathHandler(this))
            .build()

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest,
            ): WebResourceResponse? = assetLoader.shouldInterceptRequest(request.url)

            override fun onReceivedError(
                view: WebView,
                request: WebResourceRequest,
                error: WebResourceError,
            ) {
                android.util.Log.e("AutiQ", "WebView error ${error.errorCode}: ${error.description}")
            }
        }
        webView.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(message: ConsoleMessage): Boolean {
                android.util.Log.d(
                    "AutiQ/web",
                    "${message.messageLevel()}: ${message.message()} (${message.sourceId()}:${message.lineNumber()})",
                )
                return true
            }
        }

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            setSupportMultipleWindows(false)
            mediaPlaybackRequiresUserGesture = false
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                offscreenPreRaster = false
            }
        }

        bridge = BluetoothSppBridge(this, webView)
        // Exposed as window.AndroidBluetooth to the web layer.
        webView.addJavascriptInterface(bridge, "AndroidBluetoothNative")

        // Serve index.html via the asset loader so relative URLs and
        // service workers work. The Vite build lives under assets/web/.
        webView.loadUrl("https://appassets.androidplatform.net/assets/web/index.html")
    }

    override fun onDestroy() {
        bridge.shutdown()
        webView.stopLoading()
        webView.destroy()
        super.onDestroy()
    }

    /** Called by the bridge when it needs runtime BT permissions. */
    fun requestBluetoothPermissions() {
        val needed = requiredBluetoothPermissions()
        val missing = needed.filter {
            ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
        }.toTypedArray()
        if (missing.isEmpty()) {
            webView.evaluateJavascript(
                "window.AndroidBluetooth && window.AndroidBluetooth.__onPermissionGranted()",
                null,
            )
        } else {
            runtimePermissionRequest.launch(missing)
        }
    }

    private fun requiredBluetoothPermissions(): List<String> =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            listOf(Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_SCAN)
        } else {
            listOf(
                Manifest.permission.BLUETOOTH,
                Manifest.permission.BLUETOOTH_ADMIN,
                Manifest.permission.ACCESS_FINE_LOCATION,
            )
        }

    private fun jsStringArray(values: Iterable<String>): String =
        values.joinToString(prefix = "[", postfix = "]") { v ->
            "\"" + v.replace("\\", "\\\\").replace("\"", "\\\"") + "\""
        }
}
