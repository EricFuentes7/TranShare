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
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetSocketAddress
import java.security.GeneralSecurityException
import java.util.Base64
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
) : RadioSession {
  private var gain = 100
  private val main = Handler(Looper.getMainLooper())
  private val manager = checkNotNull(context.getSystemService(WifiAwareManager::class.java))
  private val connectivity = checkNotNull(context.getSystemService(ConnectivityManager::class.java))
  private val writer = Executors.newSingleThreadExecutor()
  private var attached: WifiAwareSession? = null
  private var discovery: DiscoverySession? = null
  private var callback: ConnectivityManager.NetworkCallback? = null
  private var socket: DatagramSocket? = null
  @Volatile private var voice: VoiceStream? = null
  @Volatile private var remote: InetSocketAddress? = null
  private var closed = false
  private val channel = UUID.randomUUID().toString().take(4)
  private val sessionKey by lazy { SessionKey() }
  private val peers = mutableMapOf<String, ServiceDiscoveryInfo>()
  private val verified = mutableSetOf<PeerHandle>()
  private var selected: PeerHandle? = null
  private var canPair = false
  private var androidPeer = false
  private var pendingSecret: String? = null

  private fun status(message: String) = emit(mapOf("type" to "status", "message" to message))

  private fun checked(action: () -> Unit) {
    if (closed) return
    try { action() } catch (e: Exception) { fail(e.message ?: "Error de Wi-Fi Aware.") }
  }

  override fun start() = checked {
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
            val publicKey = Base64.getEncoder().encodeToString(sessionKey.publicBytes())
            val info = "TS2-$channel:$publicKey".toByteArray()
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
    val tag = info.serviceSpecificInfo?.decodeToString()?.substringBefore(":") ?: return null
    return if (Regex("TS2-[a-f0-9]{4}").matches(tag)) "Android · ${tag.takeLast(4)}" else null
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
      status("Sesión $channel abierta. Esperando al otro Android…")
    }
    override fun onSubscribeStarted(session: SubscribeDiscoverySession) {
      if (closed) return session.close()
      discovery = session
      status(if (canPair) "Buscando sesiones cercanas…" else "Buscando Android. Este móvil no admite vinculación NAN con iPhone.")
    }
    override fun onServiceDiscovered(info: ServiceDiscoveryInfo) {
      if (closed || selected != null) return
      if (info.serviceSpecificInfo?.decodeToString()?.startsWith("TS1-") == true) {
        status("El otro Android necesita actualizar TranShare.")
        return
      }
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

    override fun onMessageReceived(peer: PeerHandle, message: ByteArray) {
      if (closed || (selected != null && peer != selected)) return
      if (!host && (!androidPeer || selected != peer || callback != null)) return
      if (!host) {
        if (message.contentEquals(READY)) pendingSecret?.let { requestPath(peer, it) }
        return
      }
      if (message.size !in (REQUEST.size + 1)..160 || !message.copyOf(REQUEST.size).contentEquals(REQUEST)) return
      val secret = try {
        sessionKey.agree(message.copyOfRange(REQUEST.size, message.size))
      } catch (_: GeneralSecurityException) {
        return
      }
      if (selected == null) {
        selected = peer
        androidPeer = true
        pendingSecret = secret
        emit(mapOf("type" to "code", "code" to SessionKey.fingerprint(secret)))
        status("Solicitud recibida. Comprueba que el identificador coincide en los dos móviles.")
      } else if (callback != null && pendingSecret == secret) {
        checked { discovery?.sendMessage(peer, READY_ID, READY) }
      }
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
      if (peer == selected && !androidPeer) requestPath(peer, null)
    }
  }

  override fun select(id: String) = checked {
    if (selected != null) return@checked
    val info = peers[id] ?: return@checked fail("El dispositivo ya no está disponible.")
    val peer = info.peerHandle
    selected = peer
    when {
      androidLabel(info) != null -> {
        androidPeer = true
        status("Conectando con ${androidLabel(info)}…")
        val encoded = checkNotNull(info.serviceSpecificInfo).decodeToString().substringAfter(":")
        val secret = sessionKey.agree(Base64.getDecoder().decode(encoded))
        pendingSecret = secret
        emit(mapOf("type" to "code", "code" to SessionKey.fingerprint(secret)))
        status("Esperando que el otro móvil acepte la conexión.")
        joinAndroid(peer, 30)
      }
      !canPair -> fail("Este Android no admite el emparejamiento NAN requerido por iOS.")
      peer in verified -> requestPath(peer, null)
      info.pairedAlias != null -> status("Verificando el vínculo NAN…")
      else -> {
        status("Solicitando el PIN al iPhone…")
        discovery?.initiateBootstrappingRequest(peer, AwarePairingConfig.PAIRING_BOOTSTRAPPING_PIN_CODE_DISPLAY)
      }
    }
  }

  override fun approve(identifier: String) = checked {
    val peer = selected ?: return@checked
    val secret = pendingSecret ?: return@checked
    if (!host || callback != null || identifier != SessionKey.fingerprint(secret)) return@checked
    requestPath(peer, secret)
    if (!closed) discovery?.sendMessage(peer, READY_ID, READY)
  }

  private fun joinAndroid(peer: PeerHandle, attempts: Int): Unit = checked {
    if (callback != null || selected != peer) return@checked
    if (attempts == 0) return@checked fail("El otro Android no respondió. Vuelve a buscar la sesión.")
    discovery?.sendMessage(peer, JOIN_ID, REQUEST + sessionKey.publicBytes())
    main.postDelayed({ joinAndroid(peer, attempts - 1) }, 2000)
  }

  override fun submitPin(pin: String) = checked {
    val peer = selected ?: return@checked
    if (!canPair || androidPeer) return@checked
    if (!Regex("[0-9]{4,16}").matches(pin)) return@checked fail("PIN incorrecto.")
    val alias = "Transhare-${UUID.randomUUID().toString().take(6)}"
    discovery?.initiatePairingRequest(peer, alias, Characteristics.WIFI_AWARE_CIPHER_SUITE_NCS_PK_PASN_128, pin)
  }

  private fun requestPath(peer: PeerHandle, key: String?) = checked {
    if (callback != null || (key == null && peer !in verified)) return@checked
    status("Negociando la ruta Wi-Fi Aware…")
    val spec = WifiAwareNetworkSpecifier.Builder(checkNotNull(discovery), peer)
    if (key != null) spec.setPskPassphrase(key)
    val request = NetworkRequest.Builder().addTransportType(NetworkCapabilities.TRANSPORT_WIFI_AWARE)
      .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
      .setNetworkSpecifier(spec.build()).build()
    val listener = object : ConnectivityManager.NetworkCallback() {
      override fun onUnavailable() = fail("Android no pudo abrir la ruta Wi-Fi Aware. Vuelve a crear la sesión.")
      override fun onLost(network: Network) = fail("Se perdió la ruta Wi-Fi Aware.")
      override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
        if (closed || socket != null || !caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI_AWARE)) return
        val info = caps.transportInfo as? WifiAwareNetworkInfo ?: return
        val address = info.peerIpv6Addr ?: return
        // Both Android peers know the port; only iOS advertises it during negotiation.
        val port = if (key != null) PORT else info.port
        if (!host && port == 0) return
        checked {
          val udp = DatagramSocket(null)
          socket = udp
          network.bindSocket(udp)
          udp.bind(InetSocketAddress(if (host) PORT else 0))
          if (!host) remote = InetSocketAddress(address, port)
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
                if (packet.length > 0 && VoiceStream.isVoice(bytes[0])) {
                  if (source == remote) voice?.receive(bytes, packet.length)
                  continue
                }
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

  override fun tune(channel: Int) {
    if (closed) return
    if (channel >= 0 && voice == null) {
      val udp = socket ?: return
      val destination = remote ?: return
      voice = VoiceStream(true, { data ->
        udp.send(DatagramPacket(data, data.size, destination))
      }) { event ->
        main.post { if (!closed) emit(event) }
      }.apply { volume = gain }
    }
    voice?.tune(channel)
  }

  override fun volume(value: Int) {
    gain = value
    voice?.volume = value
  }

  override fun talk(pressed: Boolean) {
    if (pressed) checkNotNull(voice) { "Canal de voz no disponible." }
    voice?.talk(pressed)
  }

  override fun send(data: String) {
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

  override fun close(message: String, failed: Boolean) {
    if (closed) return
    closed = true
    voice?.close()
    voice = null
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
    private const val JOIN_ID = 1
    private const val READY_ID = 2
    private val READY = "TS2-READY".toByteArray()
    private val REQUEST = "TS2-JOIN".toByteArray()
  }
}
