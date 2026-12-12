import DeviceDiscoveryUI
import Network
import UIKit
import WiFiAware

@available(iOS 26.0, *)
@MainActor
final class AwareSession: NSObject, UIAdaptivePresentationControllerDelegate {
  private static let service = "_transhare._udp"
  private let emit: ([String: Any]) -> Void
  private var operation: Task<Void, Never>?
  private var receiver: Task<Void, Never>?
  private var connection: NetworkConnection<UDP>?
  private var endpoints: [String: WAEndpoint] = [:]
  private var devices: [String: WAPairedDevice] = [:]
  private weak var panel: UIViewController?
  private var stopped = false
  private var ready = false

  static var availability: String {
    guard WACapabilities.supportedFeatures.contains(.wifiAware) else {
      return "Este dispositivo no admite Wi-Fi Aware."
    }
    guard WAPublishableService.allServices[service] != nil,
          WASubscribableService.allServices[service] != nil else {
      return "Falta declarar el servicio Wi-Fi Aware en esta compilación."
    }
    return ""
  }

  init(emit: @escaping ([String: Any]) -> Void) {
    self.emit = emit
  }

  func start(host: Bool, pairOnly: Bool, presenter: UIViewController?) {
    guard let publish = WAPublishableService.allServices[Self.service],
          let subscribe = WASubscribableService.allServices[Self.service] else {
      return finish(Self.availability, failed: true)
    }
    if pairOnly {
      guard let presenter else { return finish("No se pudo abrir la vinculación.", failed: true) }
      pair(host: host, publish: publish, subscribe: subscribe, presenter: presenter)
      return
    }

    run {
      if host {
        let paired = try await WAPairedDevice.allDevices.current() ?? [:]
        guard !paired.isEmpty else {
          return self.finish("Primero vincula los dos móviles.", failed: true)
        }
        self.devices = Dictionary(uniqueKeysWithValues: paired.values.map { (String($0.id), $0) })
        self.status("Elige qué dispositivo vinculado podrá entrar.")
        self.showPeers(Array(paired.values))
      } else {
        self.status("Buscando sesiones de dispositivos vinculados…")
        let browser = NetworkBrowser(for: .wifiAware(.connecting(to: .allPairedDevices, from: subscribe)))
        try await browser.run { results in
          guard !Task.isCancelled, self.connection == nil else { return }
          self.endpoints = [:]
          for result in results { self.endpoints[String(result.device.id)] = result }
          self.showPeers(self.endpoints.values.map(\.device))
        }
      }
    }
  }

  private func showPeers(_ peers: [WAPairedDevice]) {
    let list = peers.map { ["id": String($0.id), "name": $0.name ?? "Dispositivo vinculado"] }
    emit(["type": "peers", "peers": list])
  }

  // Pairing grants access to a device. It is separate from publishing or
  // connecting to the app service, even if the system remembers a previous PIN.
  private func pair(host: Bool, publish: WAPublishableService, subscribe: WASubscribableService,
                    presenter: UIViewController) {
    status("Vinculando con el asistente de iOS…")
    if host {
      let provider = WAPublisherListener.wifiAware(.connecting(to: publish, from: .userSpecifiedDevices))
      guard DDDevicePairingViewController.isSupported(provider) else {
        return finish("iOS no puede publicar el servicio de vinculación.", failed: true)
      }
      let controller = DDDevicePairingViewController(listenerProvider: provider, access: .permanent)
      run {
        let existing = try await WAPairedDevice.allDevices.current() ?? [:]
        try Task.checkCancellation()
        self.present(controller, from: presenter)
        for try await paired in WAPairedDevice.allDevices {
          if let peer = paired.values.first(where: { existing[$0.id] == nil }) {
            self.finish("Vinculado con \(peer.name ?? "otro móvil"). Ya puedes crear la sesión.")
            return
          }
        }
      }
    } else {
      let provider = WASubscriberBrowser.wifiAware(.connecting(to: .userSpecifiedDevices, from: subscribe))
      guard let picker = DDDevicePickerViewController(browseDescriptor: provider.makeDescriptor(),
                                                       parameters: provider.configureParameters(nil),
                                                       access: .permanent) else {
        return finish("iOS no puede abrir el selector de dispositivos.", failed: true)
      }
      present(picker, from: presenter)
      run {
        let endpoint = try await picker.endpoint
        var name = "otro móvil"
        if #available(iOS 26.4, *) { name = endpoint.wifiAware?.device.name ?? name }
        self.finish("Vinculado con \(name). Ya puedes buscar su sesión.")
      }
    }
  }

  private func present(_ controller: UIViewController, from presenter: UIViewController) {
    panel = controller
    presenter.present(controller, animated: true)
    controller.presentationController?.delegate = self
  }

  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    finish("Asistente cerrado. Si ya hay vínculo, abre o busca la sesión.")
  }

  func select(_ id: String) {
    if let device = devices[id], let service = WAPublishableService.allServices[Self.service] {
      devices.removeAll()
      status("Esperando a \(device.name ?? "tu dispositivo")…")
      run {
        let listener = try NetworkListener(for: .wifiAware(.connecting(to: service, from: .selected([device]))),
                                           using: .parameters { UDP() })
        try await listener.run { link in
          guard !Task.isCancelled, self.connection == nil else { return }
          self.open(link, device: device)
        }
      }
    } else if let endpoint = endpoints[id] {
      operation?.cancel()
      endpoints.removeAll()
      open(NetworkConnection(to: endpoint, using: .parameters { UDP() }), device: endpoint.device)
    } else {
      finish("El dispositivo ya no está disponible. Busca de nuevo.", failed: true)
    }
  }

  private func open(_ link: NetworkConnection<UDP>, device: WAPairedDevice) {
    connection = link
    status("Negociando la ruta Wi-Fi Aware…")
    link.onStateUpdate { [weak self] _, state in
      guard let self, !self.stopped else { return }
      switch state {
      case .ready where !self.ready:
        self.ready = true
        self.emit(["type": "route", "name": device.name ?? "Dispositivo vinculado", "nonce": UUID().uuidString])
      case .waiting(let error):
        self.status("Esperando la ruta · " + error.localizedDescription)
      case .failed(let error):
        self.finish(error.localizedDescription, failed: true)
      case .cancelled:
        self.finish("El dispositivo cerró la conexión.")
      default: break
      }
    }
    receiver = Task {
      do {
        while !Task.isCancelled {
          let message = try await link.receive()
          guard !Task.isCancelled else { return }
          if message.content.count <= 1024, let data = String(data: message.content, encoding: .utf8) {
            emit(["type": "packet", "data": data])
          }
        }
      } catch {
        if !Task.isCancelled { finish(error.localizedDescription, failed: true) }
      }
    }
  }

  func send(_ data: String) {
    guard let connection, data.utf8.count <= 1024 else { return }
    Task {
      do { try await connection.send(Data(data.utf8)) }
      catch { finish(error.localizedDescription, failed: true) }
    }
  }

  private func run(_ body: @escaping @MainActor () async throws -> Void) {
    operation = Task {
      do { try await body() }
      catch {
        if !Task.isCancelled { finish(error.localizedDescription, failed: true) }
      }
    }
  }

  private func status(_ message: String) {
    emit(["type": "status", "message": message])
  }

  func finish(_ message: String, failed: Bool = false) {
    guard !stopped else { return }
    stopped = true
    operation?.cancel()
    receiver?.cancel()
    operation = nil
    receiver = nil
    connection = nil
    panel?.dismiss(animated: true)
    emit(["type": failed ? "error" : "closed", "message": message])
  }
}
