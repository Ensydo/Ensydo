package com.ensydo.nativeapp

import android.media.AudioFormat
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import java.io.File
import java.nio.ByteOrder
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * A recording's waveform and length (the web's `audioPreview` and `peaks`): decoded with the
 * platform's codecs, keeping only the loudest sample of each small stretch, so a long file costs
 * no more memory than a short one. Blocking: off the main thread.
 */
// @feature:attachments.viewer
object AudioWave {
    /** Waveform bars (the web's `BARS`). */
    const val BARS = 48

    /** Samples one loudest value is kept of. */
    private const val STRETCH = 2048
    private const val WAIT_US = 10_000L

    /** A file that gives nothing back for this long is given up on. */
    private const val STALLED_MS = 5_000L

    /** [file]'s waveform and length; only the length when it can't be decoded; null when neither. */
    fun of(file: File): Preview? {
        val extractor = MediaExtractor()
        try {
            extractor.setDataSource(file.path)
            val track = (0 until extractor.trackCount).firstOrNull {
                extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true
            } ?: return null
            val format = extractor.getTrackFormat(track)
            val duration = if (format.containsKey(MediaFormat.KEY_DURATION)) format.getLong(MediaFormat.KEY_DURATION) / 1000 else null
            extractor.selectTrack(track)
            val peaks = runCatching { peaks(decode(extractor, format), BARS) }.getOrNull()?.takeIf { it.isNotEmpty() }
            if (peaks == null && duration == null) return null
            return Preview(duration = duration, peaks = peaks)
        } finally {
            extractor.release()
        }
    }

    /** The loudest sample of each [STRETCH] of the track, 0 to 1. */
    private fun decode(extractor: MediaExtractor, format: MediaFormat): FloatArray {
        val codec = MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME)!!)
        try {
            codec.configure(format, null, null, 0)
            codec.start()
            var out = FloatArray(1024)
            var size = 0
            var top = 0f
            var seen = 0
            fun add(v: Float) {
                if (v > top) top = v
                if (++seen < STRETCH) return
                if (size == out.size) out = out.copyOf(size * 2)
                out[size++] = top
                top = 0f
                seen = 0
            }
            var float = false
            var fed = false
            val info = MediaCodec.BufferInfo()
            var moved = System.nanoTime()
            while (true) {
                if (!fed) {
                    val i = codec.dequeueInputBuffer(WAIT_US)
                    if (i >= 0) {
                        val n = extractor.readSampleData(codec.getInputBuffer(i)!!, 0)
                        if (n < 0) {
                            codec.queueInputBuffer(i, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                            fed = true
                        } else {
                            codec.queueInputBuffer(i, 0, n, extractor.sampleTime, 0)
                            extractor.advance()
                        }
                    }
                }
                val o = codec.dequeueOutputBuffer(info, WAIT_US)
                if (o == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    val f = codec.outputFormat
                    float = f.containsKey(MediaFormat.KEY_PCM_ENCODING) && f.getInteger(MediaFormat.KEY_PCM_ENCODING) == AudioFormat.ENCODING_PCM_FLOAT
                } else if (o >= 0) {
                    moved = System.nanoTime()
                    val buffer = codec.getOutputBuffer(o)!!.order(ByteOrder.nativeOrder())
                    buffer.position(info.offset).limit(info.offset + info.size)
                    if (float) {
                        val s = buffer.asFloatBuffer()
                        while (s.hasRemaining()) add(abs(s.get()))
                    } else {
                        val s = buffer.asShortBuffer()
                        while (s.hasRemaining()) add(abs(s.get() / 32768f))
                    }
                    codec.releaseOutputBuffer(o, false)
                    if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) break
                }
                check((System.nanoTime() - moved) / 1_000_000 < STALLED_MS) { "stalled" }
            }
            if (seen > 0) {
                if (size == out.size) out = out.copyOf(size + 1)
                out[size++] = top
            }
            return out.copyOf(size)
        } finally {
            codec.release()
        }
    }

    /** [n] bars from 0 to 1 (the loudest 1), each the peak of its stretch of [samples]; empty without samples. */
    fun peaks(samples: FloatArray, n: Int): List<Float> {
        if (samples.isEmpty()) return emptyList()
        val per = samples.size.toDouble() / n
        val out = FloatArray(n) { i ->
            // Fewer samples than bars: each bar takes the one under it.
            val from = (i * per).toInt()
            val to = max(from + 1, ((i + 1) * per).toInt()).coerceAtMost(samples.size)
            var top = 0f
            for (j in from until to) top = max(top, abs(samples[j]))
            top
        }
        val top = out.max()
        return out.map { if (top > 0f) (it / top * 100).roundToInt() / 100f else 0f }
    }
}
