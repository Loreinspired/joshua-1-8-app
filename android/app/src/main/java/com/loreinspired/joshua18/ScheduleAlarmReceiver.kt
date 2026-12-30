package com.loreinspired.joshua18

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat

class ScheduleAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.getIntExtra("id", 0)

        // Silent background sermon sync (3:30 AM WAT)
        if (id in 901..907) {
            SermonSyncManager.triggerSyncService(context, force = false)
            AlarmScheduler.ALL_ALARMS.find { it.id == id }?.let {
                AlarmScheduler.scheduleOne(context, it)
            }
            return
        }

        val title = intent.getStringExtra("title") ?: "Joshua 1:8 Reminder"
        val body = intent.getStringExtra("body") ?: "Open Joshua 1:8 Command to begin."

        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channelId = "joshua18_schedule"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(
                channelId,
                "Daily Joshua 1:8 Schedule",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Weekly WAT reminders for prayer, Word, gym, and personal mastery"
                enableVibration(true)
            }
            nm.createNotificationChannel(ch)
        }

        val openActivityIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            if (id in 801..807) {
                putExtra("openView", "reality")
            }
        }
        val openIntent = PendingIntent.getActivity(
            context,
            id,
            openActivityIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notif = NotificationCompat.Builder(context, channelId)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle(title)
            .setContentText(body)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(openIntent)
            .build()

        nm.notify(id, notif)

        // Reschedule next week's occurrence
        AlarmScheduler.ALL_ALARMS.find { it.id == id }?.let {
            AlarmScheduler.scheduleOne(context, it)
        }
    }
}
