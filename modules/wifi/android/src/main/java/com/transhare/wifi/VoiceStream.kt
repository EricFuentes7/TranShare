package com.transhare.wifi

import android.annotation.SuppressLint
import android.media.*
import android.os.Process
import android.os.SystemClock
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

// Each datagram carries two 20 ms mono Opus frames. No recordings or retransmissions.
internal class VoiceStream(
  private val redundant: Boolean,
  private val transmit: (ByteArray) -> Unit,
  private val event: (Map<String, Any>) -> Unit
) {
  @Volatile var volume = 100

  private fun report(message: String) = event(mapOf("type" to "voiceError", "message" to message))
  private var speaker = 0L
  private var speakerName = ""
  private fun receiving(active: Boolean) = event(mapOf("type" to "receiving", "active" to active, "alias" to speakerName))

  private val capture = Executors.newSingleThreadExecutor()
  private val playback = Executors.newSingleThreadExecutor()
  private var inbox = ArrayBlockingQueue<ByteArray>(5)
  @Volatile private var channel = -1
  @Volatile private var generation = 0
  @Volatile private var talking = false
  private var sequence = 0
  private var lastSequence = 0
  private var playing = false

  @Synchronized fun tune(next: Int) {
    if (channel == next) return
    channel = next
    reset()
  }

  private fun reset() {
    if (playing) receiving(false)
    generation++
    talking = false
    playing = false
    inbox = ArrayBlockingQueue(5)
  }

  @Synchronized fun talk(pressed: Boolean) {
    if (pressed == talking) return
    if (pressed) check(channel >= 0) { "El otro móvil no está en este canal." }
    reset()
    if (!pressed) return
    talking = true
    val token = generation
    val selected = channel
    capture.execute {
      if (token != generation) return@execute
      try {
        record(token, selected)
      } catch (e: Exception) {
        synchronized(this) {
          if (generation == token) {
            reset()
            report("No se pudo transmitir. Revisa el micrófono y la conexión.")
          }
        }
      }
    }
  }

  @Synchronized fun receive(bytes: ByteArray, size: Int, source: Long = 0L, alias: String = "") {
    if (talking || channel < 0) return
    if (source != speaker) {
      reset()
      lastSequence = 0
      speaker = source
      speakerName = alias
    }
    for (frame in VoicePacket.unpack(bytes, size)) enqueue(frame)
  }

  private fun enqueue(bytes: ByteArray) {
    if (bytes[0] != MAGIC || bytes[1].toInt() != channel) return
    val header = ByteBuffer.wrap(bytes)
    val seq = header.getInt(2)
    val length = header.getShort(6).toInt()
    if (seq <= lastSequence || length !in 1..(bytes.size - 9)) return
    lastSequence = seq
    if (inbox.remainingCapacity() == 0) inbox.poll()
    inbox.offer(bytes)
    if (playing) return
    playing = true
    val token = generation
    val packets = inbox
    playback.execute {
      try {
        play(token, packets)
      } catch (e: Exception) {
        if (token == generation) report("No se pudo reproducir la voz.")
      } finally {
        synchronized(this) {
          if (token == generation) {
            playing = false
            receiving(false)
          }
        }
      }
    }
  }

  @Synchronized fun close() {
    channel = -1
    reset()
    capture.shutdown()
    playback.shutdown()
  }

  @SuppressLint("MissingPermission")
  private fun record(token: Int, selected: Int) {
    Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO)
    val min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, PCM)
    val mic = AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION, RATE,
      AudioFormat.CHANNEL_IN_MONO, PCM, maxOf(min, FRAME * 4))
    try {
      val format = MediaFormat.createAudioFormat(MIME, RATE, 1)
      format.setInteger(MediaFormat.KEY_BIT_RATE, 16000)
      val encoder = MediaCodec.createEncoderByType(MIME)
      try {
        encoder.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        encoder.start()
        if (token != generation) return
        mic.startRecording()
        check(mic.recordingState == AudioRecord.RECORDSTATE_RECORDING)
        val pcm = ByteArray(FRAME)
        var first: ByteArray? = null
        var backup: ByteArray? = null
        val level = VoicePacket.Leveler()
        var pts = 0L
        while (generation == token) {
          var offset = 0
          while (offset < FRAME && generation == token) {
            val count = mic.read(pcm, offset, FRAME - offset)
            check(count > 0)
            offset += count
          }
          if (generation != token) break
          level.apply(pcm)
          process(encoder, pcm, pts) { frame ->
            val previous = first
            if (previous == null) {
              first = frame
            } else {
              first = null
              val data = ByteBuffer.allocate(8 + previous.size + frame.size)
                .put(MAGIC).put(selected.toByte()).putInt(++sequence)
                .putShort(previous.size.toShort()).put(previous).put(frame).array()
              if (generation == token && data.size <= 1024) {
                transmit(VoicePacket.protect(data, backup))
                if (redundant) backup = data
              }
            }
          }
          pts += 20000L
        }
      } finally {
        encoder.release()
      }
    } finally {
      mic.release()
    }
  }

  private fun play(token: Int, packets: ArrayBlockingQueue<ByteArray>) {
    Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO)
    val format = MediaFormat.createAudioFormat(MIME, RATE, 1)
    val head = ByteBuffer.allocate(19).order(ByteOrder.LITTLE_ENDIAN)
    head.put("OpusHead".toByteArray()).put(1).put(1).putShort(0).putInt(RATE).putShort(0).put(0)
    format.setByteBuffer("csd-0", ByteBuffer.wrap(head.array()))
    format.setByteBuffer("csd-1", ByteBuffer.allocate(8))
    format.setByteBuffer("csd-2", ByteBuffer.allocate(8))
    val decoder = MediaCodec.createDecoderByType(MIME)
    try {
      decoder.configure(format, null, null, 0)
      decoder.start()
      val track = AudioTrack.Builder()
        .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
          .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
        .setAudioFormat(AudioFormat.Builder().setSampleRate(RATE).setEncoding(PCM)
          .setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
        .setBufferSizeInBytes(maxOf(FRAME * 3, AudioTrack.getMinBufferSize(RATE, AudioFormat.CHANNEL_OUT_MONO, PCM)))
        .build()
      try {
        var pts = 0L
        if (redundant) Thread.sleep(55)
        var last = SystemClock.elapsedRealtime()
        while (token == generation && SystemClock.elapsedRealtime() - last < 320) {
          val data = packets.poll(20, TimeUnit.MILLISECONDS) ?: continue
          if (token != generation) break
          last = SystemClock.elapsedRealtime()
          val split = 8 + ByteBuffer.wrap(data).getShort(6).toInt()
          for (frame in listOf(data.copyOfRange(8, split), data.copyOfRange(split, data.size))) {
            process(decoder, frame, pts) { pcm ->
              if (token == generation) {
                if (track.playState != AudioTrack.PLAYSTATE_PLAYING) {
                  track.play()
                  synchronized(this) {
                    if (generation == token) receiving(true)
                  }
                }
                VoicePacket.amplify(pcm, volume)
                check(track.write(pcm, 0, pcm.size) == pcm.size)
              }
            }
            pts += 20000L
          }
        }
      } finally {
        track.release()
      }
    } finally {
      decoder.release()
    }
  }

  private fun process(codec: MediaCodec, bytes: ByteArray, pts: Long, consume: (ByteArray) -> Unit) {
    val index = codec.dequeueInputBuffer(10000)
    if (index >= 0) {
      checkNotNull(codec.getInputBuffer(index)).put(bytes)
      codec.queueInputBuffer(index, 0, bytes.size, pts, 0)
    }
    val info = MediaCodec.BufferInfo()
    while (true) {
      val output = codec.dequeueOutputBuffer(info, 3000)
      if (output == MediaCodec.INFO_TRY_AGAIN_LATER) return
      if (output < 0) continue
      try {
        if (info.size > 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) {
          val frame = ByteArray(info.size)
          checkNotNull(codec.getOutputBuffer(output)).get(frame)
          consume(frame)
        }
      } finally {
        codec.releaseOutputBuffer(output, false)
      }
    }
  }

  companion object {
    fun isVoice(value: Byte) = value == MAGIC || value == VoicePacket.REDUNDANT
    const val MAGIC: Byte = -31
    private const val RATE = 48000
    private const val FRAME = 1920
    private const val PCM = AudioFormat.ENCODING_PCM_16BIT
    private const val MIME = MediaFormat.MIMETYPE_AUDIO_OPUS
  }
}
