package com.loreinspired.joshua18

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import java.util.Calendar
import java.util.TimeZone

data class WeeklyAlarm(
    val id: Int,
    val dayOfWeek: Int,
    val hour: Int,
    val minute: Int,
    val title: String,
    val body: String
)

object AlarmScheduler {
    private val WAT = TimeZone.getTimeZone("Africa/Lagos")

    val ALL_ALARMS: List<WeeklyAlarm> = listOf(
        // Monday
        WeeklyAlarm(101, Calendar.MONDAY, 4, 0, "Hour 1: Tongues & Confessions", "Business/Career + My Finance + 45m tongues."),
        WeeklyAlarm(102, Calendar.MONDAY, 5, 0, "NRCC Leaders' Prayer", "Monday 5:00 AM prayer watch."),
        WeeklyAlarm(103, Calendar.MONDAY, 6, 0, "Mountain of the Lord", "Join Apostle Jide Ojo (6:00 AM WAT)."),
        WeeklyAlarm(104, Calendar.MONDAY, 7, 0, "Weekday Gym", "Fitness and stewardship (7:00 AM to 7:50 AM)."),
        WeeklyAlarm(105, Calendar.MONDAY, 19, 15, "Hour 2: Bible & NRCC Meditation", "Read Scripture and today's NRCC segment."),
        WeeklyAlarm(106, Calendar.MONDAY, 20, 15, "Track A: Mental Sharpness", "Reading + 4-sentence synthesis + Night Watch."),
        // Tuesday
        WeeklyAlarm(201, Calendar.TUESDAY, 4, 30, "Hour 1: Tongues & Confessions", "My Spiritual Realities + Protection + 45m tongues."),
        WeeklyAlarm(202, Calendar.TUESDAY, 6, 0, "Mountain of the Lord", "Join Apostle Jide Ojo (6:00 AM WAT)."),
        WeeklyAlarm(203, Calendar.TUESDAY, 7, 0, "Weekday Gym", "Fitness and stewardship (7:00 AM to 7:50 AM)."),
        WeeklyAlarm(204, Calendar.TUESDAY, 19, 30, "Hour 2: NRCC Meditation", "Listen slowly and write your 3-line note."),
        WeeklyAlarm(205, Calendar.TUESDAY, 20, 15, "Track B: Law Practice & Advocacy", "Reading + persuasive paragraph + Night Watch."),
        // Wednesday
        WeeklyAlarm(301, Calendar.WEDNESDAY, 4, 30, "Hour 1: Tongues (Pray & Fast)", "My Ministry + Body of Christ + Wednesday prayer."),
        WeeklyAlarm(302, Calendar.WEDNESDAY, 6, 0, "Mountain of the Lord", "Join Apostle Jide Ojo (6:00 AM WAT)."),
        WeeklyAlarm(303, Calendar.WEDNESDAY, 13, 0, "NRCC Meditation (Fasting Lunch)", "Play today's NRCC segment and pin your confession."),
        WeeklyAlarm(304, Calendar.WEDNESDAY, 17, 30, "NRCC Midweek Service", "Service and Circuit stewardship."),
        WeeklyAlarm(305, Calendar.WEDNESDAY, 20, 30, "Track C: Paragraph Castle", "Eloquent prose + paragraph for the love of your life."),
        // Thursday
        WeeklyAlarm(401, Calendar.THURSDAY, 4, 30, "Hour 1: Tongues & Confessions", "My Health + My Academics (mental sharpness)."),
        WeeklyAlarm(402, Calendar.THURSDAY, 6, 0, "Mountain of the Lord", "Join Apostle Jide Ojo (6:00 AM WAT)."),
        WeeklyAlarm(403, Calendar.THURSDAY, 7, 0, "Weekday Gym", "Fitness and stewardship (7:00 AM to 7:50 AM)."),
        WeeklyAlarm(404, Calendar.THURSDAY, 19, 30, "Hour 2: NRCC Meditation", "Listen slowly and write your 3-line note."),
        WeeklyAlarm(405, Calendar.THURSDAY, 22, 0, "NRCC Leaders' Prayer", "Thursday 10:00 PM prayer watch."),
        // Friday (recovery morning)
        WeeklyAlarm(501, Calendar.FRIDAY, 6, 0, "Mountain of the Lord", "Recovery wake-up: 6:00 AM prayer watch."),
        WeeklyAlarm(502, Calendar.FRIDAY, 7, 0, "Weekday Gym", "Fitness and stewardship (7:00 AM to 7:50 AM)."),
        WeeklyAlarm(503, Calendar.FRIDAY, 18, 30, "Hour 1: Tongues (Recovery Slot)", "My Nation (Nigeria) + Business/Career."),
        WeeklyAlarm(504, Calendar.FRIDAY, 19, 30, "Hour 2: Bible & NRCC Meditation", "Read Scripture and today's NRCC segment."),
        WeeklyAlarm(505, Calendar.FRIDAY, 20, 30, "Track B: Law Practice & Advocacy", "Reading + advisory paragraph + Night Watch."),
        // Saturday
        WeeklyAlarm(601, Calendar.SATURDAY, 5, 0, "Hour 1: Husband, Father & Blessing", "Male-voiced confessions + 45m tongues."),
        WeeklyAlarm(602, Calendar.SATURDAY, 6, 0, "Hour 2: Bible & NRCC Meditation", "Saturday morning Word saturation."),
        WeeklyAlarm(603, Calendar.SATURDAY, 19, 15, "Track C: Literature & Paragraph Castle", "Craft a vivid paragraph for her."),
        WeeklyAlarm(604, Calendar.SATURDAY, 21, 0, "Saturday Department Prayer", "NRCC 9:00 PM prayer watch."),
        WeeklyAlarm(605, Calendar.SATURDAY, 22, 0, "Saturday Leaders' Prayer", "NRCC 10:00 PM prayer watch."),
        // Sunday (recovery morning)
        WeeklyAlarm(701, Calendar.SUNDAY, 6, 0, "Hour 1: Tongues & Thanksgiving", "Thanksgiving + My Spiritual Realities."),
        WeeklyAlarm(702, Calendar.SUNDAY, 16, 0, "Hour 2: Sunday Word Meditation", "Re-read morning scriptures and log 3-line note."),
        WeeklyAlarm(703, Calendar.SUNDAY, 19, 30, "Track C: Love Letter & Weekly Review", "Unhurried letter + 9:00 PM lights out."),
        // Nightly Reality Check (Before Bed)
        WeeklyAlarm(801, Calendar.MONDAY, 21, 15, "Nightly Reality Check (Before Bed)", "Review Planned vs Actual today, check tomorrow's calendar, and keep your time budget realistic."),
        WeeklyAlarm(802, Calendar.TUESDAY, 21, 15, "Nightly Reality Check (Before Bed)", "Review Planned vs Actual today, check tomorrow's calendar, and keep your time budget realistic."),
        WeeklyAlarm(803, Calendar.WEDNESDAY, 21, 15, "Nightly Reality Check (Before Bed)", "Review Planned vs Actual today, check tomorrow's calendar, and keep your time budget realistic."),
        WeeklyAlarm(804, Calendar.THURSDAY, 23, 0, "Nightly Reality Check (Before Bed)", "Review Planned vs Actual today, check tomorrow's calendar, and keep your time budget realistic."),
        WeeklyAlarm(805, Calendar.FRIDAY, 21, 15, "Nightly Reality Check (Before Bed)", "Review Planned vs Actual today, check tomorrow's calendar, and keep your time budget realistic."),
        WeeklyAlarm(806, Calendar.SATURDAY, 23, 0, "Nightly Reality Check (Before Bed)", "Review Planned vs Actual today, check tomorrow's calendar, and keep your time budget realistic."),
        WeeklyAlarm(807, Calendar.SUNDAY, 20, 45, "Nightly Reality Check (Before Bed)", "Review Planned vs Actual today, check tomorrow's calendar, and keep your time budget realistic."),
        // Silent 3:30 AM WAT Daily Sermon Auto-Sync (Wi-Fi or mobile data)
        WeeklyAlarm(901, Calendar.MONDAY, 3, 30, "AUTO_SYNC", "Background sermon sync"),
        WeeklyAlarm(902, Calendar.TUESDAY, 3, 30, "AUTO_SYNC", "Background sermon sync"),
        WeeklyAlarm(903, Calendar.WEDNESDAY, 3, 30, "AUTO_SYNC", "Background sermon sync"),
        WeeklyAlarm(904, Calendar.THURSDAY, 3, 30, "AUTO_SYNC", "Background sermon sync"),
        WeeklyAlarm(905, Calendar.FRIDAY, 3, 30, "AUTO_SYNC", "Background sermon sync"),
        WeeklyAlarm(906, Calendar.SATURDAY, 3, 30, "AUTO_SYNC", "Background sermon sync"),
        WeeklyAlarm(907, Calendar.SUNDAY, 3, 30, "AUTO_SYNC", "Background sermon sync"),
        // Smart Catch-Up Nudges (4:00 PM & 7:30 PM WAT - only fires if a daily discipline is still short)
        WeeklyAlarm(851, Calendar.MONDAY, 16, 0, "CATCHUP", "Smart catch-up"),
        WeeklyAlarm(852, Calendar.TUESDAY, 16, 0, "CATCHUP", "Smart catch-up"),
        WeeklyAlarm(853, Calendar.WEDNESDAY, 16, 0, "CATCHUP", "Smart catch-up"),
        WeeklyAlarm(854, Calendar.THURSDAY, 16, 0, "CATCHUP", "Smart catch-up"),
        WeeklyAlarm(855, Calendar.FRIDAY, 16, 0, "CATCHUP", "Smart catch-up"),
        WeeklyAlarm(856, Calendar.SATURDAY, 16, 0, "CATCHUP", "Smart catch-up"),
        WeeklyAlarm(857, Calendar.SUNDAY, 16, 0, "CATCHUP", "Smart catch-up"),
        WeeklyAlarm(861, Calendar.MONDAY, 19, 30, "CATCHUP", "Smart catch-up"),
        WeeklyAlarm(862, Calendar.TUESDAY, 19, 30, "CATCHUP", "Smart catch-up"),
        WeeklyAlarm(863, Calendar.WEDNESDAY, 19, 30, "CATCHUP", "Smart catch-up"),
        WeeklyAlarm(864, Calendar.THURSDAY, 19, 30, "CATCHUP", "Smart catch-up"),
        WeeklyAlarm(865, Calendar.FRIDAY, 19, 30, "CATCHUP", "Smart catch-up"),
        WeeklyAlarm(866, Calendar.SATURDAY, 19, 30, "CATCHUP", "Smart catch-up"),
        WeeklyAlarm(867, Calendar.SUNDAY, 19, 30, "CATCHUP", "Smart catch-up")
    )

    fun scheduleAll(context: Context) {
        ALL_ALARMS.forEach { scheduleOne(context, it) }
    }

    fun scheduleOne(context: Context, alarm: WeeklyAlarm) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val intent = Intent(context, ScheduleAlarmReceiver::class.java).apply {
            putExtra("id", alarm.id)
            putExtra("title", alarm.title)
            putExtra("body", alarm.body)
        }
        val pi = PendingIntent.getBroadcast(
            context,
            alarm.id,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val cal = Calendar.getInstance(WAT).apply {
            set(Calendar.DAY_OF_WEEK, alarm.dayOfWeek)
            set(Calendar.HOUR_OF_DAY, alarm.hour)
            set(Calendar.MINUTE, alarm.minute)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
            if (timeInMillis <= System.currentTimeMillis() + 1000L) {
                add(Calendar.WEEK_OF_YEAR, 1)
            }
        }

        val canExact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms()
        try {
            if (canExact) {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, cal.timeInMillis, pi)
            } else {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, cal.timeInMillis, pi)
            }
        } catch (_: SecurityException) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, cal.timeInMillis, pi)
        }
    }
}
