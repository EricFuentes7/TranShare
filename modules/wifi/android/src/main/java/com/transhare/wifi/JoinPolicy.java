package com.transhare.wifi;

// Android discovery can report a DNS-SD record before the peer is connectable.
final class JoinPolicy {
    enum Step { WAIT, CONNECT, REDISCOVER, BRIDGE, STOP }
    private final boolean automatic;
    private int retries;

    JoinPolicy(boolean automatic) { this.automatic = automatic; }

    Step check(boolean ownerVisible, boolean lastPoll) {
        if (ownerVisible) return Step.CONNECT;
        return lastPoll ? failed(true) : Step.WAIT;
    }

    Step failed(boolean transientFailure) {
        if (!transientFailure) return Step.STOP;
        if (retries < 2) {
            retries++;
            return Step.REDISCOVER;
        }
        return automatic ? Step.BRIDGE : Step.STOP;
    }

    int attempt() { return retries + 1; }
}
