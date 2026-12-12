package com.transhare.wifi

import android.content.pm.PackageManager
import android.net.wifi.aware.WifiAwareManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class WifiModule : Module() {
  private var active: AwareSession? = null
  private val main = Handler(Looper.getMainLooper())

  private fun availability(): String {
    val context = appContext.reactContext ?: return "La aplicación aún no está lista."
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return "Esta prueba requiere Android 13 o posterior."
    if (!context.packageManager.hasSystemFeature(PackageManager.FEATURE_WIFI_AWARE)) {
      return "Este móvil no admite Wi-Fi Aware."
    }
    val manager = context.getSystemService(WifiAwareManager::class.java)
    if (manager?.isAvailable != true) return "Activa el Wi-Fi y desactiva el hotspot para usar Wi-Fi Aware."
    return ""
  }

  private fun stop() {
    active?.close()
    active = null
  }

  override fun definition() = ModuleDefinition {
    Name("Wifi")
    Events("onWifi")
    AsyncFunction("availability") { availability() }.runOnQueue(Queues.MAIN)

    AsyncFunction("start") { id: Int, role: String, pairOnly: Boolean ->
      stop()
      val error = availability()
      check(error.isEmpty()) { error }
      check(!pairOnly) { "En Android, selecciona el iPhone al buscar sesiones." }
      val context = checkNotNull(appContext.reactContext).applicationContext
      val session = AwareSession(context, role == "host") { event ->
        sendEvent("onWifi", event + ("session" to id))
      }
      active = session
      session.start()
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("select") { id: String -> active?.select(id) }.runOnQueue(Queues.MAIN)
    AsyncFunction("submitPin") { pin: String -> active?.submitPin(pin) }.runOnQueue(Queues.MAIN)
    AsyncFunction("send") { data: String -> active?.send(data) }.runOnQueue(Queues.MAIN)
    AsyncFunction("disconnect") { stop() }.runOnQueue(Queues.MAIN)
    OnActivityEntersBackground { main.post { stop() } }
    OnDestroy { main.post { stop() } }
  }
}
