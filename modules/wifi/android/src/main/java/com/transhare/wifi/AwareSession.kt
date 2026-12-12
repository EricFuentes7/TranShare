package com.transhare.wifi

import android.annotation.SuppressLint
import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.wifi.aware.*
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.system.OsConstants
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetSocketAddress
import java.security.SecureRandom
import java.util.UUID
import java.util.concurrent.Executors
import kotlin.concurrent.thread

// Created only on API 33+ after requesting Nearby Devices. All Aware callbacks
// and state transitions run on main. Only the socket workers perform blocking I/O.
@SuppressLint("MissingPermission", "NewApi")
internal class AwareSession(
  context: Context,
  private val host: Boolean,
  private val emit: (Map<String, Any>) -> Unit
) {
  private val main = Handler(Looper.getMainLooper())
  private val manager = checkNotNull(context.getSystemService(WifiAwareManager::class.java))
  private val connectivity = checkNotNull(context.getSystemService(ConnectivityManager::class.java))
  private val writer = Executors.newSingleThreadExecutor()
  private var attached: WifiAwareSession? = null
  private var discovery: DiscoverySession? = null
  private var callback: ConnectivityManager.NetworkCallback? = null
  private var socket: DatagramSocket? = null
  private var remote: InetSocketAddress? = null
  private var closed = false
  private val channel = UUID.randomUUID().toString().take(4)
  private val code = SecureRandom().let { rng -> (1..12).joinToString("") { rng.nextInt(10).toString() } }
  private val peers = mutableMapOf<String, ServiceDiscoveryInfo>()
  private val verified = mutableSetOf<PeerHandle>()
  private var selected: PeerHandle? = null
  private var canPair = false
  private var directKey: String? = null

  private fun status(message: String) = emit(mapOf("type" to "status", "message" to message))

  private fun checked(action: () -> Unit) {
    if (closed) return
    try { action() } catch (e: Exception) { fail(e.message ?: "Error de Wi-Fi Aware.") }
  }

  fun start() = checked {
    canPair = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
      manager.characteristics?.isAwarePairingSupported == true
    status("Iniciando Wi-Fi Aware…")
    manager.attach(object : AttachCallback() {
      override fun onAttachFailed() = fail("Wi-Fi Aware ocupado. Desactiva el hotspot y vuelve a intentarlo.")
      override fun onAttached(session: WifiAwareSession) {
        if (closed) return session.close()
        attached = session
        checked {
          if (host) {
            val info = "TS1-$channel".toByteArray()
            val config = PublishConfig.Builder().setServiceName(SERVICE).setServiceSpecificInfo(info).build()
            session.publish(config, events, main)
          } else {
            val config = SubscribeConfig.Builder().setServiceName(SERVICE)
            if (canPair) {
              val pairing = AwarePairingConfig.Builder()
                .setPairingSetupEnabled(true).setPairingCacheEnabled(true)
                .setPairingVerificationEnabled(true)
                .setBootstrappingMethods(AwarePairingConfig.PAIRING_BOOTSTRAPPING_PIN_CODE_KEYPAD)
                .build()
              config.setPairingConfig(pairing)
            }
            session.subscribe(config.build(), events, main)
          }
        }
      }
    }, main)
  }

  private fun androidLabel(info: ServiceDiscoveryInfo): String? {
    val tag = info.serviceSpecificInfo?.decodeToString() ?: return null
    return if (Regex("TS1-[a-f0-9]{4}").matches(tag)) "Android · ${tag.takeLast(4)}" else null
  }

  private fun listPeers() {
    if (closed || selected != null) return
    emit(mapOf("type" to "peers", "peers" to peers.map { (id, info) ->
      val alias = if (canPair) info.pairedAlias else null
      mapOf("id" to id, "name" to (androidLabel(info) ?: alias ?: "Wi-Fi Aware · ${id.take(4)}"))
    }))
  }

  private val events = object : DiscoverySessionCallback() {
    override fun onSessionConfigFailed() = fail("El móvil rechazó la configuración de Wi-Fi Aware.")
    override fun onSessionTerminated() = fail("El sistema cerró la sesión Wi-Fi Aware.")
    override fun onPublishStarted(session: PublishDiscoverySession) {
      if (closed) return session.close()
      discovery = session
      status("Sesión $channel abierta para otro Android. Comparte la clave en persona.")
      emit(mapOf("type" to "code", "code" to code))
    }
    override fun onSubscribeStarted(session: SubscribeDiscoverySession) {
      if (closed) return session.close()
      discovery = session
      status(if (canPair) "Buscando sesiones cercanas…" else "Buscando Android. Este móvil no admite vinculación NAN con iPhone.")
    }
    override fun onServiceDiscovered(info: ServiceDiscoveryInfo) {
      if (closed || selected != null) return
      if (!canPair && androidLabel(info) == null) return
      val key = peers.entries.firstOrNull { it.value.peerHandle == info.peerHandle }?.key
      if (key == null && peers.size >= 32) return
      peers[key ?: UUID.randomUUID().toString()] = info
      listPeers()
    }
    override fun onServiceLost(peer: PeerHandle, reason: Int) {
      peers.entries.removeAll { it.value.peerHandle == peer }
      verified.remove(peer)
      listPeers()
    }

    // Discovery messages carry no key. A request only starts path negotiation.
    override fun onMessageReceived(peer: PeerHandle, message: ByteArray) {
      if (!host || selected != null || !message.contentEquals(REQUEST)) return
      selected = peer
      requestPath(peer, code)
    }
    override fun onMessageSendFailed(messageId: Int) = fail("El otro móvil no recibió la solicitud.")
    override fun onMessageSendSucceeded(messageId: Int) {
      selected?.let { requestPath(it, directKey ?: return) }
    }
    override fun onBootstrappingSucceeded(peer: PeerHandle, method: Int) {
      if (!closed && peer == selected) emit(mapOf("type" to "pin", "length" to 0))
    }
    override fun onBootstrappingFailed(peer: PeerHandle) {
      if (peer == selected) fail("No se pudo negociar el PIN con el otro móvil.")
    }
    override fun onPairingSetupFailed(peer: PeerHandle) {
      if (peer == selected) fail("Falló la vinculación. Comprueba el PIN y la compatibilidad NAN.")
    }
    override fun onPairingSetupSucceeded(peer: PeerHandle, alias: String) {
      if (peer == selected) close("Vínculo creado. Abre la sesión en el iPhone y vuelve a buscar.")
    }
    override fun onPairingVerificationFailed(peer: PeerHandle) {
      if (peer == selected) fail("El sistema no pudo verificar el vínculo.")
    }
    override fun onPairingVerificationSucceed(peer: PeerHandle, alias: String) {
      verified.add(peer)
      if (peer == selected && directKey == null) requestPath(peer, null)
    }
  }

  fun select(id: String) = checked {
    if (selected != null) return@checked
    val info = peers[id] ?: return@checked fail("El dispositivo ya no está disponible.")
    val peer = info.peerHandle
    selected = peer
    when {
      androidLabel(info) != null -> emit(mapOf("type" to "pin", "length" to 12))
      !canPair -> fail("Este Android no admite el emparejamiento NAN requerido por iOS.")
      peer in verified -> requestPath(peer, null)
      info.pairedAlias != null -> status("Verificando el vínculo NAN…")
      else -> {
        status("Solicitando el PIN al iPhone…")
        discovery?.initiateBootstrappingRequest(peer, AwarePairingConfig.PAIRING_BOOTSTRAPPING_PIN_CODE_DISPLAY)
      }
    }
  }

  fun submitPin(pin: String) = checked {
    val peer = selected ?: return@checked
    val info = peers.values.firstOrNull { it.peerHandle == peer } ?: return@checked fail("Sesión perdida.")
    if (!Regex("[0-9]{4,16}").matches(pin)) return@checked fail("PIN incorrecto.")
    if (androidLabel(info) != null) {
      if (pin.length != 12) return@checked fail("La clave debe tener 12 dígitos.")
      directKey = pin
      discovery?.sendMessage(peer, 1, REQUEST)
    } else {
      if (!canPair) return@checked fail("Este Android no admite el emparejamiento NAN requerido por iOS.")
      val alias = "Transhare-${UUID.randomUUID().toString().take(6)}"
      discovery?.initiatePairingRequest(peer, alias, Characteristics.WIFI_AWARE_CIPHER_SUITE_NCS_PK_PASN_128, pin)
    }
  }

  private fun requestPath(peer: PeerHandle, key: String?) = checked {
    if (callback != null || (key == null && peer !in verified)) return@checked
    status("Negociando la ruta Wi-Fi Aware…")
    val spec = WifiAwareNetworkSpecifier.Builder(checkNotNull(discovery), peer)
    if (key != null) spec.setPskPassphrase(key)
    if (host) spec.setPort(PORT).setTransportProtocol(OsConstants.IPPROTO_UDP)
    val request = NetworkRequest.Builder().addTransportType(NetworkCapabilities.TRANSPORT_WIFI_AWARE)
      .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
      .setNetworkSpecifier(spec.build()).build()
    val listener = object : ConnectivityManager.NetworkCallback() {
      override fun onUnavailable() = fail("Ruta no disponible. Comprueba la clave y vuelve a intentarlo.")
      override fun onLost(network: Network) = fail("Se perdió la ruta Wi-Fi Aware.")
      override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
        if (closed || socket != null || !caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI_AWARE)) return
        val info = caps.transportInfo as? WifiAwareNetworkInfo ?: return
        val address = info.peerIpv6Addr ?: return
        if (!host && info.port == 0) return
        checked {
          val udp = DatagramSocket(null)
          socket = udp
          network.bindSocket(udp)
          udp.bind(InetSocketAddress(if (host) PORT else 0))
          if (!host) remote = InetSocketAddress(address, info.port)
          val label = if (key == null) "Dispositivo NAN vinculado" else "Android"
          emit(mapOf("type" to "route", "name" to label, "nonce" to UUID.randomUUID().toString()))
          thread(name = "transhare-udp") {
            try {
              val bytes = ByteArray(1025)
              while (!udp.isClosed) {
                val packet = DatagramPacket(bytes, bytes.size)
                udp.receive(packet)
                if (packet.address != address || packet.length > 1024) continue
                val source = packet.socketAddress as InetSocketAddress
                val data = String(bytes, 0, packet.length, Charsets.UTF_8)
                main.post {
                  if (!closed && (remote == null || remote == source)) {
                    remote = source
                    emit(mapOf("type" to "packet", "data" to data))
                  }
                }
              }
            } catch (e: Exception) { main.post { fail(e.message ?: "Error al recibir por UDP.") } }
          }
        }
      }
    }
    callback = listener
    connectivity.requestNetwork(request, listener, main, 30000)
  }

  fun send(data: String) {
    val destination = remote ?: return
    val udp = socket ?: return
    val bytes = data.toByteArray()
    if (closed || bytes.size > 1024) return
    writer.execute {
      try { udp.send(DatagramPacket(bytes, bytes.size, destination)) }
      catch (e: Exception) { main.post { fail(e.message ?: "Error al enviar por UDP.") } }
    }
  }

  private fun fail(message: String) = close(message, true)

  fun close(message: String = "Sesión cerrada.", failed: Boolean = false) {
    if (closed) return
    closed = true
    socket?.close()
    writer.shutdownNow()
    callback?.let { runCatching { connectivity.unregisterNetworkCallback(it) } }
    runCatching { discovery?.close() }
    runCatching { attached?.close() }
    emit(mapOf("type" to if (failed) "error" else "closed", "message" to message))
  }

  companion object {
    private const val SERVICE = "_transhare._udp"
    private const val PORT = 41761
    private val REQUEST = "TS1-JOIN".toByteArray()
  }
}
