package com.transhare.wifi

import android.annotation.SuppressLint
import android.app.*
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager

// The radio and this service share a process and the main looper. We never
// restore a previous session after process death or start a microphone here.
@SuppressLint("NewApi")
class ListeningService : Service() {
  companion object {
    private const val CHANNEL = "transhare_listening"
    private const val ID = 41764
    private const val STOP = "com.transhare.wifi.STOP_LISTENING"
    private var service: ListeningService? = null
    private var disconnect: (() -> Unit)? = null
    private var background = false
    private var state = ListeningState()

    fun begin(context: Context, onStop: () -> Unit) {
      if (disconnect == null) {
        state = ListeningState()
        context.startForegroundService(Intent(context, ListeningService::class.java))
      } else state.reset()
      disconnect = onStop
      service?.refresh()
    }

    fun event(event: Map<String, Any>) {
      if (disconnect == null) return
      when (event["type"]) {
        "group", "member", "receiving", "route", "status", "error" -> {
          state.event(event)
          service?.refresh()
        }
      }
    }

    fun tune(channel: Int) {
      state.tune(channel)
      service?.refresh()
    }

    fun background(value: Boolean) {
      background = value
      service?.updateLock()
    }

    fun end() {
      disconnect = null
      service?.finishSession()
    }
  }

  private val main = Handler(Looper.getMainLooper())
  private val manager by lazy { getSystemService(NotificationManager::class.java) }
  private val cpu by lazy {
    getSystemService(PowerManager::class.java)
      .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "TranShare:Voice")
      .apply { setReferenceCounted(false) }
  }

  @SuppressLint("WakelockTimeout")
  private fun updateLock() {
    // Voice packets and mesh heartbeats must run with the display off.
    // Released on foreground, disconnect, task removal or service destruction.
    if (background && disconnect != null) {
      if (!cpu.isHeld) cpu.acquire()
    } else if (cpu.isHeld) cpu.release()
  }

  private fun notification(): Notification {
    val open = checkNotNull(packageManager.getLaunchIntentForPackage(packageName))
      .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    val stop = Intent(this, ListeningService::class.java).setAction(STOP)
    return Notification.Builder(this, CHANNEL)
      .setSmallIcon(android.R.drawable.ic_lock_silent_mode_off)
      .setContentTitle(state.title())
      .setContentText(state.body())
      .setStyle(Notification.BigTextStyle().bigText(state.details()))
      .setContentIntent(PendingIntent.getActivity(this, 0, open, flags))
      .addAction(Notification.Action.Builder(null, "Desconectar", PendingIntent.getService(this, 1, stop, flags)).build())
      .setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false)
      .setVisibility(Notification.VISIBILITY_PRIVATE)
      .setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
      .build()
  }

  private var last = ""
  private val render = Runnable {
    val next = state.title() + state.details()
    if (disconnect != null && next != last) {
      manager.notify(ID, notification())
      last = next
    }
  }
  private fun refresh() {
    if (!main.hasCallbacks(render)) main.postDelayed(render, 120)
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == STOP || disconnect == null) {
      disconnect?.invoke()
      finishSession()
      return START_NOT_STICKY
    }
    service = this
    manager.createNotificationChannel(NotificationChannel(CHANNEL, "Escucha en segundo plano",
      NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) })
    startForeground(ID, notification())
    updateLock()
    return START_NOT_STICKY
  }

  override fun onTaskRemoved(rootIntent: Intent?) { disconnect?.invoke() }

  private fun finishSession() {
    main.removeCallbacks(render)
    if (service === this) service = null
    if (cpu.isHeld) cpu.release()
    stopForeground(STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  override fun onDestroy() {
    if (service === this) service = null
    main.removeCallbacks(render)
    if (cpu.isHeld) cpu.release()
    super.onDestroy()
  }

  override fun onBind(intent: Intent?): IBinder? = null
}
