package com.transhare.wifi

internal interface RadioSession {
  fun start()
  fun select(id: String)
  fun approve(identifier: String) {}
  fun submitPin(pin: String) {}
  fun tune(channel: Int)
  fun volume(value: Int)
  fun talk(pressed: Boolean)
  fun send(data: String)
  fun close(message: String = "Sesión cerrada.", failed: Boolean = false)
}
