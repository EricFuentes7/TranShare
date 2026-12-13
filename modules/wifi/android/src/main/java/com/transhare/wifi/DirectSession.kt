package com.transhare.wifi

import android.annotation.SuppressLint
import android.content.*
import android.location.LocationManager
import android.net.wifi.WpsInfo
import android.net.wifi.p2p.*
import android.net.wifi.p2p.nsd.WifiP2pDnsSdServiceInfo
import android.net.wifi.p2p.nsd.WifiP2pDnsSdServiceRequest
import android.os.BatteryManager
import android.os.Handler
import android.os.Looper
import java.net.*
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import kotlin.concurrent.thread

@SuppressLint("MissingPermission", "NewApi")
internal class DirectSession(
  private val context: Context,
  role: String,
  private val mode: String,
  private val alias: String,
  private val emit: (Map<String, Any>) -> Unit
) : RadioSession {
  private val automatic = role == "auto"
  private var host = role == "host"
  private val main = Handler(Looper.getMainLooper())
  private val manager = checkNotNull(context.getSystemService(WifiP2pManager::class.java))
  private val clients = ConcurrentHashMap.newKeySet<Socket>()
  private var channel: WifiP2pManager.Channel? = null
  private var registered = false
  private var requested = false
  private var formed = false
  private var connecting = false
  private var frequency = 0
  private val peers = mutableMapOf<String, WifiP2pDevice>()
  @Volatile private var closed = false
  @Volatile private var server: ServerSocket? = null
  @Volatile private var socket: Socket? = null
  private val mesh: Mesh = Mesh(alias, mode, events())
  private val bridge = BleBridge(context, alias, mesh) { if (!closed) emit(it) }
  private val voice = VoiceStream(true, { data -> mesh.send(Mesh.VOICE, data) }, ::voiceEvent)
  private val tick = object : Runnable {
    override fun run() {
      if (closed) return
      mesh.tick()
      main.postDelayed(this, 2500)
    }
  }

  private fun status(text: String) = emit(mapOf("type" to "status", "message" to text))

  private fun fail(text: String) {
    main.post { if (!closed) close(text, true) }
  }

  private fun action(label: String, success: () -> Unit) = object : WifiP2pManager.ActionListener {
    override fun onSuccess() { if (!closed) success() }
    override fun onFailure(reason: Int) {
      if (!closed) fail("$label (${if (reason == WifiP2pManager.BUSY) "Wi-Fi ocupado" else "error $reason"}).")
    }
  }

  // An election is local to this discovery round. Existing hosts always win.
  private val rank by lazy {
    val battery = context.getSystemService(BatteryManager::class.java)
    val charge = battery?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY) ?: 0
    val score = charge.coerceIn(0, 100) + if (battery?.isCharging == true) 101 else 0
    "%03d".format(java.util.Locale.ROOT, score) + UUID.randomUUID().toString().take(8)
  }
  private val discovery = Handler(Looper.getMainLooper())
  private var service: WifiP2pDnsSdServiceInfo? = null
  private var searching = false
  private var suspended = false
  private val candidates = mutableMapOf<String, String>()

  private fun publish(ch: WifiP2pManager.Channel, state: String) {
    service?.let { manager.removeLocalService(ch, it, null) }
    service = null
    if (state.isEmpty()) return
    val record = WifiP2pDnsSdServiceInfo.newInstance("ts5-$state-$rank", SERVICE, mapOf("v" to "5"))
    service = record
    manager.addLocalService(ch, record, object : WifiP2pManager.ActionListener {
      override fun onSuccess() {}
      override fun onFailure(reason: Int) {
        if (!closed && service === record && host) status("Grupo abierto. Anuncio Wi-Fi no disponible ($reason).")
      }
    })
  }

  private fun endSearch(ch: WifiP2pManager.Channel) {
    searching = false
    discovery.removeCallbacksAndMessages(null)
    manager.stopPeerDiscovery(ch, null)
    manager.clearServiceRequests(ch, null)
    publish(ch, "")
  }

  private fun autoSearch(ch: WifiP2pManager.Channel) {
    searching = true
    status("Buscando grupos de TranShare…")
    publish(ch, "new")
    manager.setDnsSdResponseListeners(ch, { name, type, device ->
      if (searching && !closed && type.trimEnd('.').removeSuffix(".local") == SERVICE &&
        name.matches(Regex("ts5-(new|go)-[0-9a-f]{11}")) && name.takeLast(11) != rank) {
        candidates[device.deviceAddress] = name
        peers[device.deviceAddress] = device
      }
    }, { _, _, _ -> })
    val request = WifiP2pDnsSdServiceRequest.newInstance(SERVICE)
    fun scan() {
      if (!closed && searching) manager.discoverServices(ch, null)
    }
    manager.addServiceRequest(ch, request, object : WifiP2pManager.ActionListener {
      override fun onSuccess() = scan()
      override fun onFailure(reason: Int) {
        if (!closed && searching) status("Sin búsqueda Wi-Fi. Preparando grupo y puente Bluetooth…")
      }
    })
    fun decide(round: Int) {
      if (closed || !searching) return
      val owner = candidates.filterValues { it.startsWith("ts5-go-") }.maxByOrNull { it.value }
      if (owner != null && !suspended) {
        endSearch(ch)
        status("Grupo encontrado. Conectando…")
        select(owner.key)
        return
      }
      val better = candidates.values.any { it.startsWith("ts5-new-") && it.takeLast(11) > rank }
      if (suspended || (round < 3 && (better || round == 0))) {
        candidates.clear()
        if (!suspended) scan()
        discovery.postDelayed({ decide(round + 1) }, (3500L..5200L).random())
        return
      }
      endSearch(ch)
      host = true
      status("Creando grupo cercano…")
      main.postDelayed({ if (!closed) create(ch, true) }, 450)
    }
    discovery.postDelayed({ decide(0) }, (3000L..4300L).random())
  }

  private val receiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      val ch = channel ?: return
      if (closed) return
      when (intent.action) {
        WifiP2pManager.WIFI_P2P_PEERS_CHANGED_ACTION -> if (!automatic && !host && !requested) list(ch)
        WifiP2pManager.WIFI_P2P_CONNECTION_CHANGED_ACTION -> if (requested) inspect(ch)
        WifiP2pManager.WIFI_P2P_STATE_CHANGED_ACTION ->
          if (intent.getIntExtra(WifiP2pManager.EXTRA_WIFI_STATE, -1) == WifiP2pManager.WIFI_P2P_STATE_DISABLED)
            fail("Activa Wi-Fi Direct.")
      }
    }
  }

  override fun start() {
    check(context.getSystemService(LocationManager::class.java).isLocationEnabled) {
      "Activa la ubicación del móvil para descubrir dispositivos Wi-Fi Direct."
    }
    val ch = checkNotNull(manager.initialize(context, main.looper) { fail("Se cerró Wi-Fi Direct.") })
    channel = ch
    context.registerReceiver(receiver, IntentFilter().apply {
      addAction(WifiP2pManager.WIFI_P2P_STATE_CHANGED_ACTION)
      addAction(WifiP2pManager.WIFI_P2P_PEERS_CHANGED_ACTION)
      addAction(WifiP2pManager.WIFI_P2P_CONNECTION_CHANGED_ACTION)
    }, Context.RECEIVER_EXPORTED)
    registered = true
    main.post(tick)
    manager.requestGroupInfo(ch) { existing ->
      if (closed) return@requestGroupInfo
      if (existing != null) {
        fail("Ya existe un grupo Wi-Fi Direct. Desconéctalo antes de continuar.")
      } else if (automatic) {
        autoSearch(ch)
      } else if (host) {
        create(ch, true)
      } else {
        manager.discoverPeers(ch, action("No se pudo buscar") {
          status("Selecciona el móvil que ha creado la sesión.")
          list(ch)
        })
      }
    }
  }

  private fun create(ch: WifiP2pManager.Channel, prefer24: Boolean, attempt: Int = 0) {
    requested = true
    val listener = object : WifiP2pManager.ActionListener {
      override fun onSuccess() {
        if (closed) return
        status("Esperando al otro móvil. Acepta la invitación de Android.")
        inspect(ch)
      }
      override fun onFailure(reason: Int) {
        if (closed) return
        requested = false
        if (reason == WifiP2pManager.BUSY && attempt < 3) {
          status("Wi-Fi Direct ocupado. Reintentando…")
          main.postDelayed({
            if (!closed && !formed) create(ch, prefer24 && attempt < 2, attempt + 1)
          }, 1500L * (attempt + 1))
        } else if (prefer24) create(ch, false, attempt)
        else fail("Wi-Fi Direct no disponible ($reason). Apaga y enciende el Wi-Fi e inténtalo de nuevo.")
      }
    }
    if (prefer24) {
      val id = UUID.randomUUID().toString()
      val config = WifiP2pConfig.Builder()
        .setNetworkName("DIRECT-${id.take(2)}-TranShare")
        .setPassphrase(UUID.randomUUID().toString())
        .setGroupOperatingBand(WifiP2pConfig.GROUP_OWNER_BAND_2GHZ)
        .build()
      try {
        manager.createGroup(ch, config, listener)
      } catch (_: UnsupportedOperationException) {
        create(ch, false)
      }
    } else {
      status("2,4 GHz no disponible. Android elegirá la banda.")
      manager.createGroup(ch, listener)
    }
  }

  private fun list(ch: WifiP2pManager.Channel) {
    manager.requestPeers(ch) { result ->
      if (closed || requested) return@requestPeers
      peers.clear()
      for (peer in result.deviceList) {
        if (peer.isGroupOwner) peers[peer.deviceAddress] = peer
      }
      emit(mapOf("type" to "peers", "peers" to peers.map { (id, peer) ->
        mapOf("id" to id, "name" to peer.deviceName.ifBlank { "Android · ${id.takeLast(5)}" })
      }))
    }
  }

  override fun select(id: String) {
    if (closed || host || requested) return
    if (!peers.containsKey(id)) return fail("El móvil ya no está disponible.")
    requested = true
    val ch = checkNotNull(channel)
    val policy = JoinPolicy(automatic)
    // Let Android finish clearing the service requests before starting peer discovery.
    discovery.postDelayed({ refresh(ch, id, policy) }, if (automatic) 650L else 0L)
  }

  private fun joining() = !closed && !formed && !host

  private fun refresh(ch: WifiP2pManager.Channel, id: String, policy: JoinPolicy) {
    if (!joining()) return
    if (suspended) {
      discovery.postDelayed({ refresh(ch, id, policy) }, 800)
      return
    }
    status("Comprobando el anfitrión Wi-Fi Direct · ${policy.attempt()}/3")
    manager.discoverPeers(ch, object : WifiP2pManager.ActionListener {
      override fun onSuccess() = poll()
      override fun onFailure(reason: Int) {
        // BUSY can mean discovery is already in progress. Consult the live list.
        if (reason == WifiP2pManager.P2P_UNSUPPORTED) fail("Wi-Fi Direct no disponible.")
        else poll()
      }
      private fun poll() {
        if (joining()) discovery.postDelayed({ verifyPeer(ch, id, policy, 0) }, 700)
      }
    })
  }

  private fun verifyPeer(ch: WifiP2pManager.Channel, id: String, policy: JoinPolicy, poll: Int) {
    if (!joining()) return
    manager.requestPeers(ch) { result ->
      if (!joining()) return@requestPeers
      val peer = result.deviceList.firstOrNull { it.deviceAddress.equals(id, ignoreCase = true) }
      val visible = peer != null && peer.isGroupOwner && peer.status == WifiP2pDevice.AVAILABLE
      when (val step = policy.check(visible, poll >= 5)) {
        JoinPolicy.Step.WAIT -> discovery.postDelayed({ verifyPeer(ch, id, policy, poll + 1) }, 500)
        JoinPolicy.Step.CONNECT -> {
          if (suspended) discovery.postDelayed({ refresh(ch, id, policy) }, 800)
          else invite(ch, id, policy)
        }
        else -> recover(ch, id, policy, step, "El anfitrión no aparece disponible.")
      }
    }
  }

  private fun invite(ch: WifiP2pManager.Channel, id: String, policy: JoinPolicy) {
    val config = WifiP2pConfig().apply {
      deviceAddress = id
      wps.setup = WpsInfo.PBC
    }
    manager.connect(ch, config, object : WifiP2pManager.ActionListener {
      override fun onSuccess() {
        if (!joining()) return
        status("Esperando la aceptación del otro móvil…")
        inspect(ch)
      }
      override fun onFailure(reason: Int) {
        if (!joining()) return
        val retry = reason == WifiP2pManager.ERROR || reason == WifiP2pManager.BUSY
        recover(ch, id, policy, policy.failed(retry), "Android rechazó la conexión Wi-Fi Direct ($reason).")
      }
    })
  }

  private fun recover(ch: WifiP2pManager.Channel, id: String, policy: JoinPolicy,
                      step: JoinPolicy.Step, message: String) {
    manager.requestConnectionInfo(ch) { info ->
      if (!joining()) return@requestConnectionInfo
      if (info.groupFormed) {
        inspect(ch)
        return@requestConnectionInfo
      }
      when (step) {
        JoinPolicy.Step.REDISCOVER -> {
          status("$message Buscando de nuevo…")
          manager.stopPeerDiscovery(ch, null)
          discovery.postDelayed({ refresh(ch, id, policy) }, 750L * policy.attempt())
        }
        JoinPolicy.Step.BRIDGE -> {
          status("$message Creando grupo para enlazar por Bluetooth…")
          manager.stopPeerDiscovery(ch, null)
          requested = false
          host = true
          discovery.postDelayed({ if (!closed && !formed) create(ch, true) }, 850)
        }
        else -> fail("$message Comprueba que el grupo siga abierto y vuelve a buscarlo.")
      }
    }
  }

  private fun inspect(ch: WifiP2pManager.Channel) {
    manager.requestConnectionInfo(ch) { info ->
      if (closed) return@requestConnectionInfo
      if (!info.groupFormed) {
        if (formed) fail("Se desconectó el grupo Wi-Fi Direct.")
        return@requestConnectionInfo
      }
      if (info.isGroupOwner != host) return@requestConnectionInfo fail("Se invirtieron los roles. Recrea la sesión.")
      formed = true
      val owner = info.groupOwnerAddress ?: return@requestConnectionInfo
      manager.requestGroupInfo(ch) { group ->
        if (closed || group == null) return@requestGroupInfo
        if (connecting) return@requestGroupInfo
        connecting = true
        frequency = group.frequency
        thread(name = "transhare-direct") { connect(owner, group.getInterface()) }
      }
    }
  }

  private fun connect(owner: InetAddress, iface: String) {
    try {
      if (host) {
        val listener = ServerSocket()
        server = listener
        if (closed) return listener.close()
        listener.reuseAddress = true
        listener.bind(InetSocketAddress(owner, PORT), MAX_CLIENTS)
        main.post { if (!closed) ready(mode) }
        while (!closed) {
          val peer = listener.accept()
          if (clients.size >= MAX_CLIENTS || closed) {
            peer.close()
            continue
          }
          clients.add(peer)
          thread(name = "mesh-guest") {
            try {
              if (!closed) DirectWire(peer, mesh).run(mesh.id, true, mode)
            } catch (_: java.io.IOException) {
              // An invitee can leave during setup without ending the group.
            } finally {
              clients.remove(peer)
              runCatching { peer.close() }
            }
          }
        }
      } else {
        val local = NetworkInterface.getByName(iface).inetAddresses.toList().first { it is Inet4Address }
        val connection = dial(owner, local)
        if (closed) return connection.close()
        DirectWire(connection, mesh).run(mesh.id, false, mode)
        if (!closed) fail("Se cerró la conexión. Comprueba que ambos móviles usan la versión de grupos.")
      }
    } catch (e: Exception) {
      if (!closed) fail("Se interrumpió el enlace directo. Comprueba que ambos móviles usan la misma versión.")
    }
  }

  private fun dial(owner: InetAddress, local: InetAddress): Socket {
    repeat(12) {
      val client = Socket()
      socket = client
      if (closed) {
        client.close()
        throw SocketException()
      }
      try {
        client.bind(InetSocketAddress(local, 0))
        client.connect(InetSocketAddress(owner, PORT), 1200)
        return client
      } catch (_: java.io.IOException) {
        client.close()
        Thread.sleep(350)
      }
    }
    throw ConnectException()
  }

  private var readyForBridge = false
  private var advertised = false
  private fun advertiseHost(available: Boolean) {
    if (!host || advertised == available || closed) return
    advertised = available
    channel?.let { publish(it, if (available) "go" else "") }
  }

  fun foreground(value: Boolean) {
    suspended = !value
    if (automatic && readyForBridge && !closed) bridge.automatic(value)
  }

  private fun ready(transport: String) {
    advertiseHost(true)
    readyForBridge = true
    if (automatic && !suspended) bridge.automatic(true)
    emit(mapOf("type" to "group", "id" to mesh.id.toULong().toString(16),
      "host" to host, "mode" to transport, "frequency" to frequency))
  }

  private var joined = false
  private fun events(): Mesh.Events = object : Mesh.Events {
    override fun links(wifi: Int, bluetooth: Int, mode: String) {
      main.post {
        if (closed) return@post
        if (!host && !joined && wifi > 0) {
          joined = true
          ready(mode)
        }
        advertiseHost(wifi < MAX_CLIENTS)
        if (bluetooth > 0) bridge.connected()
        emit(mapOf("type" to "links", "wifi" to wifi, "bluetooth" to bluetooth))
      }
    }
    override fun member(id: String, alias: String, channel: Int, hops: Int) {
      main.post { if (!closed) emit(mapOf("type" to "member", "id" to id, "alias" to alias,
        "channel" to channel, "hops" to hops)) }
    }
    override fun text(id: String, alias: String, data: String) {
      main.post { if (!closed) emit(mapOf("type" to "groupText", "id" to id, "alias" to alias, "data" to data)) }
    }
    override fun audio(source: Long, alias: String, data: ByteArray) {
      if (!closed) voice.receive(data, data.size, source, alias)
    }
    override fun dropped(bridge: Boolean) {
      if (!bridge && !host && !closed) fail("El anfitrión se ha desconectado.")
    }
  }

  private fun voiceEvent(event: Map<String, Any>) {
    main.post { if (!closed) emit(event) }
  }

  fun bridge(command: String) { if (!closed) bridge.action(command) }
  override fun volume(value: Int) { voice.volume = value }
  override fun tune(channel: Int) {
    if (closed) return
    voice.tune(channel)
    mesh.tune(channel)
  }
  override fun talk(pressed: Boolean) { if (!closed) voice.talk(pressed) }
  override fun send(data: String) { if (!closed) mesh.send(Mesh.TEXT, data.toByteArray()) }

  override fun close(message: String, failed: Boolean) {
    if (closed) return
    closed = true
    if (registered) context.unregisterReceiver(receiver)
    main.removeCallbacks(tick)
    discovery.removeCallbacksAndMessages(null)
    bridge.shutdown()
    mesh.close()
    voice.close()
    clients.forEach { runCatching { it.close() } }
    runCatching { socket?.close() }
    runCatching { server?.close() }
    channel?.let { ch ->
      if (searching) endSearch(ch) else if (service != null) publish(ch, "")
      if (requested) {
        if (!formed && !host) manager.cancelConnect(ch, null)
        manager.removeGroup(ch, null)
      } else if (!host) manager.stopPeerDiscovery(ch, null)
      main.postDelayed({ ch.close() }, 1000)
    }
    emit(mapOf("type" to if (failed) "error" else "closed", "message" to message))
  }

  companion object {
    private const val SERVICE = "_transhare._tcp"
    private const val PORT = 41763
    private const val MAX_CLIENTS = 8
  }
}
