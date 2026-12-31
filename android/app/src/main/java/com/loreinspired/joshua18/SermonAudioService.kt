package com.loreinspired.joshua18

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.SharedPreferences
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.PlaybackParams
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.io.File
import java.util.Locale

class SermonAudioService : Service() {

    companion object {
        const val CHANNEL_ID = "joshua18_sermon"
        const val NOTIF_ID = 109
        const val ACTION_PLAY = "com.loreinspired.joshua18.SERMON_PLAY"
        const val ACTION_BT_RESUME = "com.loreinspired.joshua18.SERMON_BT_RESUME"
        const val ACTION_PAUSE = "com.loreinspired.joshua18.SERMON_PAUSE"
        const val ACTION_TOGGLE = "com.loreinspired.joshua18.SERMON_TOGGLE"
        const val ACTION_SEEK = "com.loreinspired.joshua18.SERMON_SEEK"
        const val ACTION_SEEK_BY = "com.loreinspired.joshua18.SERMON_SEEK_BY"
        const val ACTION_SPEED = "com.loreinspired.joshua18.SERMON_SPEED"
        const val ACTION_SET_MODE = "com.loreinspired.joshua18.SERMON_SET_MODE"
        const val ACTION_STOP = "com.loreinspired.joshua18.SERMON_STOP"
        const val ACTION_STATE = "com.loreinspired.joshua18.SERMON_STATE"
        const val EXTRA_JSON = "json"
        const val PREFS_NAME = "joshua18_sermon_prefs"
        const val DEFAULT_SERMON_ID = "prayer-catalyst"
        const val DEFAULT_SERMON_TITLE = "Prayer Catalyst"
        const val DEFAULT_SERMON_URL = "https://github.com/Loreinspired/joshua-1-8-app/releases/download/audio-jan2027/prayer-catalyst.mp3"
    }

    private lateinit var prefs: SharedPreferences
    private val handler = Handler(Looper.getMainLooper())
    private var player: MediaPlayer? = null
    private var wakeLock: PowerManager.WakeLock? = null

    private var currentId: String = ""
    private var currentTitle: String = "NRCC Sermon"
    private var currentSource: String = ""
    private var isPrepared = false
    private var isBuffering = false
    private var currentSpeed = 1.0f
    private var pendingSeekSec = -1
    private var lastSaveMs = 0L
    private var playbackMode = "playlist" // playlist | loop_one | loop_part
    private var partStartSec = 0
    private var partEndSec = 0
    private var playingTicks = 0

    private val ticker = object : Runnable {
        override fun run() {
            val p = player
            if (p != null && isPrepared) {
                val now = System.currentTimeMillis()
                if (p.isPlaying) {
                    playingTicks += 1
                    // Auto-log 1 minute of Word/NRCC every 60 seconds of active playback
                    if (playingTicks >= 120) {
                        playingTicks = 0
                        try {
                            Joshua18LedgerDb.get(this@SermonAudioService).logWordMinutes(
                                Joshua18LedgerDb.watDate(0),
                                Joshua18LedgerDb.watTime(),
                                "NRCC Sermon",
                                currentTitle,
                                1,
                                "Auto"
                            )
                        } catch (_: Exception) {}
                    }
                    // Loop Part / short repeat support
                    if (playbackMode == "loop_part" && partEndSec > partStartSec + 5) {
                        val curSec = p.currentPosition / 1000
                        if (curSec >= partEndSec) {
                            try { p.seekTo(partStartSec * 1000) } catch (_: Exception) {}
                        }
                    }
                    if (now - lastSaveMs >= 3000L) {
                        saveCurrentPos()
                        lastSaveMs = now
                    }
                    updateNotification()
                }
                broadcastState("")
            }
            handler.postDelayed(this, 500L)
        }
    }

