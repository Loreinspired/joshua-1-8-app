package com.loreinspired.joshua18

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import org.json.JSONObject
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sqrt

object VoicePrintProfile {
    private const val PREFS = "joshua18_voiceprint"
    private const val SAMPLE_RATE = 16000

    private fun goertzelPower(buf: ShortArray, count: Int, targetHz: Double): Double {
        if (count <= 0) return 0.0
        val k = (0.5 + (count * targetHz) / SAMPLE_RATE).toInt()
        val omega = (2.0 * PI * k) / count
        val coeff = 2.0 * cos(omega)
        var q0: Double
        var q1 = 0.0
        var q2 = 0.0
        for (i in 0 until count) {
            val s = buf[i] / 32768.0
            q0 = coeff * q1 - q2 + s
            q2 = q1
            q1 = q0
        }
        return q1 * q1 + q2 * q2 - q1 * q2 * coeff
    }

    private fun extractFeatures(buf: ShortArray, count: Int): Triple<Int, Float, Float> {
        var sumSq = 0.0
        var crossings = 0
        var prev = buf[0]
        for (i in 0 until count) {
            val v = buf[i] / 32768.0
            sumSq += v * v
            if ((buf[i] >= 0 && prev < 0) || (buf[i] < 0 && prev >= 0)) {
                crossings++
            }
            prev = buf[i]
        }
        val rms = sqrt(sumSq / count)
        val level = (rms * 320.0).toInt().coerceIn(0, 100)
        val zcr = (crossings.toFloat() * SAMPLE_RATE) / count

        val lowEnergy = goertzelPower(buf, count, 150.0) +
            goertzelPower(buf, count, 240.0) +
            goertzelPower(buf, count, 350.0)
        val highEnergy = goertzelPower(buf, count, 1800.0) +
            goertzelPower(buf, count, 3000.0) + 1e-9
        val ratio = (lowEnergy / (lowEnergy + highEnergy)).toFloat().coerceIn(0f, 1f)
        return Triple(level, zcr, ratio)
    }

    fun getProfileJson(context: Context): String {
        val sp = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        return JSONObject().apply {
            put("calibrated", sp.getBoolean("calibrated", false))
            put("noiseFloor", sp.getFloat("noise_floor", 6f).toDouble())
            put("voiceRmsMean", sp.getFloat("voice_rms_mean", 24f).toDouble())
            put("zcrMean", sp.getFloat("zcr_mean", 0f).toDouble())
            put("lowBandMean", sp.getFloat("low_band_mean", 0f).toDouble())
        }.toString()
    }

    fun clearProfile(context: Context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().apply()
    }

    fun isMyVoice(context: Context, buf: ShortArray, count: Int, sensitivity: Int): Pair<Boolean, Int> {
        if (count <= 64) return Pair(false, 0)
        val (level, zcr, lowRatio) = extractFeatures(buf, count)
        val sp = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (!sp.getBoolean("calibrated", false)) {
            return Pair(level >= sensitivity, level)
        }
        val noiseFloor = sp.getFloat("noise_floor", 6f)
        val minLevel = maxOf(sensitivity.toFloat(), noiseFloor * 1.45f)
        if (level < minLevel) return Pair(false, level)

        val zcrMean = sp.getFloat("zcr_mean", 1200f)
        val zcrTol = sp.getFloat("zcr_tol", 900f).coerceAtLeast(650f)
        val lowMean = sp.getFloat("low_band_mean", 0.65f)
        val lowTol = sp.getFloat("low_band_tol", 0.30f).coerceAtLeast(0.24f)

        val zcrOk = abs(zcr - zcrMean) <= zcrTol
        val bandOk = abs(lowRatio - lowMean) <= lowTol
        return Pair(zcrOk && bandOk, level)
    }

    @SuppressLint("MissingPermission")
    fun runCalibration(
        context: Context,
        onProgress: (Int, String) -> Unit,
        onDone: (Boolean, String) -> Unit
    ) {
        Thread {
            var rec: AudioRecord? = null
            var aec: AcousticEchoCanceler? = null
            try {
                val minBuf = AudioRecord.getMinBufferSize(
                    SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT
                )
                if (minBuf <= 0) {
                    onDone(false, "Microphone buffer unavailable on this phone.")
                    return@Thread
                }
                rec = AudioRecord(
                    MediaRecorder.AudioSource.VOICE_COMMUNICATION,
                    SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                    minBuf * 2
                )
                try {
                    if (AcousticEchoCanceler.isAvailable()) {
                        aec = AcousticEchoCanceler.create(rec.audioSessionId)?.apply { enabled = true }
                    }
                } catch (_: Exception) {}

                rec.startRecording()
                val buf = ShortArray(minBuf)

                val noiseLevels = mutableListOf<Float>()
                val voiceLevels = mutableListOf<Float>()
                val voiceZcrs = mutableListOf<Float>()
                val voiceBands = mutableListOf<Float>()

                val startMs = System.currentTimeMillis()
                val totalMs = 15000L

                while (true) {
                    val elapsed = System.currentTimeMillis() - startMs
                    if (elapsed >= totalMs) break
                    val pct = ((elapsed * 100L) / totalMs).toInt().coerceIn(0, 99)
                    val read = rec.read(buf, 0, buf.size)
                    if (read > 64) {
                        val (lvl, zcr, ratio) = extractFeatures(buf, read)
                        if (elapsed < 3000L) {
                            noiseLevels.add(lvl.toFloat())
                            onProgress(pct, "Step 1/2: Stay quiet (learning room background)...")
                        } else {
                            onProgress(pct, "Step 2/2: Pray in tongues or speak naturally aloud...")
                            if (lvl >= 10) {
                                voiceLevels.add(lvl.toFloat())
                                voiceZcrs.add(zcr)
                                voiceBands.add(ratio)
                            }
                        }
                    }
                }

                if (voiceLevels.size < 6) {
                    onDone(false, "Could not hear enough of your voice. Hold the phone slightly closer and try again.")
                    return@Thread
                }

                val noiseAvg = if (noiseLevels.isNotEmpty()) noiseLevels.average().toFloat() else 5f
                val voiceAvg = voiceLevels.average().toFloat()
                val zcrMean = voiceZcrs.average().toFloat()
                val zcrStd = sqrt(voiceZcrs.map { (it - zcrMean) * (it - zcrMean) }.average()).toFloat()
                val bandMean = voiceBands.average().toFloat()
                val bandStd = sqrt(voiceBands.map { (it - bandMean) * (it - bandMean) }.average()).toFloat()

                context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                    .putBoolean("calibrated", true)
                    .putFloat("noise_floor", noiseAvg)
                    .putFloat("voice_rms_mean", voiceAvg)
                    .putFloat("zcr_mean", zcrMean)
                    .putFloat("zcr_tol", (zcrStd * 2.6f).coerceIn(650f, 1800f))
                    .putFloat("low_band_mean", bandMean)
                    .putFloat("low_band_tol", (bandStd * 2.8f).coerceIn(0.22f, 0.45f))
                    .apply()

                onProgress(100, "Voice profile saved!")
                onDone(true, "My Voice calibrated. Prayer Guard will now focus on your voice and filter background noise.")
            } catch (e: Exception) {
                onDone(false, e.message ?: "Calibration failed.")
            } finally {
                try { aec?.release() } catch (_: Exception) {}
                try { rec?.stop() } catch (_: Exception) {}
                try { rec?.release() } catch (_: Exception) {}
            }
        }.start()
    }
}
