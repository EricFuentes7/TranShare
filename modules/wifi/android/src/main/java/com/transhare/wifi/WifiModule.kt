package com.transhare.wifi

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class WifiModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("Wifi")

    Function("hello") {
      "Hello world! 👋"
    }
  }
}
