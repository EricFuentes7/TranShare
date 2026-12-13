package com.transhare.wifi;

import java.io.Closeable;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

// Bounded flooding. Relays never decode Opus. A 64-packet window also
// admits a late UDP frame after a newer heartbeat on the TCP stream.
final class Mesh implements DirectWire.Listener, Closeable {
    static final int HEADER = 15, MAX_PACKET = HEADER + 1024;
    static final byte HELLO = 1, TEXT = 2, VOICE = 3, HOPS = 6;
    private static final Pattern NAME = Pattern.compile("[\\p{L}\\p{M}\\p{N} ._-]{1,28}");

    interface Events {
        void links(int wifi, int bluetooth, String mode);
        void member(String id, String alias, int channel, int hops);
        void text(String id, String alias, String data);
        void audio(long source, String alias, byte[] data);
        void dropped(boolean bridge);
    }

    private static final class Node {
        long seen;
        int highest;
        long lastSeen;
        String alias;
        int channel;
        int hops;

        boolean accept(int sequence) {
            if (sequence <= 0) return false;
            if (sequence > highest) {
                int shift = sequence - highest;
                seen = shift >= 64 ? 1 : (seen << shift) | 1;
                highest = sequence;
                return true;
            }
            int age = highest - sequence;
            if (age >= 64 || (seen & (1L << age)) != 0) return false;
            seen |= 1L << age;
            return true;
        }
    }

    final long id = UUID.randomUUID().getLeastSignificantBits();
    private final Map<Long, Node> nodes = new HashMap<>();
    private final Set<DirectWire> links = new HashSet<>();
    private final byte[] name;
    private final Events events;
    private int sequence, channel = -1;
    private boolean closed;
    private String mode;
    private long speaker, lastAudio;

    Mesh(String alias, String mode, Events events) {
        this.name = alias.getBytes(StandardCharsets.UTF_8);
        this.mode = mode;
        this.events = events;
    }

    synchronized boolean reachable(long peer) {
        return peer == id || nodes.containsKey(peer);
    }

    @Override public synchronized void ready(DirectWire link) {
        if (closed || (link.bluetooth() && reachable(link.neighbour)) || links.stream().anyMatch(other -> other.neighbour == link.neighbour)) {
            link.close();
            return;
        }
        links.add(link);
        if (!link.bluetooth()) mode = link.mode();
        counts();
        send(HELLO, name);
    }

    private void counts() {
        int ble = 0;
        for (DirectWire link : links) if (link.bluetooth()) ble++;
        events.links(links.size() - ble, ble, mode);
    }

    @Override public synchronized void lost(DirectWire link) {
        if (links.remove(link) && !closed) {
            counts();
            events.dropped(link.bluetooth());
        }
    }

    synchronized void tune(int value) {
        channel = value;
        speaker = 0;
        send(HELLO, name);
    }

    synchronized void send(byte kind, byte[] data) {
        if (closed || data.length > 1024 || data.length == 0) return;
        byte[] packet = ByteBuffer.allocate(HEADER + data.length)
            .put(kind).put(HOPS).putLong(id).putInt(++sequence).put((byte) channel).put(data).array();
        for (DirectWire link : links) link.enqueue(packet);
    }

    synchronized void tick() {
        if (closed) return;
        long now = System.nanoTime();
        long stale = TimeUnit.SECONDS.toNanos(12);
        for (DirectWire link : new ArrayList<>(links)) {
            if (now - link.lastSeen > stale) link.close();
        }
        nodes.entrySet().removeIf(entry -> {
            if (now - entry.getValue().lastSeen <= stale) return false;
            events.member(Long.toHexString(entry.getKey()), "", -1, 0);
            return true;
        });
        send(HELLO, name);
    }

    @Override public synchronized void receive(DirectWire from, byte[] packet) {
        if (closed || !links.contains(from) || packet.length <= HEADER || packet.length > MAX_PACKET) return;
        ByteBuffer b = ByteBuffer.wrap(packet);
        byte kind = b.get(), ttl = b.get();
        long origin = b.getLong();
        int seq = b.getInt(), target = b.get();
        if (origin == id || origin == 0 || ttl < 1 || ttl > HOPS || kind < HELLO || kind > VOICE) return;
        if (target < -1 || target > 2 || (kind == VOICE && target < 0)) return;
        if (ttl == HOPS && origin != from.neighbour) return;
        long now = System.nanoTime();
        if (origin == from.neighbour) from.lastSeen = now;
        byte[] data = Arrays.copyOfRange(packet, HEADER, packet.length);
        Node node = nodes.get(origin);
        String alias = null;
        if (kind == HELLO) {
            alias = new String(data, StandardCharsets.UTF_8);
            if (!NAME.matcher(alias).matches()) return;
            if (node == null) {
                if (nodes.size() >= 64) return;
                node = new Node();
                nodes.put(origin, node);
            }
        }
        if (node == null || !node.accept(seq)) return;
        node.lastSeen = now;
        String source = Long.toHexString(origin);
        if (kind == HELLO) {
            int hops = HOPS - ttl + 1;
            if (!alias.equals(node.alias) || node.channel != target || node.hops != hops) {
                boolean first = node.alias == null;
                node.alias = alias;
                node.channel = target;
                node.hops = hops;
                events.member(source, alias, target, hops);
                if (first) send(HELLO, name);
            }
        } else if (kind == TEXT) {
            events.text(source, node.alias, new String(data, StandardCharsets.UTF_8));
        } else if (target == channel && (speaker == origin || speaker == 0 ||
                now - lastAudio > TimeUnit.MILLISECONDS.toNanos(400))) {
            speaker = origin;
            lastAudio = now;
            events.audio(origin, node.alias, data);
        }
        if (ttl > 1) {
            packet[1]--;
            for (DirectWire link : links) if (link != from) link.enqueue(packet);
        }
    }

    @Override public synchronized void close() {
        closed = true;
        for (DirectWire link : new ArrayList<>(links)) link.close();
        nodes.clear();
    }
}
