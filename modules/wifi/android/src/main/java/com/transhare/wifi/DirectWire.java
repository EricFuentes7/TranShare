package com.transhare.wifi;

import java.io.*;
import java.net.*;
import java.util.Arrays;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;

// One bounded writer per neighbour so a slow BLE connection cannot block Wi-Fi.
final class DirectWire implements Closeable {
    interface Listener {
        void ready(DirectWire link);
        void receive(DirectWire link, byte[] packet);
        void lost(DirectWire link);
    }

    private final Closeable connection;
    private final Socket wifi;
    private final DataInputStream in;
    private final DataOutputStream out;
    private final Listener listener;
    private final AtomicBoolean closed = new AtomicBoolean();
    private final ArrayBlockingQueue<byte[]> queue = new ArrayBlockingQueue<>(48);
    private volatile DatagramSocket udp;
    private volatile Thread writer;
    private String mode;
    long neighbour;
    volatile long lastSeen = System.nanoTime();

    DirectWire(Socket socket, Listener listener) throws IOException {
        this(socket, socket.getInputStream(), socket.getOutputStream(), listener);
        socket.setTcpNoDelay(true);
        socket.setSoTimeout(15000);
    }

    DirectWire(Closeable connection, InputStream input, OutputStream output, Listener listener) {
        this.connection = connection;
        this.listener = listener;
        wifi = connection instanceof Socket ? (Socket) connection : null;
        in = new DataInputStream(input);
        out = new DataOutputStream(output);
    }

    boolean bluetooth() { return wifi == null; }
    String mode() { return mode; }

    void run(long local, boolean host, String requested) {
        try {
            out.writeInt(0x54534d34);
            out.writeLong(local);
            out.writeUTF(wifi == null ? "BLE" : requested);
            out.flush();
            if (in.readInt() != 0x54534d34) return;
            neighbour = in.readLong();
            if (neighbour == local || neighbour == 0) return;
            String theirs = in.readUTF();
            mode = wifi == null ? "BLE" : host ? requested : theirs;
            if (wifi != null && !Arrays.asList("UDP", "TCP", "Híbrido").contains(mode)) return;
            if (wifi != null && !mode.equals("TCP")) {
                DatagramSocket d = new DatagramSocket(new InetSocketAddress(wifi.getLocalAddress(), 0));
                udp = d;
                if (closed.get()) { d.close(); return; }
                out.writeInt(d.getLocalPort());
                out.flush();
                d.connect(wifi.getInetAddress(), in.readInt());
            }
            if (closed.get()) return;
            listener.ready(this);
            if (closed.get()) return;
            writer = new Thread(this::writeLoop, "mesh-output");
            writer.start();
            if (udp != null) new Thread(this::udpLoop, "mesh-udp").start();
            while (!closed.get()) {
                int size = in.readUnsignedShort();
                if (size < Mesh.HEADER || size > Mesh.MAX_PACKET) return;
                byte[] packet = new byte[size];
                in.readFully(packet);
                listener.receive(this, packet);
            }
        } catch (IOException | IllegalArgumentException ignored) {
            // The owner handles a disconnected neighbour independently.
        } finally { close(); }
    }

    void enqueue(byte[] packet) {
        if (closed.get()) return;
        if (packet[0] == Mesh.VOICE && queue.size() >= 5) return;
        queue.offer(packet);
    }

    private void writeLoop() {
        try {
            while (!closed.get()) {
                byte[] packet = queue.take();
                boolean datagram = udp != null && (packet[0] == Mesh.VOICE ||
                    (mode.equals("UDP") && packet[0] == Mesh.TEXT));
                if (datagram) {
                    udp.send(new DatagramPacket(packet, packet.length, udp.getRemoteSocketAddress()));
                } else {
                    out.writeShort(packet.length);
                    out.write(packet);
                    out.flush();
                }
            }
        } catch (IOException | InterruptedException ignored) {
            close();
        }
    }

    private void udpLoop() {
        byte[] buffer = new byte[Mesh.MAX_PACKET + 1];
        try {
            while (!closed.get()) {
                DatagramPacket p = new DatagramPacket(buffer, buffer.length);
                udp.receive(p);
                if (p.getLength() >= Mesh.HEADER && p.getLength() <= Mesh.MAX_PACKET &&
                    (buffer[0] == Mesh.VOICE || (mode.equals("UDP") && buffer[0] == Mesh.TEXT))) {
                    listener.receive(this, Arrays.copyOf(buffer, p.getLength()));
                }
            }
        } catch (IOException ignored) { close(); }
    }

    @Override public void close() {
        if (!closed.compareAndSet(false, true)) return;
        if (writer != null) writer.interrupt();
        if (udp != null) udp.close();
        try { connection.close(); } catch (IOException ignored) {}
        listener.lost(this);
    }
}