    private val becomingNoisyReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) {
                handlePause()
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        playbackMode = prefs.getString("playback_mode", "playlist") ?: "playlist"
        createChannel()
        ContextCompat.registerReceiver(
            this,
            becomingNoisyReceiver,
            IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY),
            ContextCompat.RECEIVER_NOT_EXPORTED
        )
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_PLAY -> {
                val id = intent.getStringExtra("id") ?: currentId
                val title = intent.getStringExtra("title") ?: currentTitle
                val url = intent.getStringExtra("url") ?: currentSource
                val seekSec = intent.getIntExtra("seekSec", -1)
                val speed = intent.getFloatExtra("speed", currentSpeed)
                handlePlayOrResume(id, title, url, seekSec, speed)
            }
            ACTION_BT_RESUME -> {
                val savedId = prefs.getString("last_sermon_id", "") ?: ""
                val savedDate = prefs.getString("last_sermon_date", "") ?: ""
                val todayYmd = SermonSyncManager.watDateString(0)
                val savedPos = if (savedId.isNotBlank()) prefs.getInt("pos_${safeId(savedId)}", 0) else 0
                if (savedId.isNotBlank() && savedDate == todayYmd && savedPos > 3000) {
                    val title = prefs.getString("last_sermon_title", DEFAULT_SERMON_TITLE) ?: DEFAULT_SERMON_TITLE
                    val url = prefs.getString("last_sermon_url", DEFAULT_SERMON_URL) ?: DEFAULT_SERMON_URL
                    val speed = prefs.getFloat("last_sermon_speed", 1.0f)
                    handlePlayOrResume(savedId, title, url, -1, speed)
                } else {
                    val scheduled = SermonSyncManager.findScheduledSermonForDate(
                        SermonSyncManager.getCachedCatalogJson(this),
                        todayYmd,
                        SermonSyncManager.getActiveThemeIds(this)
                    )
                    val id = scheduled?.optString("id", DEFAULT_SERMON_ID)?.ifBlank { DEFAULT_SERMON_ID } ?: DEFAULT_SERMON_ID
                    val title = scheduled?.optString("title", DEFAULT_SERMON_TITLE)?.ifBlank { DEFAULT_SERMON_TITLE } ?: DEFAULT_SERMON_TITLE
                    val url = scheduled?.optString("audioUrl", DEFAULT_SERMON_URL)?.ifBlank { DEFAULT_SERMON_URL } ?: DEFAULT_SERMON_URL
                    val speed = prefs.getFloat("last_sermon_speed", 1.0f)
                    handlePlayOrResume(id, title, url, -1, speed)
                }
            }
            ACTION_PAUSE -> handlePause()
            ACTION_TOGGLE -> {
                val p = player
                if (p != null && isPrepared && p.isPlaying) handlePause()
                else if (currentId.isNotEmpty()) handlePlayOrResume(currentId, currentTitle, currentSource, -1, currentSpeed)
            }
            ACTION_SEEK -> {
                val sec = intent.getIntExtra("sec", 0)
                handleSeekTo(sec)
            }
            ACTION_SEEK_BY -> {
                val delta = intent.getIntExtra("deltaSec", 15)
                val p = player
                if (p != null && isPrepared) {
                    val targetSec = ((p.currentPosition / 1000) + delta).coerceIn(0, (p.duration / 1000).coerceAtLeast(0))
                    handleSeekTo(targetSec)
                }
            }
            ACTION_SPEED -> {
                val sp = intent.getFloatExtra("speed", 1.0f).coerceIn(0.6f, 2.0f)
                currentSpeed = sp
                applySpeed()
                broadcastState("")
            }
            ACTION_SET_MODE -> {
                playbackMode = intent.getStringExtra("mode") ?: "playlist"
                partStartSec = intent.getIntExtra("partStartSec", 0).coerceAtLeast(0)
                partEndSec = intent.getIntExtra("partEndSec", 0).coerceAtLeast(0)
                prefs.edit().putString("playback_mode", playbackMode).apply()
                broadcastState("")
            }
            ACTION_STOP -> handleStop()
        }
        return START_NOT_STICKY
    }

    private fun safeId(id: String): String = id.replace(Regex("[^a-zA-Z0-9_-]"), "")

    private fun saveCurrentPos() {
        val p = player ?: return
        if (!isPrepared || currentId.isEmpty()) return
        try {
            val pos = p.currentPosition
            if (pos >= 0) {
                prefs.edit().putInt("pos_${safeId(currentId)}", pos).apply()
            }
        } catch (_: Exception) {}
    }

    private fun handlePlayOrResume(id: String, title: String, url: String, seekSec: Int, speed: Float) {
        currentSpeed = speed.coerceIn(0.6f, 2.0f)
        prefs.edit()
            .putString("last_sermon_id", id)
            .putString("last_sermon_title", title)
            .putString("last_sermon_url", url)
            .putString("last_sermon_date", SermonSyncManager.watDateString(0))
            .putFloat("last_sermon_speed", currentSpeed)
            .apply()
        startForegroundCompat(title, "Preparing audio...")

        // Same sermon already prepared: NEVER reload, resume from exact paused millisecond!
        val existing = player
        if (existing != null && isPrepared && id == currentId) {
            if (seekSec >= 0) {
                try {
                    existing.seekTo(seekSec * 1000)
                    prefs.edit().putInt("pos_${safeId(currentId)}", seekSec * 1000).apply()
                } catch (_: Exception) {}
            }
            applySpeed()
            if (!existing.isPlaying) {
                existing.start()
            }
            isBuffering = false
            updateNotification()
            broadcastState("")
            handler.removeCallbacks(ticker)
            handler.post(ticker)
            return
        }

        // Switching sermon or fresh start
        saveCurrentPos()
        releasePlayer()

        currentId = id
        currentTitle = title
        currentSource = url
        pendingSeekSec = seekSec
        isPrepared = false
        isBuffering = true

        val localFile = File(File(filesDir, "sermons"), "${safeId(id)}.mp3")
        val dataSource = if (localFile.exists() && localFile.length() > 10240) {
            localFile.absolutePath
        } else {
            url
        }

        if (dataSource.isBlank()) {
            isBuffering = false
            broadcastState("No audio source found for this sermon.")
            return
        }

        acquireWakeLock()
        broadcastState("")

        try {
            player = MediaPlayer().apply {
                setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build()
                )
                setDataSource(dataSource)
                setOnPreparedListener { mp ->
                    isPrepared = true
                    isBuffering = false
                    val durMs = mp.duration
                    val savedMs = prefs.getInt("pos_${safeId(currentId)}", 0)
                    val targetMs = when {
                        pendingSeekSec >= 0 -> pendingSeekSec * 1000
                        savedMs > 3000 && (durMs <= 0 || savedMs < durMs - 5000) -> savedMs
                        else -> 0
                    }
                    pendingSeekSec = -1
                    if (targetMs > 0) {
                        mp.seekTo(targetMs)
                    }
                    applySpeed()
                    mp.start()
                    updateNotification()
                    broadcastState("")
                    handler.removeCallbacks(ticker)
                    handler.post(ticker)
                }
                setOnCompletionListener {
                    prefs.edit().putInt("pos_${safeId(currentId)}", 0).apply()
                    if (playbackMode == "loop_one") {
                        try {
                            it.seekTo(0)
                            it.start()
                        } catch (_: Exception) {}
                        updateNotification()
                        broadcastState("")
                        return@setOnCompletionListener
                    }
                    if (playbackMode == "playlist") {
                        val next = findNextPlayableSermon(currentId)
                        if (next != null) {
                            handlePlayOrResume(next.first, next.second, next.third, 0, currentSpeed)
                            return@setOnCompletionListener
                        }
                    }
                    updateNotification()
                    broadcastState("")
                }
                setOnErrorListener { _, what, extra ->
                    isBuffering = false
                    isPrepared = false
                    broadcastState("Playback error ($what/$extra). Check internet or tap Save Offline.")
                    true
                }
                prepareAsync()
            }
        } catch (e: Exception) {
            isBuffering = false
            broadcastState(e.message ?: "Could not start sermon playback.")
        }
    }

    private fun handlePause() {
        val p = player ?: return
        if (isPrepared && p.isPlaying) {
            saveCurrentPos()
            p.pause()
            updateNotification()
            broadcastState("")
        }
    }

    private fun handleSeekTo(sec: Int) {
        val p = player ?: return
        if (!isPrepared) return
        val ms = (sec * 1000).coerceIn(0, p.duration.coerceAtLeast(0))
        p.seekTo(ms)
        prefs.edit().putInt("pos_${safeId(currentId)}", ms).apply()
        updateNotification()
        broadcastState("")
    }

    private fun applySpeed() {
        val p = player ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && isPrepared) {
            try {
                val params = p.playbackParams ?: PlaybackParams()
                params.speed = currentSpeed
                p.playbackParams = params
            } catch (_: Exception) {}
        }
    }

    private fun handleStop() {
        handler.removeCallbacks(ticker)
        saveCurrentPos()
        releasePlayer()
        releaseWakeLock()
        broadcastState("")
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun releasePlayer() {
        try {
            player?.stop()
        } catch (_: Exception) {}
        try {
            player?.release()
        } catch (_: Exception) {}
        player = null
        isPrepared = false
        isBuffering = false
    }

    private fun acquireWakeLock() {
        if (wakeLock?.isHeld == true) return
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Joshua18::SermonAudio").apply {
            acquire(2 * 60 * 60 * 1000L)
        }
    }

    private fun releaseWakeLock() {
        try {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        } catch (_: Exception) {}
        wakeLock = null
    }

    private fun findNextPlayableSermon(afterId: String): Triple<String, String, String>? {
        return try {
            val raw = SermonSyncManager.getCachedCatalogJson(this)
            if (raw.isBlank()) return null
            val arr = JSONObject(raw).optJSONArray("sermons") ?: return null
            val playable = mutableListOf<Triple<String, String, String>>()
            for (i in 0 until arr.length()) {
                val s = arr.optJSONObject(i) ?: continue
                val id = s.optString("id")
                val url = s.optString("audioUrl", "")
                val local = File(File(filesDir, "sermons"), "${safeId(id)}.mp3")
                if (url.isNotBlank() || (local.exists() && local.length() > 10240L)) {
                    playable.add(Triple(id, s.optString("title", id), url))
                }
            }
            if (playable.isEmpty()) return null
            val activeIds = SermonSyncManager.getActiveThemeIds(this)
            val scoped = if (activeIds.isNotEmpty()) {
                playable.filter { it.first in activeIds }.ifEmpty { playable }
            } else {
                playable
            }
            if (scoped.size == 1) return scoped[0]
            val idx = scoped.indexOfFirst { it.first == afterId }
            val nextIdx = if (idx >= 0) (idx + 1) % scoped.size else 0
            scoped[nextIdx]
        } catch (_: Exception) {
            null
        }
    }

    private fun broadcastState(error: String) {
        val p = player
        val playing = p != null && isPrepared && p.isPlaying
        val curSec = if (p != null && isPrepared) p.currentPosition / 1000 else (prefs.getInt("pos_${safeId(currentId)}", 0) / 1000)
        val durSec = if (p != null && isPrepared) p.duration / 1000 else 0
        val json = JSONObject().apply {
            put("sermonId", currentId)
            put("playing", playing)
            put("buffering", isBuffering)
            put("currentSec", curSec)
            put("durationSec", durSec)
            put("speed", currentSpeed.toDouble())
            put("playbackMode", playbackMode)
            put("error", error)
        }.toString()
        sendBroadcast(Intent(ACTION_STATE).apply {
            setPackage(packageName)
            putExtra(EXTRA_JSON, json)
        })
    }

    private fun fmt(sec: Int): String {
        val m = sec / 60
        val s = sec % 60
        return String.format(Locale.US, "%02d:%02d", m, s)
    }

    private fun startForegroundCompat(title: String, body: String) {
        val notif = buildNotification(title, body, false)
        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
        } else 0
        ServiceCompat.startForeground(this, NOTIF_ID, notif, type)
    }

    private fun updateNotification() {
        val p = player
        val playing = p != null && isPrepared && p.isPlaying
        val cur = if (p != null && isPrepared) p.currentPosition / 1000 else 0
        val dur = if (p != null && isPrepared) p.duration / 1000 else 0
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(NOTIF_ID, buildNotification(currentTitle, "${fmt(cur)} / ${fmt(dur)}", playing))
    }

    private fun buildNotification(title: String, body: String, playing: Boolean): Notification {
        val openIntent = PendingIntent.getActivity(
            this, 0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val toggleIntent = PendingIntent.getService(
            this, 1,
            Intent(this, SermonAudioService::class.java).apply { action = ACTION_TOGGLE },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val backIntent = PendingIntent.getService(
            this, 2,
            Intent(this, SermonAudioService::class.java).apply {
                action = ACTION_SEEK_BY
                putExtra("deltaSec", -15)
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val fwdIntent = PendingIntent.getService(
            this, 3,
            Intent(this, SermonAudioService::class.java).apply {
                action = ACTION_SEEK_BY
                putExtra("deltaSec", 15)
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle(title)
            .setContentText(body)
            .setOngoing(playing)
            .setOnlyAlertOnce(true)
            .setContentIntent(openIntent)
            .addAction(0, "-15s", backIntent)
            .addAction(0, if (playing) "Pause" else "Resume", toggleIntent)
            .addAction(0, "+15s", fwdIntent)
            .build()
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(
                CHANNEL_ID,
                "NRCC Sermon Player",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Background NRCC sermon playback with exact pause and resume"
            }
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.createNotificationChannel(ch)
        }
    }

    override fun onDestroy() {
        try { unregisterReceiver(becomingNoisyReceiver) } catch (_: Exception) {}
        handler.removeCallbacks(ticker)
        saveCurrentPos()
        releasePlayer()
        releaseWakeLock()
        super.onDestroy()
    }
}
