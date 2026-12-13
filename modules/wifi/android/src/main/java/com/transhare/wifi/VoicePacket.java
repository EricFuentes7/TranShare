package com.transhare.wifi;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.Arrays;

final class VoicePacket {
    static final byte REDUNDANT = -30;

    static byte[] protect(byte[] current, byte[] previous) {
        if (previous == null || current.length + previous.length + 3 > 1024) return current;
        return ByteBuffer.allocate(3 + current.length + previous.length)
                .put(REDUNDANT).putShort((short) previous.length).put(previous).put(current).array();
    }

    static byte[][] unpack(byte[] data, int length) {
        if (length < 10 || length > 1024 || length > data.length) return new byte[0][];
        if (data[0] != REDUNDANT) return new byte[][] {Arrays.copyOf(data, length)};
        int split = 3 + ByteBuffer.wrap(data).getShort(1);
        if (split < 13 || split > length - 10) return new byte[0][];
        return new byte[][] {Arrays.copyOfRange(data, 3, split), Arrays.copyOfRange(data, split, length)};
    }

    // Smooth gain between 20 ms frames, leaving quiet background noise alone.
    static final class Leveler {
        private int gain = 100;
        void apply(byte[] pcm) {
            ByteBuffer samples = ByteBuffer.wrap(pcm).order(ByteOrder.LITTLE_ENDIAN);
            int peak = 0;
            while (samples.remaining() >= 2) peak = Math.max(peak, Math.abs((int) samples.getShort()));
            int target = peak < 600 ? 100 : Math.min(175, Math.max(100, 1800000 / peak));
            gain = target < gain ? target : Math.min(target, gain + 4);
            amplify(pcm, gain);
        }
    }

    static void amplify(byte[] pcm, int percent) {
        if (percent == 100) return;
        ByteBuffer samples = ByteBuffer.wrap(pcm).order(ByteOrder.LITTLE_ENDIAN);
        for (int i = 0; i + 1 < pcm.length; i += 2) {
            int value = samples.getShort(i) * percent / 100;
            // Soft knee above 85% of full scale keeps loud consonants from clipping.
            int excess = Math.abs(value) - 28000;
            if (excess > 0) value = Integer.signum(value) * (28000 + 4767 * excess / (4767 + excess));
            samples.putShort(i, (short) value);
        }
    }
}
