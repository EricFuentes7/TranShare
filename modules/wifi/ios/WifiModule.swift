import ExpoModulesCore

public class WifiModule: Module {
  public func definition() -> ModuleDefinition {
    Name("Wifi")

    Function("hello") {
      return "Hello world! 👋"
    }
  }
}
