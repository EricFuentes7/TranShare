package com.transhare.wifi;

import java.util.Map;

public class CheckListening {
    public static void main(String[] args) {
        ListeningState state = new ListeningState();
        state.tune(0);
        state.event(Map.of("type", "group"));
        assert state.title().contains("General · 1 en línea");
        state.event(Map.of("type", "member", "id", "aa", "alias", "Lucía"));
        state.event(Map.of("type", "member", "id", "aa", "alias", "Lucía"));
        state.event(Map.of("type", "member", "id", "bb", "alias", "Juan"));
        assert state.title().contains("3 en línea");
        assert state.details().contains("Lucía, Juan");
        state.event(Map.of("type", "receiving", "active", true, "alias", "Lucía"));
        assert state.body().equals("Lucía está hablando");
        state.event(Map.of("type", "receiving", "active", false));
        assert !state.body().contains("hablando");
        state.event(Map.of("type", "member", "id", "aa", "alias", ""));
        assert state.title().contains("2 en línea");
        assert !state.details().contains("Lucía");
        state.event(Map.of("type", "receiving", "active", true, "alias", "Juan"));
        state.tune(2);
        assert state.title().contains("Equipo");
        assert !state.body().contains("hablando");
        state.event(Map.of("type","error"));
        assert !state.details().contains("Juan");
        state.event(Map.of("type", "route", "name", "Ana"));
        state.event(Map.of("type", "receiving", "active", true, "alias", ""));
        assert state.body().equals("Ana está hablando");
        System.out.println("PASS: group count, roster, speaking, silence, leave, tuning, reconnect, Aware");
    }
}
