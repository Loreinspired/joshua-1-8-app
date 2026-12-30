package com.loreinspired.joshua18

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone

class Joshua18LedgerDb private constructor(context: Context) :
    SQLiteOpenHelper(context.applicationContext, DB_NAME, null, DB_VERSION) {

    companion object {
        const val DB_NAME = "joshua18_ledger.db"
        const val DB_VERSION = 1

        @Volatile private var instance: Joshua18LedgerDb? = null

        fun get(context: Context): Joshua18LedgerDb {
            return instance ?: synchronized(this) {
                instance ?: Joshua18LedgerDb(context).also { instance = it }
            }
        }

        fun watDate(offsetDays: Int = 0): String {
            val cal = Calendar.getInstance(TimeZone.getTimeZone("Africa/Lagos"))
            cal.add(Calendar.DAY_OF_YEAR, offsetDays)
            return SimpleDateFormat("yyyy-MM-dd", Locale.US).apply {
                timeZone = TimeZone.getTimeZone("Africa/Lagos")
            }.format(cal.time)
        }

        fun watTime(): String {
            val cal = Calendar.getInstance(TimeZone.getTimeZone("Africa/Lagos"))
            return SimpleDateFormat("HH:mm", Locale.US).apply {
                timeZone = TimeZone.getTimeZone("Africa/Lagos")
            }.format(cal.time)
        }

        fun isWeekday(dateYmd: String): Boolean {
            return try {
                val sdf = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply {
                    timeZone = TimeZone.getTimeZone("Africa/Lagos")
                }
                val d = sdf.parse(dateYmd) ?: return true
                val cal = Calendar.getInstance(TimeZone.getTimeZone("Africa/Lagos")).apply { time = d }
                val dow = cal.get(Calendar.DAY_OF_WEEK)
                dow != Calendar.SATURDAY && dow != Calendar.SUNDAY
            } catch (_: Exception) {
                true
            }
        }
    }

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE prayer_sessions (
                id TEXT PRIMARY KEY,
                date TEXT NOT NULL,
                start_wat TEXT NOT NULL,
                end_wat TEXT NOT NULL,
                duration_sec INTEGER NOT NULL DEFAULT 0,
                mode TEXT NOT NULL DEFAULT 'strict',
                longest_focus_sec INTEGER NOT NULL DEFAULT 0,
                first_sway_sec INTEGER NOT NULL DEFAULT -1,
                avg_focus_sec INTEGER NOT NULL DEFAULT 0,
                nudges INTEGER NOT NULL DEFAULT 0,
                resets INTEGER NOT NULL DEFAULT 0,
                voice_matched INTEGER NOT NULL DEFAULT 0,
                focus_spans TEXT NOT NULL DEFAULT '',
                synced INTEGER NOT NULL DEFAULT 0
            )
            """.trimIndent()
        )
        db.execSQL(
            """
            CREATE TABLE word_activity (
                id TEXT PRIMARY KEY,
                date TEXT NOT NULL,
                time_wat TEXT NOT NULL,
                activity TEXT NOT NULL,
                title TEXT NOT NULL,
                minutes INTEGER NOT NULL DEFAULT 0,
                source TEXT NOT NULL DEFAULT 'Auto',
                synced INTEGER NOT NULL DEFAULT 0
            )
            """.trimIndent()
        )
        db.execSQL(
            """
            CREATE TABLE craft_reading (
                id TEXT PRIMARY KEY,
                date TEXT NOT NULL,
                time_wat TEXT NOT NULL,
                book_title TEXT NOT NULL,
                minutes INTEGER NOT NULL DEFAULT 0,
                note TEXT NOT NULL DEFAULT '',
                synced INTEGER NOT NULL DEFAULT 0
            )
            """.trimIndent()
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        // Reserved for future migrations
    }

    @Synchronized
    fun upsertPrayerSession(
        id: String,
        date: String,
        startWat: String,
        endWat: String,
        durationSec: Int,
        mode: String,
        longestFocusSec: Int,
        firstSwaySec: Int,
        avgFocusSec: Int,
        nudges: Int,
        resets: Int,
        voiceMatched: Boolean,
        focusSpans: String
    ) {
        val cv = ContentValues().apply {
            put("id", id)
            put("date", date)
            put("start_wat", startWat)
            put("end_wat", endWat)
            put("duration_sec", durationSec)
            put("mode", mode)
            put("longest_focus_sec", longestFocusSec)
            put("first_sway_sec", firstSwaySec)
            put("avg_focus_sec", avgFocusSec)
            put("nudges", nudges)
            put("resets", resets)
            put("voice_matched", if (voiceMatched) 1 else 0)
            put("focus_spans", focusSpans)
            put("synced", 0)
        }
        writableDatabase.insertWithOnConflict("prayer_sessions", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    @Synchronized
    fun logWordMinutes(date: String, timeWat: String, activity: String, title: String, addMins: Int, source: String = "Auto") {
        if (addMins <= 0) return
        val safeTitle = title.trim().ifBlank { activity }
        val key = "w_${date}_${activity}_${safeTitle.lowercase(Locale.US).replace(Regex("[^a-z0-9]+"), "_").take(40)}"
        val db = writableDatabase
        val cur = db.rawQuery("SELECT minutes FROM word_activity WHERE id = ?", arrayOf(key))
        var existing = 0
        var found = false
        if (cur.moveToFirst()) {
            existing = cur.getInt(0)
            found = true
        }
        cur.close()
        val cv = ContentValues().apply {
            put("id", key)
            put("date", date)
            put("time_wat", timeWat)
            put("activity", activity)
            put("title", safeTitle)
            put("minutes", if (found) existing + addMins else addMins)
            put("source", source)
            put("synced", 0)
        }
        db.insertWithOnConflict("word_activity", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    @Synchronized
    fun logCraftMinutes(date: String, timeWat: String, bookTitle: String, addMins: Int, note: String = "") {
        if (addMins <= 0) return
        val safeBook = bookTitle.trim().ifBlank { "Craft Reading" }
        val key = "c_${date}_${safeBook.lowercase(Locale.US).replace(Regex("[^a-z0-9]+"), "_").take(40)}"
        val db = writableDatabase
        val cur = db.rawQuery("SELECT minutes FROM craft_reading WHERE id = ?", arrayOf(key))
        var existing = 0
        var found = false
        if (cur.moveToFirst()) {
            existing = cur.getInt(0)
            found = true
        }
        cur.close()
        val cv = ContentValues().apply {
            put("id", key)
            put("date", date)
            put("time_wat", timeWat)
            put("book_title", safeBook)
            put("minutes", if (found) existing + addMins else addMins)
            put("note", note)
            put("synced", 0)
        }
        db.insertWithOnConflict("craft_reading", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    private fun sumPrayerMinutes(dateYmd: String): Int {
        var totalSec = 0
        readableDatabase.rawQuery(
            "SELECT COALESCE(SUM(duration_sec), 0) FROM prayer_sessions WHERE date = ?",
            arrayOf(dateYmd)
        ).use { c ->
            if (c.moveToFirst()) totalSec = c.getInt(0)
        }
        return totalSec / 60
    }

    private fun sumWordMinutes(dateYmd: String): Int {
        var total = 0
        readableDatabase.rawQuery(
            "SELECT COALESCE(SUM(minutes), 0) FROM word_activity WHERE date = ?",
            arrayOf(dateYmd)
        ).use { c ->
            if (c.moveToFirst()) total = c.getInt(0)
        }
        return total
    }

    private fun sumCraftMinutes(dateYmd: String): Int {
        var total = 0
        readableDatabase.rawQuery(
            "SELECT COALESCE(SUM(minutes), 0) FROM craft_reading WHERE date = ?",
            arrayOf(dateYmd)
        ).use { c ->
            if (c.moveToFirst()) total = c.getInt(0)
        }
        return total
    }

    fun getTodayDeficits(): JSONObject {
        val today = watDate(0)
        val tongues = sumPrayerMinutes(today)
        val word = sumWordMinutes(today)
        val craft = sumCraftMinutes(today)
        return JSONObject().apply {
            put("date", today)
            put("tonguesDone", tongues)
            put("tonguesLeft", (60 - tongues).coerceAtLeast(0))
            put("wordDone", word)
            put("wordLeft", (60 - word).coerceAtLeast(0))
            put("craftDone", craft)
            put("craftLeft", (45 - craft).coerceAtLeast(0))
        }
    }

    fun getDashboardJson(): String {
        val today = watDate(0)
        val yesterday = watDate(-1)

        val todayTongues = sumPrayerMinutes(today)
        val todayWord = sumWordMinutes(today)
        val todayCraft = sumCraftMinutes(today)

        val yTongues = sumPrayerMinutes(yesterday)
        val yWord = sumWordMinutes(yesterday)
        val yCraft = sumCraftMinutes(yesterday)
        val hadYesterdayActivity = (yTongues + yWord + yCraft) > 0

        val coTongues = if (hadYesterdayActivity) (60 - yTongues).coerceAtLeast(0) else 0
        val coWord = if (hadYesterdayActivity) (60 - yWord).coerceAtLeast(0) else 0
        val coCraft = if (hadYesterdayActivity) (45 - yCraft).coerceAtLeast(0) else 0

        val coParts = mutableListOf<String>()
        if (coTongues >= 15) coParts.add("${coTongues}m Tongues")
        if (coWord >= 15) coParts.add("${coWord}m Word/NRCC")
        if (coCraft >= 15) coParts.add("${coCraft}m Craft")
        val coSummary = if (coParts.isEmpty()) "" else "Carryover from yesterday: ${coParts.joinToString(", ")}"

        // Today's prayer sway metrics
        var todayBestFocus = 0
        var todayFirstSway = -1
        var todayNudges = 0
        var todayResets = 0
        readableDatabase.rawQuery(
            "SELECT MAX(longest_focus_sec), MIN(CASE WHEN first_sway_sec > 0 THEN first_sway_sec ELSE NULL END), COALESCE(SUM(nudges),0), COALESCE(SUM(resets),0) FROM prayer_sessions WHERE date = ?",
            arrayOf(today)
        ).use { c ->
            if (c.moveToFirst()) {
                todayBestFocus = c.getInt(0)
                todayFirstSway = if (c.isNull(1)) -1 else c.getInt(1)
                todayNudges = c.getInt(2)
                todayResets = c.getInt(3)
            }
        }

        // 14-day heatmap & 7-day holistic summary
        val daysArr = JSONArray()
        var weekTongues = 0
        var weekWord = 0
        var weekCraft = 0
        var weekTarget = 0
        for (offset in -13..0) {
            val d = watDate(offset)
            val tm = sumPrayerMinutes(d)
            val wm = sumWordMinutes(d)
            val cm = sumCraftMinutes(d)
            val target = 165 // 60 tongues + 60 word + 45 craft floor
            val total = tm.coerceAtMost(60) + wm.coerceAtMost(60) + cm.coerceAtMost(45)
            val pct = ((total * 100) / target).coerceIn(0, 100)
            daysArr.put(JSONObject().apply {
                put("date", d)
                put("dayNum", d.takeLast(2).toIntOrNull() ?: 1)
                put("tonguesMins", tm)
                put("wordMins", wm)
                put("craftMins", cm)
                put("totalMins", tm + wm + cm)
                put("pct", pct)
            })
            if (offset >= -6) {
                weekTongues += tm
                weekWord += wm
                weekCraft += cm
                weekTarget += target
            }
        }

        val weekTotal = weekTongues + weekWord + weekCraft
        val weekPct = if (weekTarget > 0) ((weekTotal * 100) / weekTarget).coerceIn(0, 200) else 0

        // 7-day sway averages
        val weekStart = watDate(-6)
        var avgFirstSway = 0
        var bestFocus = 0
        var weekNudges = 0
        readableDatabase.rawQuery(
            "SELECT COALESCE(AVG(CASE WHEN first_sway_sec > 0 THEN first_sway_sec ELSE NULL END), 0), COALESCE(MAX(longest_focus_sec), 0), COALESCE(SUM(nudges), 0) FROM prayer_sessions WHERE date >= ?",
            arrayOf(weekStart)
        ).use { c ->
            if (c.moveToFirst()) {
                avgFirstSway = c.getInt(0)
                bestFocus = c.getInt(1)
                weekNudges = c.getInt(2)
            }
        }

        val directionStatus: String
        val directionNote: String
        when {
            weekTotal == 0 -> {
                directionStatus = "Starting Strong"
                directionNote = "Your prayer, Word, and Craft time will record automatically here as you use the app."
            }
            weekPct >= 80 -> {
                directionStatus = "Advancing Steadily"
                directionNote = "Your lived habits match your Joshua 1:8 conviction. Protect your sleep and keep building."
            }
            weekPct >= 50 -> {
                directionStatus = "Building Momentum"
                directionNote = "Core consistency is forming. Let today's catch-up nudges close the remaining evening gaps."
            }
            else -> {
                directionStatus = "Needs Re-Alignment"
                directionNote = "Too many minutes slipped this week. Prioritise Hour 1 Tongues and Hour 2 Word first tomorrow."
            }
        }

        // Last 15 prayer sessions
        val sessionsArr = JSONArray()
        readableDatabase.rawQuery(
            "SELECT id, date, start_wat, end_wat, duration_sec, mode, longest_focus_sec, first_sway_sec, avg_focus_sec, nudges, resets, voice_matched, synced FROM prayer_sessions ORDER BY id DESC LIMIT 15",
            null
        ).use { c ->
            while (c.moveToNext()) {
                sessionsArr.put(JSONObject().apply {
                    put("id", c.getString(0))
                    put("date", c.getString(1))
                    put("startWat", c.getString(2))
                    put("endWat", c.getString(3))
                    put("durationSec", c.getInt(4))
                    put("mode", c.getString(5))
                    put("longestFocusSec", c.getInt(6))
                    put("firstSwaySec", c.getInt(7))
                    put("avgFocusSec", c.getInt(8))
                    put("nudges", c.getInt(9))
                    put("resets", c.getInt(10))
                    put("voiceMatched", c.getInt(11) == 1)
                    put("synced", c.getInt(12) == 1)
                })
            }
        }

        var unsynced = 0
        listOf("prayer_sessions", "word_activity", "craft_reading").forEach { tbl ->
            readableDatabase.rawQuery("SELECT COUNT(*) FROM $tbl WHERE synced = 0", null).use { c ->
                if (c.moveToFirst()) unsynced += c.getInt(0)
            }
        }

        return JSONObject().apply {
            put("today", JSONObject().apply {
                put("date", today)
                put("tonguesMins", todayTongues)
                put("wordMins", todayWord)
                put("craftMins", todayCraft)
                put("longestFocusSec", todayBestFocus)
                put("firstSwaySec", todayFirstSway)
                put("nudges", todayNudges)
                put("resets", todayResets)
            })
            put("carryover", JSONObject().apply {
                put("tongues", coTongues)
                put("word", coWord)
                put("craft", coCraft)
                put("summary", coSummary)
            })
            put("week", JSONObject().apply {
                put("tonguesMin", weekTongues)
                put("wordMin", weekWord)
                put("craftMin", weekCraft)
                put("totalMin", weekTotal)
                put("targetMin", weekTarget)
                put("pct", weekPct)
                put("avgFirstSwaySec", avgFirstSway)
                put("bestFocusSec", bestFocus)
                put("totalNudges", weekNudges)
                put("directionStatus", directionStatus)
                put("directionNote", directionNote)
            })
            put("heatmap14", daysArr)
            put("recentSessions", sessionsArr)
            put("unsyncedCount", unsynced)
        }.toString()
    }

    fun getUnsyncedPayloadJson(token: String): String {
        val prayerArr = JSONArray()
        readableDatabase.rawQuery(
            "SELECT id, date, start_wat, end_wat, duration_sec, mode, longest_focus_sec, first_sway_sec, avg_focus_sec, nudges, resets, voice_matched, focus_spans FROM prayer_sessions WHERE synced = 0 LIMIT 100",
            null
        ).use { c ->
            while (c.moveToNext()) {
                prayerArr.put(JSONObject().apply {
                    put("id", c.getString(0))
                    put("date", c.getString(1))
                    put("start_wat", c.getString(2))
                    put("end_wat", c.getString(3))
                    put("duration_min", Math.round(c.getInt(4) / 6.0) / 10.0)
                    put("mode", c.getString(5))
                    put("longest_focus_sec", c.getInt(6))
                    put("first_sway_sec", c.getInt(7))
                    put("avg_focus_sec", c.getInt(8))
                    put("nudges", c.getInt(9))
                    put("resets", c.getInt(10))
                    put("voice_matched", c.getInt(11) == 1)
                    put("focus_spans", c.getString(12))
                })
            }
        }

        val wordArr = JSONArray()
        readableDatabase.rawQuery(
            "SELECT id, date, time_wat, activity, title, minutes, source FROM word_activity WHERE synced = 0 LIMIT 100",
            null
        ).use { c ->
            while (c.moveToNext()) {
                wordArr.put(JSONObject().apply {
                    put("id", c.getString(0))
                    put("date", c.getString(1))
                    put("time_wat", c.getString(2))
                    put("activity", c.getString(3))
                    put("title", c.getString(4))
                    put("minutes", c.getInt(5))
                    put("source", c.getString(6))
                })
            }
        }

        val craftArr = JSONArray()
        readableDatabase.rawQuery(
            "SELECT id, date, time_wat, book_title, minutes, note FROM craft_reading WHERE synced = 0 LIMIT 100",
            null
        ).use { c ->
            while (c.moveToNext()) {
                craftArr.put(JSONObject().apply {
                    put("id", c.getString(0))
                    put("date", c.getString(1))
                    put("time_wat", c.getString(2))
                    put("book_title", c.getString(3))
                    put("minutes", c.getInt(4))
                    put("note", c.getString(5))
                })
            }
        }

        val dailyArr = JSONArray()
        for (offset in -6..0) {
            val d = watDate(offset)
            val tm = sumPrayerMinutes(d)
            val wm = sumWordMinutes(d)
            val cm = sumCraftMinutes(d)
            val total = tm + wm + cm
            val target = 165
            val pct = ((total * 100) / target).coerceIn(0, 200)
            val co = mutableListOf<String>()
            if (tm < 60) co.add("${60 - tm}m Tongues")
            if (wm < 60) co.add("${60 - wm}m Word")
            if (cm < 45) co.add("${45 - cm}m Craft")
            val status = when {
                pct >= 80 -> "Advancing"
                pct >= 50 -> "Building"
                else -> "Needs Focus"
            }
            dailyArr.put(JSONObject().apply {
                put("date", d)
                put("tongues_min", tm)
                put("word_min", wm)
                put("craft_min", cm)
                put("total_min", total)
                put("target_min", target)
                put("completion_pct", pct)
                put("carryover_next_day", co.joinToString("; "))
                put("direction_status", status)
            })
        }

        return JSONObject().apply {
            put("token", token)
            put("prayer_sessions", prayerArr)
            put("word_activity", wordArr)
            put("craft_reading", craftArr)
            put("daily_direction", dailyArr)
        }.toString()
    }

    @Synchronized
    fun markSynced(ids: List<String>) {
        if (ids.isEmpty()) return
        val db = writableDatabase
        val cv = ContentValues().apply { put("synced", 1) }
        db.beginTransaction()
        try {
            ids.forEach { id ->
                db.update("prayer_sessions", cv, "id = ?", arrayOf(id))
                db.update("word_activity", cv, "id = ?", arrayOf(id))
                db.update("craft_reading", cv, "id = ?", arrayOf(id))
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun exportCsv(): String {
        val sb = StringBuilder()
        sb.appendLine("Type,ID,Date,Start_Or_Time,End,Duration_Min,Mode_Or_Activity,Detail,Longest_Focus_Sec,First_Sway_Sec,Nudges,Resets")
        readableDatabase.rawQuery(
            "SELECT id, date, start_wat, end_wat, duration_sec, mode, longest_focus_sec, first_sway_sec, nudges, resets FROM prayer_sessions ORDER BY date DESC, start_wat DESC",
            null
        ).use { c ->
            while (c.moveToNext()) {
                val mins = String.format(Locale.US, "%.1f", c.getInt(4) / 60.0)
                sb.appendLine("PRAYER,${c.getString(0)},${c.getString(1)},${c.getString(2)},${c.getString(3)},$mins,${c.getString(5)},,${c.getInt(6)},${c.getInt(7)},${c.getInt(8)},${c.getInt(9)}")
            }
        }
        readableDatabase.rawQuery(
            "SELECT id, date, time_wat, minutes, activity, title FROM word_activity ORDER BY date DESC, time_wat DESC",
            null
        ).use { c ->
            while (c.moveToNext()) {
                val t = c.getString(5).replace(",", ";")
                sb.appendLine("WORD,${c.getString(0)},${c.getString(1)},${c.getString(2)},,${c.getInt(3)},${c.getString(4)},$t,,,,")
            }
        }
        readableDatabase.rawQuery(
            "SELECT id, date, time_wat, minutes, book_title, note FROM craft_reading ORDER BY date DESC, time_wat DESC",
            null
        ).use { c ->
            while (c.moveToNext()) {
                val b = c.getString(4).replace(",", ";")
                sb.appendLine("CRAFT,${c.getString(0)},${c.getString(1)},${c.getString(2)},,${c.getInt(3)},Reading,$b,,,,")
            }
        }
        return sb.toString()
    }
}
