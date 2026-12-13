package com.transhare.wifi;

import static com.transhare.wifi.JoinPolicy.Step.*;

public class CheckJoin {
    public static void main(String[] args) {
        JoinPolicy auto = new JoinPolicy(true);
        assert auto.check(false, false) == WAIT;
        assert auto.check(true, false) == CONNECT;
        assert auto.failed(true) == REDISCOVER;
        assert auto.attempt() == 2;
        assert auto.check(false, true) == REDISCOVER;
        assert auto.attempt() == 3;
        assert auto.check(true, true) == CONNECT;
        assert auto.failed(true) == BRIDGE;
        assert new JoinPolicy(true).failed(false) == STOP;
        JoinPolicy manual = new JoinPolicy(false);
        assert manual.failed(true) == REDISCOVER;
        assert manual.failed(true) == REDISCOVER;
        assert manual.failed(true) == STOP;
        System.out.println("PASS: delayed peer, transient failure, bounded retries, auto fallback, manual stop");
    }
}
