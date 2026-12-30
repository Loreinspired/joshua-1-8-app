package com.loreinspired.joshua18

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.bluetooth.BluetoothA2dp
import android.bluetooth.BluetoothHeadset
import android.bluetooth.BluetoothProfile
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

class BluetoothAudioReceiver : BroadcastReceiver() {

    companion object {
        private const val NOTIF_CHANNEL_ID = "joshua18_bt_resume"
        private const val NOTIF_ID = 110
        private const val DEBOUNCE_MS = 5000L
    }

    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        if (action != BluetoothA2dp.ACTION_CONNECTION_STATE_CHANGED &&
            action != BluetoothHeadset.ACTION_CONNECTION_STATE_CHANGED
        ) {
            return
        }

        val state = intent.getIntExtra(BluetoothProfile.EXTRA_STATE, BluetoothProfile.STATE_DISCONNECTED)
        val prefs = context.getSharedPreferences(SermonAudioService.PREFS_NAME, Context.MODE_PRIVATE)

        if (state == BluetoothProfile.STATE_DISCONNECTED) {
            try {
                context.startService(Intent(context, SermonAudioService::class.java).apply {
                    this.action = SermonAudioService.ACTION_PAUSE
                })
            } catch (_: Exception) {}
            return
        }

        if (state != BluetoothProfile.STATE_CONNECTED) return

        val autoPlayEnabled = prefs.getBoolean("bt_autoplay", true)
        if (!autoPlayEnabled) return
        if (PrayerGuardService.isRunning) return

        val now = System.currentTimeMillis()
        val lastMs = prefs.getLong("bt_last_trigger_ms", 0L)
        if (now - lastMs < DEBOUNCE_MS) return
        prefs.edit().putLong("bt_last_trigger_ms", now).apply()

        val resumeIntent = Intent(context, SermonAudioService::class.java).apply {
            this.action = SermonAudioService.ACTION_BT_RESUME
        }
        try {
            ContextCompat.startForegroundService(context, resumeIntent)
        } catch (_: Exception) {
            postResumeNotification(context, prefs)
        }
    }

    private fun postResumeNotification(context: Context, prefs: android.content.SharedPreferences) {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(
                NOTIF_CHANNEL_ID,
                "Bluetooth Sermon Resume",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "One-tap sermon resume when a Bluetooth audio device connects"
            }
            nm.createNotificationChannel(ch)
        }

        val title = prefs.getString("last_sermon_title", SermonAudioService.DEFAULT_SERMON_TITLE)
            ?: SermonAudioService.DEFAULT_SERMON_TITLE
        val tapIntent = Intent(context, SermonAudioService::class.java).apply {
            action = SermonAudioService.ACTION_BT_RESUME
        }
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val pendingResume = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            PendingIntent.getForegroundService(context, NOTIF_ID, tapIntent, flags)
        } else {
            PendingIntent.getService(context, NOTIF_ID, tapIntent, flags)
        }

        val notif = NotificationCompat.Builder(context, NOTIF_CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle("Bluetooth connected: $title")
            .setContentText("Tap to resume your NRCC sermon right where you stopped.")
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(pendingResume)
            .addAction(0, "Resume Sermon", pendingResume)
            .build()

        nm.notify(NOTIF_ID, notif)
    }
}
