package expo.modules.unimixnative

import android.content.Intent
import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.net.Inet4Address
import java.net.NetworkInterface

class UnimixNativeModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("UnimixNative")

    /** Every IPv4 address this phone has right now (WiFi, hotspot, USB tethering...). */
    Function("getIpAddresses") {
      val out = mutableListOf<Map<String, String>>()
      val interfaces = NetworkInterface.getNetworkInterfaces() ?: return@Function out
      for (nif in interfaces.toList()) {
        if (!nif.isUp || nif.isLoopback) continue
        for (addr in nif.inetAddresses.toList()) {
          if (addr is Inet4Address && !addr.isLoopbackAddress) {
            out.add(mapOf("interface" to nif.name, "address" to (addr.hostAddress ?: continue)))
          }
        }
      }
      out
    }

    AsyncFunction("startKeepAlive") { title: String, text: String ->
      val ctx = appContext.reactContext ?: return@AsyncFunction false
      val intent = Intent(ctx, KeepAliveService::class.java)
        .putExtra(KeepAliveService.EXTRA_TITLE, title)
        .putExtra(KeepAliveService.EXTRA_TEXT, text)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ctx.startForegroundService(intent) else ctx.startService(intent)
      true
    }

    AsyncFunction("stopKeepAlive") {
      val ctx = appContext.reactContext ?: return@AsyncFunction false
      ctx.stopService(Intent(ctx, KeepAliveService::class.java))
      true
    }
  }
}
