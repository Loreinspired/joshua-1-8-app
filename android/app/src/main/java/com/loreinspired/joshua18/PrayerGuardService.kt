package com.loreinspired.joshua18

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.ToneGenerator
import android.media.audiofx.AcousticEchoCanceler
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.speech.tts.TextToSpeech
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.util.Locale

class PrayerGuardService : Service(), TextToSpeech.OnInitListener {

    companion object {
        const val CHANNEL_ID = "joshua18_prayer_guard"
        const val NOTIF_ID = 108
        const val ACTION_START = "com.loreinspired.joshua18.PRAY_START"
        const val ACTION_STOP = "com.loreinspired.joshua18.PRAY_STOP"
        const val ACTION_PAUSE = "com.loreinspired.joshua18.PRAY_PAUSE"
        const val ACTION_UPDATE_CFG = "com.loreinspired.joshua18.PRAY_CFG"
        const val ACTION_STATE = "com.loreinspired.joshua18.PRAY_STATE"
        const val EXTRA_JSON = "json"
        private const val TARGET_SEC = 60 * 60
        private const val LAP_SEC = 15 * 60
        @Volatile var isRunning: Boolean = false
    }

    private var mode = "strict"
    private var sensitivity = 18
    private var nudgeSec = 20
    private var resetSec = 45
    private var voicePrompt = true
    private var useMic = true

    @Volatile private var running = false
    @Volatile private var lastLevel = 0
    @Volatile private var voiceMatchedNow = false
    private var elapsedSec = 0
    private var silenceSec = 0
    private var resets = 0
    private var nudges = 0
    private var nudged = false
    private var graceUntilMs = 0L

    // Permanent SQLite session & sway telemetry
    private var sessionId = ""
    private var sessionDate = ""
    private var sessionStartWat = ""
    private var totalPrayedSec = 0
    private var currentFocusSec = 0
    private var longestFocusSec = 0
    private var firstSwaySec = -1
    private val focusSpans = mutableListOf<Int>()
    private var checkpointCounter = 0

    private var wakeLock: PowerManager.WakeLock? = null
    private var workerThread: Thread? = null
    private var micThread: Thread? = null
    private var audioRecord: AudioRecord? = null
    private var echoCanceler: AcousticEchoCanceler? = null
    private var tts: TextToSpeech? = null
    private var ttsReady = false

    override fun onCreate() {
        super.onCreate()
        createChannel()
        tts = TextToSpeech(this, this)
    }

    override fun onInit(status: Int) {
        if (status == TextToSpeech.SUCCESS) {
            tts?.language = Locale.UK
            ttsReady = true
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_START -> {
                applyCfg(intent)
                startGuard()
            }
            ACTION_UPDATE_CFG -> applyCfg(intent)
            ACTION_PAUSE -> {
                val secs = intent.getIntExtra("seconds", 60)
                graceUntilMs = System.currentTimeMillis() + secs * 1000L
            }
            ACTION_STOP -> stopGuard(false)
        }
        return START_NOT_STICKY
    }

    private fun applyCfg(intent: Intent) {
        mode = intent.getStringExtra("mode") ?: mode
        sensitivity = intent.getIntExtra("sensitivity", sensitivity)
        nudgeSec = intent.getIntExtra("nudgeSec", nudgeSec).coerceIn(10, 60)
        resetSec = intent.getIntExtra("resetSec", resetSec).coerceIn(20, 120)
        voicePrompt = intent.getBooleanExtra("voicePrompt", voicePrompt)
        useMic = intent.getBooleanExtra("useMic", useMic)
    }

    private fun checkpointToDb() {
        if (sessionId.isEmpty() || totalPrayedSec <= 0) return
        try {
            val allSpans = if (currentFocusSec > 0) focusSpans + currentFocusSec else focusSpans.toList()
            val avgFocus = if (allSpans.isNotEmpty()) allSpans.average().toInt() else totalPrayedSec
            val best = maxOf(longestFocusSec, currentFocusSec)
            val calibrated = getSharedPreferences("joshua18_voiceprint", Context.MODE_PRIVATE)
                .getBoolean("calibrated", false)
            Joshua18LedgerDb.get(this).upsertPrayerSession(
                id = sessionId,
                date = sessionDate,
                startWat = sessionStartWat,
                endWat = Joshua18LedgerDb.watTime(),
                durationSec = totalPrayedSec,
                mode = mode,
                longestFocusSec = best,
                firstSwaySec = firstSwaySec,
                avgFocusSec = avgFocus,
                nudges = nudges,
                resets = resets,
                voiceMatched = calibrated,
                focusSpans = allSpans.joinToString(",")
            )
        } catch (_: Exception) {}
    }

    private fun recordSway() {
        nudges += 1
        if (firstSwaySec < 0 && totalPrayedSec > 0) {
            firstSwaySec = currentFocusSec.coerceAtLeast(1)
        }
        if (currentFocusSec > 0) {
            focusSpans.add(currentFocusSec)
            if (currentFocusSec > longestFocusSec) longestFocusSec = currentFocusSec
            currentFocusSec = 0
        }
        checkpointToDb()
    }

