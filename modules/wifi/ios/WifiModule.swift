import Foundation
import Dispatch
import ExpoModulesCore

public class WifiModule: Module {
  // The concrete class requires iOS 26. Keep the module loadable on older phones.
  private var active: AnyObject?

  public func definition() -> ModuleDefinition {
    Name("Wifi")
    Events("onWifi")

    AsyncFunction("savedAlias") { () -> String in
      UserDefaults.standard.string(forKey: "transhare.profile.alias") ?? ""
    }

    AsyncFunction("saveAlias") { (alias: String) in
      UserDefaults.standard.set(alias, forKey: "transhare.profile.alias")
    }

    AsyncFunction("availability") { () -> String in
      guard #available(iOS 26.0, *) else { return "Wi-Fi Aware requiere iOS 26 o posterior." }
      return MainActor.assumeIsolated { AwareSession.availability }
    }.runOnQueue(.main)

    AsyncFunction("start") { (id: Int, role: String, pairOnly: Bool) in
      guard #available(iOS 26.0, *) else { return }
      MainActor.assumeIsolated {
        self.close()
        let session = AwareSession { [weak self] event in
          var payload = event
          payload["session"] = id
          self?.sendEvent("onWifi", payload)
        }
        self.active = session
        session.start(host: role == "host", pairOnly: pairOnly,
                      presenter: self.appContext?.utilities?.currentViewController())
      }
    }.runOnQueue(.main)

    AsyncFunction("select") { (id: String) in
      if #available(iOS 26.0, *) {
        MainActor.assumeIsolated { (self.active as? AwareSession)?.select(id) }
      }
    }.runOnQueue(.main)

    AsyncFunction("send") { (data: String) in
      if #available(iOS 26.0, *) {
        MainActor.assumeIsolated { (self.active as? AwareSession)?.send(data) }
      }
    }.runOnQueue(.main)

    AsyncFunction("disconnect") {
      MainActor.assumeIsolated { self.close() }
    }.runOnQueue(.main)

    OnAppEntersBackground { DispatchQueue.main.async { self.close() } }
    OnDestroy { DispatchQueue.main.async { self.close() } }
  }

  @MainActor private func close() {
    if #available(iOS 26.0, *) {
      (active as? AwareSession)?.finish("Sesión cerrada.")
    }
    active = nil
  }
}
