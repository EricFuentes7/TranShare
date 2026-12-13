package com.transhare.wifi;

import java.util.LinkedHashMap;
import java.util.Map;

// Only touched on the Android main thread. The count includes this device.
final class ListeningState {
    private static final String[] CHANNELS = {"General", "Ruta", "Equipo"};
    private final Map<String,String> members = new LinkedHashMap<>();
    private boolean joined;
    private String speaker = "";
    private int channel = -1;
    private String pending = "Buscando conexión…";

    void reset() {
        joined = false;
        members.clear();
        speaker = "";
        pending = "Reconectando…";
    }

    void tune(int value) {
        if (value != channel) speaker = "";
        channel = value;
    }

    void event(Map<String, ?> event) {
        String alias = (String) event.get("alias");
        switch (String.valueOf(event.get("type"))) {
            case "error": reset(); break;
            case "group": joined = true; break;
            case "route":
                joined = true;
                members.put("peer", (String) event.get("name"));
                break;
            case "member":
                String id = (String) event.get("id");
                if (alias == null || alias.isEmpty()) members.remove(id);
                else members.put(id, alias);
                break;
            case "receiving":
                speaker = Boolean.TRUE.equals(event.get("active"))
                    ? (alias == null || alias.isEmpty() ? members.getOrDefault("peer", "Alguien") : alias)
                    : "";
                break;
            case "status":
                if (!joined) pending = String.valueOf(event.get("message"));
                break;
        }
    }

    String title() {
        if (!joined) return "TranShare · Conectando";
        String label = channel >= 0 && channel < CHANNELS.length ? CHANNELS[channel] : "Grupo";
        return "TranShare · " + label + " · " + (members.size() + 1) + " en línea";
    }

    String body() {
        if (!joined) return pending;
        if (!speaker.isEmpty()) return speaker + " está hablando";
        if (members.isEmpty()) return "Grupo abierto · Esperando participantes";
        return channel >= 0 ? "Escuchando el canal" : "Conectado";
    }

    String details() {
        if (members.isEmpty()) return body();
        return body() + "\n" + String.join(", ", members.values());
    }
}