    private fun startGuard() {
        if (running) return
        running = true
        isRunning = true
        elapsedSec = 0
        silenceSec = 0
        resets = 0
        nudges = 0
        nudged = false
        graceUntilMs = 0L

        sessionId = "pray_${System.currentTimeMillis()}"
        sessionDate = Joshua18LedgerDb.watDate(0)
        sessionStartWat = Joshua18LedgerDb.watTime()
        totalPrayedSec = 0
        currentFocusSec = 0
        longestFocusSec = 0
        firstSwaySec = -1
        focusSpans.clear()
        checkpointCounter = 0

        val notif = buildNotification("Prayer Guard active", "Listening on-device (00:00)")
        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
        } else 0
        ServiceCompat.startForeground(this, NOTIF_ID, notif, type)

        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Joshua18::PrayerGuard").apply {
            acquire(90 * 60 * 1000L)
        }

        if (useMic && ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
            == PackageManager.PERMISSION_GRANTED
        ) {
            startMicLoop()
        }

        workerThread = Thread {
            while (running) {
                try {
                    Thread.sleep(1000)
                } catch (_: InterruptedException) {
                    break
                }
                if (!running) break
                stepSecond()
            }
        }.also { it.start() }
    }

    @SuppressLint("MissingPermission")
    private fun startMicLoop() {
        val sampleRate = 16000
        val minBuf = AudioRecord.getMinBufferSize(
            sampleRate,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT
        )
        if (minBuf <= 0) return

        micThread = Thread {
            try {
                val rec = AudioRecord(
                    MediaRecorder.AudioSource.VOICE_COMMUNICATION,
                    sampleRate,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                    minBuf * 2
                )
                audioRecord = rec
                try {
                    if (AcousticEchoCanceler.isAvailable()) {
                        echoCanceler = AcousticEchoCanceler.create(rec.audioSessionId)?.apply {
                            enabled = true
                        }
                    }
                } catch (_: Exception) {}
                rec.startRecording()
                val buf = ShortArray(minBuf)
                while (running) {
                    val read = rec.read(buf, 0, buf.size)
                    if (read > 0) {
                        val (matched, lvl) = VoicePrintProfile.isMyVoice(this, buf, read, sensitivity)
                        lastLevel = lvl
                        voiceMatchedNow = matched
                    }
                }
            } catch (_: Exception) {
                lastLevel = 0
                voiceMatchedNow = false
            } finally {
                try { echoCanceler?.release() } catch (_: Exception) {}
                echoCanceler = null
                try { audioRecord?.stop() } catch (_: Exception) {}
                try { audioRecord?.release() } catch (_: Exception) {}
                audioRecord = null
            }
        }.also { it.start() }
    }

    private fun stepSecond() {
        var status = "Listening..."
        var ringClass = "speaking"

        val now = System.currentTimeMillis()
        if (now < graceUntilMs) {
            val left = ((graceUntilMs - now) / 1000L).toInt()
            status = "Grace pause (${left}s left)"
            ringClass = ""
        } else if (useMic && audioRecord != null) {
            val speaking = voiceMatchedNow
            if (speaking) {
                silenceSec = 0
                nudged = false
                elapsedSec += 1
                totalPrayedSec += 1
                currentFocusSec += 1
                if (currentFocusSec > longestFocusSec) longestFocusSec = currentFocusSec
                status = "Hearing your voice. Keep praying."
                ringClass = "speaking"
            } else {
                silenceSec += 1
                if (mode == "grace") {
                    if (silenceSec >= nudgeSec && !nudged) {
                        nudged = true
                        recordSway()
                        nudge("Keep praying in the Spirit.")
                    }
                    if (silenceSec >= 30) {
                        status = "Paused on silence. Speak to resume."
                        ringClass = "warning"
                    } else {
                        elapsedSec += 1
                        totalPrayedSec += 1
                        status = "Quiet (${silenceSec}s)"
                        ringClass = if (silenceSec >= nudgeSec) "warning" else ""
                    }
                } else {
                    elapsedSec += 1
                    totalPrayedSec += 1
                    if (silenceSec >= nudgeSec && !nudged) {
                        nudged = true
                        recordSway()
                        nudge("Keep praying in the Spirit.")
                    }
                    status = if (silenceSec >= nudgeSec) {
                        "Silence ${silenceSec}s / ${resetSec}s"
                    } else {
                        "Listening (${silenceSec}s quiet)"
                    }
                    ringClass = if (silenceSec >= nudgeSec) "warning" else ""
                    if (silenceSec >= resetSec) {
                        resets += 1
                        silenceSec = 0
                        nudged = false
                        vibrate(longArrayOf(0, 300, 120, 300, 120, 450))
                        beep()
                        if (mode == "strict") {
                            elapsedSec = 0
                            status = "Clock reset to 00:00. Rise and pray."
                            speak("Silence detected. Clock reset to zero. Rise and pray.")
                        } else {
                            val lapBase = (elapsedSec / LAP_SEC) * LAP_SEC
                            elapsedSec = lapBase
                            status = "Lap reset to ${fmt(lapBase)}. Keep going."
                            speak("Current lap reset. Begin again in the Spirit.")
                        }
                        checkpointToDb()
                        ringClass = "reset-flash"
                    }
                }
            }
        } else {
            elapsedSec += 1
            totalPrayedSec += 1
            currentFocusSec += 1
            if (currentFocusSec > longestFocusSec) longestFocusSec = currentFocusSec
            status = "Manual prayer timer running"
            ringClass = "speaking"
        }

        // Permanent auto-checkpoint every 10 seconds so ZERO prayer time is ever lost!
        checkpointCounter += 1
        if (checkpointCounter >= 10) {
            checkpointCounter = 0
            checkpointToDb()
        }

        if (elapsedSec >= TARGET_SEC) {
            vibrate(longArrayOf(0, 250, 120, 250, 120, 500))
            beep()
            speak("One full hour of prayer completed. Well done.")
            broadcastState("60-minute goal completed!", ringClass, true)
            stopGuard(true)
            return
        }

        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(NOTIF_ID, buildNotification("Prayer Guard: ${fmt(elapsedSec)} / 60:00", status))
        broadcastState(status, ringClass, false)
    }

    private fun broadcastState(status: String, ringClass: String, completed: Boolean) {
        val calibrated = getSharedPreferences("joshua18_voiceprint", Context.MODE_PRIVATE)
            .getBoolean("calibrated", false)
        val json = JSONObject().apply {
            put("running", running)
            put("elapsedSec", elapsedSec)
            put("totalPrayedSec", totalPrayedSec)
            put("level", lastLevel)
            put("resets", resets)
            put("nudges", nudges)
            put("currentFocusSec", currentFocusSec)
            put("longestFocusSec", longestFocusSec)
            put("firstSwaySec", firstSwaySec)
            put("voiceMatched", voiceMatchedNow)
            put("calibrated", calibrated)
            put("status", status)
            put("ringClass", ringClass)
            put("completed", completed)
        }.toString()
        sendBroadcast(Intent(ACTION_STATE).apply {
            setPackage(packageName)
            putExtra(EXTRA_JSON, json)
        })
    }

    private fun nudge(prompt: String) {
        vibrate(longArrayOf(0, 220, 100, 220))
        beep()
        speak(prompt)
    }

    private fun vibrate(pattern: LongArray) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vm = getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager
                vm.defaultVibrator.vibrate(VibrationEffect.createWaveform(pattern, -1))
            } else {
                @Suppress("DEPRECATION")
                val v = getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    v.vibrate(VibrationEffect.createWaveform(pattern, -1))
                } else {
                    @Suppress("DEPRECATION")
                    v.vibrate(pattern, -1)
                }
            }
        } catch (_: Exception) {}
    }

    private fun beep() {
        try {
            val tg = ToneGenerator(AudioManager.STREAM_NOTIFICATION, 75)
            tg.startTone(ToneGenerator.TONE_PROP_BEEP, 220)
        } catch (_: Exception) {}
    }

    private fun speak(text: String) {
        if (!voicePrompt || !ttsReady) return
        try {
            tts?.speak(text, TextToSpeech.QUEUE_FLUSH, null, "nudge")
        } catch (_: Exception) {}
    }

    private fun fmt(sec: Int): String {
        val m = sec / 60
        val s = sec % 60
        return String.format(Locale.US, "%02d:%02d", m, s)
    }

    private fun buildNotification(title: String, body: String): Notification {
        val openIntent = PendingIntent.getActivity(
            this, 0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val pauseIntent = PendingIntent.getService(
            this, 1,
            Intent(this, PrayerGuardService::class.java).apply {
                action = ACTION_PAUSE
                putExtra("seconds", 60)
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val stopIntent = PendingIntent.getService(
            this, 2,
            Intent(this, PrayerGuardService::class.java).apply { action = ACTION_STOP },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle(title)
            .setContentText(body)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(openIntent)
            .addAction(0, "Pause 60s", pauseIntent)
            .addAction(0, "Save & Stop", stopIntent)
            .build()
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(
                CHANNEL_ID,
                "Prayer Guard",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Live screen-off praying in tongues timer and voiceprint nudge"
            }
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.createNotificationChannel(ch)
        }
    }

    private fun stopGuard(completed: Boolean) {
        if (!running && !isRunning) return
        running = false
        isRunning = false
        checkpointToDb()
        CloudLedgerSync.syncAsync(this)
        workerThread?.interrupt()
        workerThread = null
        micThread?.interrupt()
        micThread = null
        try {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        } catch (_: Exception) {}
        wakeLock = null
        broadcastState(if (completed) "60-minute goal saved!" else "Session saved to Ledger.", "", completed)
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        running = false
        isRunning = false
        checkpointToDb()
        tts?.stop()
        tts?.shutdown()
        super.onDestroy()
    }
}
