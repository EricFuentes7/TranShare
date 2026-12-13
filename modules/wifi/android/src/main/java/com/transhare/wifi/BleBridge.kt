package com.transhare.wifi

import android.annotation.SuppressLint
import android.bluetooth.*
import android.bluetooth.le.*
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.ParcelUuid
import java.nio.ByteBuffer
import kotlin.concurrent.thread

// One optional point-to-point LE CoC per phone. Different members can bridge
// different groups. Discovery is active only while requested by the user.
@SuppressLint("MissingPermission", "NewApi")
internal class BleBridge(
  context: Context,
  private val alias: String,
  private val mesh: Mesh,
  private val emit: (Map<String, Any>) -> Unit
) {
  private val main = Handler(Looper.getMainLooper())
  private val manager = context.getSystemService(BluetoothManager::class.java)
  private val manualService = ParcelUuid.fromString("6d28ec95-10ab-41aa-bce2-62e269f15ca2")
  private val autoService = ParcelUuid.fromString("93bae40a-6856-4f0e-9df5-6082bc41b332")
  private var auto = false
  private var enabled = false
  private var linked = false
  private var offerNext = kotlin.random.Random.nextBoolean()
  private var bestSignal = Int.MIN_VALUE
  private var bestPeer: Long? = null
  private val service get() = if (auto) autoService else manualService
  private val cycle = Runnable {
    if (enabled && socket == null) {
      val supportsOffer = runCatching { manager?.adapter?.bluetoothLeAdvertiser != null }.getOrDefault(false)
      action(if (offerNext && supportsOffer) "offer" else "scan")
      offerNext = !offerNext
    }
  }
  private val choose = Runnable {
    val peer = bestPeer
    val address = devices.keys.firstOrNull()
    if (enabled && scanner != null && peer != null && address != null && !mesh.reachable(peer)) action(address)
    else bestPeer = null
  }

  fun automatic(value: Boolean) {
    auto = true
    enabled = value
    main.removeCallbacks(cycle)
    if (!value && !linked) stop()
    if (value && socket == null && scanner == null && server == null) {
      update("search", "Buscando otros grupos…")
      main.postDelayed(cycle, (5000L..8000L).random())
    }
  }

  fun shutdown() {
    enabled = false
    stop()
  }

  private var server: BluetoothServerSocket? = null
  private var socket: BluetoothSocket? = null
  private var advertiser: AdvertiseCallback? = null
  private var scanner: ScanCallback? = null
  private val devices = linkedMapOf<String, Pair<BluetoothDevice, Int>>()
  private val names = linkedMapOf<String, String>()
  private var generation = 0
  private val timeout = Runnable { stop(if (auto) "" else "Tiempo de búsqueda agotado.") }

  private fun update(state: String, message: String) {
    emit(mapOf("type" to "bridge", "state" to state, "message" to message,
      "peers" to names.map { (id, name) -> mapOf("id" to id, "name" to name) }))
  }

  private fun stopDiscovery() {
    main.removeCallbacks(choose)
    bestPeer = null
    val adapter = manager?.adapter
    advertiser?.let { runCatching { adapter?.bluetoothLeAdvertiser?.stopAdvertising(it) } }
    scanner?.let { runCatching { adapter?.bluetoothLeScanner?.stopScan(it) } }
    advertiser = null
    scanner = null
    devices.clear()
    names.clear()
    runCatching { server?.close() }
    server = null
  }

  fun stop(reason: String = "", restart: Boolean = true) {
    linked = false
    main.removeCallbacks(cycle)
    generation++
    main.removeCallbacks(timeout)
    stopDiscovery()
    runCatching { socket?.close() }
    socket = null
    if (enabled && restart) {
      update("search", reason.ifEmpty { "Buscando otros grupos…" })
      main.postDelayed(cycle, if (reason.isEmpty()) (1200L..3500L).random() else (6000L..10500L).random())
    } else if (restart) update("idle", reason)
  }

  fun action(command: String) {
    if (command == "stop") return stop()
    try {
      val adapter = checkNotNull(manager?.adapter) { "Bluetooth LE no disponible." }
      check(adapter.isEnabled) { "Activa Bluetooth en ambos móviles." }
      when (command) {
        "offer", "scan" -> {
          stop(restart = false)
          main.postDelayed(timeout, if (auto) (6500L..11000L).random() else 60000L)
          if (command == "offer") offer(adapter) else scan(adapter)
        }
        "accept" -> socket?.let { runLink(it, false) }
        else -> {
          val (device, port) = devices[command] ?: return
          stopDiscovery()
          val client = device.createInsecureL2capChannel(port)
          socket = client
          runLink(client, true)
        }
      }
    } catch (e: Exception) {
      stop(e.message ?: "Bluetooth LE no disponible.")
    }
  }

  private fun offer(adapter: BluetoothAdapter) {
    val radio = checkNotNull(adapter.bluetoothLeAdvertiser) { "El móvil no permite anunciar por BLE." }
    val incoming = adapter.listenUsingInsecureL2capChannel()
    server = incoming
    val token = generation
    val data = ByteBuffer.allocate(10).putShort(incoming.psm.toShort())
    if (auto) data.putLong(mesh.id) else for (char in alias) {
      val bytes = char.toString().toByteArray()
      if (bytes.size > data.remaining()) break
      data.put(bytes)
    }
    val callback = object : AdvertiseCallback() {
      override fun onStartFailure(code: Int) {
        main.post { if (token == generation) stop("No se pudo anunciar el puente BLE ($code).") }
      }
    }
    advertiser = callback
    radio.startAdvertising(AdvertiseSettings.Builder().setConnectable(true)
      .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_BALANCED).build(),
      AdvertiseData.Builder().addServiceData(service, data.array().copyOf(data.position())).build(), callback)
    if (!auto) update("offering", "Visible como ${String(data.array(), 2, data.position() - 2, Charsets.UTF_8)} durante un minuto.")
    thread(name = "mesh-ble-listen") {
      try {
        val candidate = incoming.accept()
        main.post {
          if (token != generation) {
            runCatching { candidate.close() }
          } else {
            stopDiscovery()
            socket = candidate
            if (auto) {
              runLink(candidate, false)
              return@post
            }
            val name = runCatching { candidate.remoteDevice.name }.getOrNull() ?: "Otro móvil"
            update("incoming", "$name solicita unir los grupos.")
          }
        }
      } catch (_: Exception) {
        main.post { if (token == generation) stop("No se pudo aceptar el puente.") }
      }
    }
  }

  private fun scan(adapter: BluetoothAdapter) {
    val radio = checkNotNull(adapter.bluetoothLeScanner) { "Activa Bluetooth." }
    val token = generation
    val callback = object : ScanCallback() {
      override fun onScanFailed(code: Int) {
        main.post { if (token == generation) stop("Error de búsqueda BLE ($code).") }
      }
      override fun onScanResult(type: Int, result: ScanResult) {
        val data = result.scanRecord?.getServiceData(service) ?: return
        if (data.size !in 3..10) return
        val port = ByteBuffer.wrap(data).short.toInt() and 65535
        if (auto && (data.size != 10 || port !in 128..255)) return
        val id = result.device.address
        main.post {
          if (token != generation || scanner == null) return@post
          if (auto) {
            val peer = ByteBuffer.wrap(data).getLong(2)
            if (mesh.reachable(peer) || (bestPeer != null && result.rssi <= bestSignal)) return@post
            if (bestPeer == null) main.postDelayed(choose, 1200)
            bestSignal = result.rssi
            bestPeer = peer
            devices.clear()
            devices[id] = Pair(result.device, port)
            return@post
          }
          if (devices.containsKey(id) || devices.size >= 24) return@post
          devices[id] = Pair(result.device, port)
          names[id] = String(data, 2, data.size - 2, Charsets.UTF_8)
          if (!auto) update("scanning", "Selecciona un puente cercano.")
        }
      }
    }
    scanner = callback
    radio.startScan(listOf(ScanFilter.Builder().setServiceData(service, byteArrayOf()).build()),
      ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(), callback)
    update("scanning", "Buscando puentes BLE…")
  }

  private fun runLink(endpoint: BluetoothSocket, connect: Boolean) {
    val token = generation
    main.removeCallbacks(timeout)
    main.postDelayed(timeout, if (auto) 12000L else 30000L)
    update("joining", "Conectando el puente…")
    thread(name = "mesh-ble") {
      try {
        if (connect) endpoint.connect()
        val link = DirectWire(endpoint, endpoint.inputStream, endpoint.outputStream, mesh)
        link.run(mesh.id, false, "BLE")
      } catch (_: Exception) {
        // The socket may have been closed by the user.
      } finally {
        main.post { if (token == generation) stop("Puente BLE desconectado.") }
      }
    }
  }

  fun connected() {
    if (socket == null) return
    linked = true
    main.removeCallbacks(timeout)
    update("connected", "Puente BLE activo")
  }
}
