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
  private var gain = 100
  private var active: RadioSession? = null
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

  private var foreground = true
  private var tuned = 0
  private var currentId = -1

  private fun stop(keepService: Boolean = false) {
    currentId = -1
    val previous = active
    active = null
    previous?.close()
    if (!keepService) {
      tuned = 0
      ListeningService.end()
    }
  }

  private fun startListening(context: android.content.Context, id: Int, session: RadioSession) {
    currentId = id
    active = session
    try {
      ListeningService.begin(context) {
        stop()
        sendEvent("onWifi", mapOf("type" to "shutdown", "session" to id))
      }
      ListeningService.background(!foreground)
      session.volume(gain)
      session.start()
    } catch (e: Exception) {
      stop()
      throw e
    }
  }

  private fun forward(id: Int, event: Map<String, Any>) {
    if (Looper.myLooper() != main.looper) {
      main.post { forward(id, event) }
      return
    }
    if (id != currentId) return
    if (event["type"] == "group" || event["type"] == "route") {
      active?.tune(tuned)
      ListeningService.tune(tuned)
    }
    ListeningService.event(event)
    sendEvent("onWifi", event + ("session" to id))
  }

  override fun definition() = ModuleDefinition {
    Name("Wifi")
    Events("onWifi")

    AsyncFunction("savedAlias") {
      checkNotNull(appContext.reactContext).getSharedPreferences("transhare.profile", 0)
        .getString("alias", "") ?: ""
    }

    AsyncFunction("saveAlias") { alias: String ->
      checkNotNull(appContext.reactContext).getSharedPreferences("transhare.profile", 0)
        .edit().putString("alias", alias).apply()
    }
    AsyncFunction("availability") { availability() }.runOnQueue(Queues.MAIN)

    AsyncFunction("volume") { value: Int ->
      gain = value.coerceIn(0, 200)
      active?.volume(gain)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("bridge") { command: String ->
      (active as? DirectSession)?.bridge(command)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("startDirect") { id: Int, role: String, mode: String, alias: String ->
      stop(keepService = role == "auto")
      val context = checkNotNull(appContext.reactContext).applicationContext
      check(Build.VERSION.SDK_INT >= 33 && context.packageManager.hasSystemFeature(PackageManager.FEATURE_WIFI_DIRECT)) {
        "Se requiere Android 13 con Wi-Fi Direct."
      }
      val session = DirectSession(context, role, mode, alias) { event ->
        forward(id, event)
      }
      startListening(context, id, session)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("start") { id: Int, role: String, pairOnly: Boolean ->
      stop()
      val error = availability()
      check(error.isEmpty()) { error }
      check(!pairOnly) { "En Android, selecciona el iPhone al buscar sesiones." }
      val context = checkNotNull(appContext.reactContext).applicationContext
      val session = AwareSession(context, role == "host") { event ->
        forward(id, event)
      }
      startListening(context, id, session)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("select") { id: String -> active?.select(id) }.runOnQueue(Queues.MAIN)
    AsyncFunction("approve") { identifier: String -> active?.approve(identifier) }.runOnQueue(Queues.MAIN)
    AsyncFunction("submitPin") { pin: String -> active?.submitPin(pin) }.runOnQueue(Queues.MAIN)
    AsyncFunction("tuneVoice") { channel: Int ->
      tuned = channel
      active?.tune(channel)
      ListeningService.tune(channel)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("talk") { pressed: Boolean ->
      check(!pressed || foreground) { "Abre TranShare para hablar." }
      active?.talk(pressed)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("send") { data: String -> active?.send(data) }.runOnQueue(Queues.MAIN)
    AsyncFunction("disconnect") { stop() }.runOnQueue(Queues.MAIN)
    OnActivityEntersBackground {
      main.post {
        foreground = false
        active?.talk(false)
        ListeningService.background(true)
      }
    }
    OnActivityEntersForeground {
      main.post {
        foreground = true
        ListeningService.background(false)
      }
    }
    OnDestroy { main.post { stop() } }
  }
}
