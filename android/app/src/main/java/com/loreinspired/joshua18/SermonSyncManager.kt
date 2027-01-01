package com.loreinspired.joshua18

import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone

object SermonSyncManager {
    const val CATALOG_URL = "https://loreinspired.github.io/joshua-1-8-app/data/messages.json"
    const val CONFESSIONS_URL = "https://loreinspired.github.io/joshua-1-8-app/data/confessions.json"
    const val READING_PLAN_URL = "https://loreinspired.github.io/joshua-1-8-app/data/reading_plan.json"
    const val PREF_AUTO_SYNC = "sermon_auto_sync"
    const val PREF_LAST_SYNC_MS = "sermon_last_sync_ms"
    const val PREF_LAST_SYNC_STATUS = "sermon_last_sync_status"
    const val PREF_ACTIVE_THEME_ID = "active_theme_id"
    const val PREF_ACTIVE_THEME_IDS = "active_theme_sermon_ids"
    const val ACTION_SYNC_UPDATE = "com.loreinspired.joshua18.SERMON_SYNC_UPDATE"
    const val EXTRA_JSON = "json"
    private const val RETENTION_MS = 14L * 24L * 60L * 60L * 1000L

    fun safeId(id: String): String = id.replace(Regex("[^a-zA-Z0-9_-]"), "")

    fun sermonsDir(context: Context): File = File(context.filesDir, "sermons").apply { mkdirs() }

    fun voicesDir(context: Context): File = File(context.filesDir, "voices").apply { mkdirs() }

    fun booksDir(context: Context): File = File(context.filesDir, "books").apply { mkdirs() }

    fun catalogFile(context: Context): File = File(sermonsDir(context), "catalog.json")

    fun confessionsFile(context: Context): File = File(sermonsDir(context), "confessions.json")

    fun readingPlanFile(context: Context): File = File(sermonsDir(context), "reading_plan.json")

    fun watDateString(offsetDays: Int): String {
        val cal = Calendar.getInstance(TimeZone.getTimeZone("Africa/Lagos"))
        cal.add(Calendar.DAY_OF_YEAR, offsetDays)
        val fmt = SimpleDateFormat("yyyy-MM-dd", Locale.US)
        fmt.timeZone = TimeZone.getTimeZone("Africa/Lagos")
        return fmt.format(cal.time)
    }

    fun isNetworkAvailable(context: Context): Boolean {
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return false
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            val network = cm.activeNetwork ?: return false
            val caps = cm.getNetworkCapabilities(network) ?: return false
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        } else {
            @Suppress("DEPRECATION")
            val info = cm.activeNetworkInfo
            @Suppress("DEPRECATION")
            info != null && info.isConnected
        }
    }

    fun getCachedCatalogJson(context: Context): String {
        return try {
            val f = catalogFile(context)
            if (f.exists() && f.length() > 50L) f.readText(Charsets.UTF_8) else ""
        } catch (_: Exception) {
            ""
        }
    }

    fun getCachedConfessionsJson(context: Context): String {
        return try {
            val f = confessionsFile(context)
            if (f.exists() && f.length() > 50L) f.readText(Charsets.UTF_8) else ""
        } catch (_: Exception) {
            ""
        }
    }

    fun getCachedReadingPlanJson(context: Context): String {
        return try {
            val f = readingPlanFile(context)
            if (f.exists() && f.length() > 50L) f.readText(Charsets.UTF_8) else ""
        } catch (_: Exception) {
            ""
        }
    }

    fun getActiveThemeIds(context: Context): Set<String> {
        val prefs = context.getSharedPreferences(SermonAudioService.PREFS_NAME, Context.MODE_PRIVATE)
        val csv = prefs.getString(PREF_ACTIVE_THEME_IDS, "") ?: ""
        if (csv.isBlank()) return emptySet()
        return csv.split(",").map { it.trim() }.filter { it.isNotEmpty() }.toSet()
    }

    fun findScheduledSermonForDate(
        catalogJson: String,
        dateYmd: String,
        allowedIds: Set<String> = emptySet()
    ): JSONObject? {
        if (catalogJson.isBlank()) return null
        return try {
            val root = JSONObject(catalogJson)
            val arr = root.optJSONArray("sermons") ?: return null
            val playable = mutableListOf<JSONObject>()
            for (i in 0 until arr.length()) {
                val s = arr.optJSONObject(i) ?: continue
                if (s.optString("audioUrl", "").isNotBlank()) {
                    playable.add(s)
                }
            }
            if (playable.isEmpty()) return null

            val scoped = if (allowedIds.isNotEmpty()) {
                playable.filter { it.optString("id") in allowedIds }.ifEmpty { playable }
            } else {
                playable
            }

            if (allowedIds.isEmpty()) {
                for (s in scoped) {
                    val start = s.optString("startDate", "")
                    val end = s.optString("endDate", "")
                    if (start.isNotEmpty() && end.isNotEmpty() && dateYmd >= start && dateYmd <= end) {
                        return s
                    }
                }
            }

            val epochStr = root.optString("rotationEpoch", "2026-12-30").ifBlank { "2026-12-30" }
            val sdf = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply {
                timeZone = TimeZone.getTimeZone("UTC")
            }
            val epochDate = sdf.parse(epochStr)
            val targetDate = sdf.parse(dateYmd)
            if (epochDate != null && targetDate != null) {
                val dayOffset = ((targetDate.time - epochDate.time) / 86_400_000L).toInt()
                val idx = Math.floorMod(dayOffset, scoped.size)
                return scoped[idx]
            }
            scoped[0]
        } catch (_: Exception) {
            null
        }
    }

    fun downloadText(urlStr: String): String {
        var currentUrl = urlStr
        var redirects = 0
        while (true) {
            val conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 15000
                readTimeout = 20000
                setRequestProperty("User-Agent", "Joshua18Command/1.4")
                setRequestProperty("Cache-Control", "no-cache")
            }
            val code = conn.responseCode
            if (code in 301..308 && redirects < 6) {
                val loc = conn.getHeaderField("Location") ?: throw Exception("Empty redirect")
                conn.disconnect()
                currentUrl = URL(URL(currentUrl), loc).toString()
                redirects++
                continue
            }
            if (code !in 200..299) {
                conn.disconnect()
                throw Exception("HTTP $code")
            }
            val text = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
            conn.disconnect()
            return text
        }
    }

    fun downloadFile(urlStr: String, outFile: File, onProgress: ((Int) -> Unit)? = null): Boolean {
        val tmpFile = File(outFile.parentFile, "${outFile.name}.tmp")
        return try {
            var currentUrl = urlStr
            var conn: HttpURLConnection
            var redirects = 0
            while (true) {
                conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                    instanceFollowRedirects = false
                    connectTimeout = 20000
                    readTimeout = 30000
                    setRequestProperty("User-Agent", "Joshua18Command/1.4")
                }
                val code = conn.responseCode
                if (code in 301..308 && redirects < 6) {
                    val loc = conn.getHeaderField("Location") ?: throw Exception("Empty redirect")
                    conn.disconnect()
                    currentUrl = URL(URL(currentUrl), loc).toString()
                    redirects++
                    continue
                }
                if (code !in 200..299) {
                    conn.disconnect()
                    return false
                }
                break
            }

            val total = conn.contentLengthLong
            var downloaded = 0L
            var lastPct = -1
            conn.inputStream.use { input ->
                FileOutputStream(tmpFile).use { output ->
                    val buf = ByteArray(16 * 1024)
                    while (true) {
                        val r = input.read(buf)
                        if (r <= 0) break
                        output.write(buf, 0, r)
                        downloaded += r
                        if (total > 0 && onProgress != null) {
                            val pct = ((downloaded * 100L) / total).toInt().coerceIn(0, 99)
                            if (pct != lastPct) {
                                lastPct = pct
                                onProgress(pct)
                            }
                        }
                    }
                }
            }
            conn.disconnect()
            if (tmpFile.exists() && tmpFile.length() > 10240L) {
                if (outFile.exists()) outFile.delete()
                tmpFile.renameTo(outFile)
                onProgress?.invoke(100)
                true
            } else {
                tmpFile.delete()
                false
            }
        } catch (_: Exception) {
            tmpFile.delete()
            false
        }
    }

    fun broadcastStatus(context: Context, status: String, downloading: Boolean, newlyDownloadedTitle: String = "", catalogUpdated: Boolean = false) {
        val json = JSONObject().apply {
            put("status", status)
            put("downloading", downloading)
            put("newlyDownloadedTitle", newlyDownloadedTitle)
            put("catalogUpdated", catalogUpdated)
            put("lastSyncMs", System.currentTimeMillis())
        }.toString()
        context.sendBroadcast(Intent(ACTION_SYNC_UPDATE).apply {
            setPackage(context.packageName)
            putExtra(EXTRA_JSON, json)
        })
    }

    fun syncNow(
        context: Context,
        force: Boolean = false,
        onNewSermonReady: ((String) -> Unit)? = null
    ): String {
        val prefs = context.getSharedPreferences(SermonAudioService.PREFS_NAME, Context.MODE_PRIVATE)
        if (!force && !prefs.getBoolean(PREF_AUTO_SYNC, true)) {
            return "Auto-sync is paused."
        }
        if (!isNetworkAvailable(context)) {
            val msg = "Offline: using saved sermons."
            prefs.edit().putString(PREF_LAST_SYNC_STATUS, msg).apply()
            broadcastStatus(context, msg, false)
            return msg
        }

        val dir = sermonsDir(context)
        var catalogJson = getCachedCatalogJson(context)
        var catalogUpdated = false

        try {
            val remote = downloadText(CATALOG_URL)
            val parsed = JSONObject(remote)
            if (parsed.optJSONArray("sermons") != null) {
                catalogFile(context).writeText(remote, Charsets.UTF_8)
                catalogJson = remote
                catalogUpdated = true
            }
        } catch (_: Exception) {
            // Keep cached catalog if GitHub Pages is temporarily unreachable
        }

        if (catalogJson.isBlank()) {
            val msg = "Catalogue unreachable; will retry later."
            prefs.edit().putString(PREF_LAST_SYNC_STATUS, msg).apply()
            broadcastStatus(context, msg, false)
            return msg
        }

        val todayYmd = watDateString(0)
        val tomorrowYmd = watDateString(1)
        val activeIds = getActiveThemeIds(context)
        val targets = LinkedHashMap<String, JSONObject>()

        findScheduledSermonForDate(catalogJson, todayYmd, activeIds)?.let { s ->
            val id = s.optString("id")
            if (id.isNotBlank() && s.optString("audioUrl").isNotBlank()) targets[id] = s
        }
        findScheduledSermonForDate(catalogJson, tomorrowYmd, activeIds)?.let { s ->
            val id = s.optString("id")
            if (id.isNotBlank() && s.optString("audioUrl").isNotBlank()) targets[id] = s
        }

        val readyTitles = mutableListOf<String>()
        val keepIds = mutableSetOf<String>()
        val lastPlayed = prefs.getString("last_sermon_id", "") ?: ""
        if (lastPlayed.isNotBlank()) keepIds.add(safeId(lastPlayed))

        for ((id, s) in targets) {
            val sid = safeId(id)
            keepIds.add(sid)
            val title = s.optString("title", id)
            val url = s.optString("audioUrl", "")
            val outFile = File(dir, "$sid.mp3")
            if (outFile.exists() && outFile.length() > 10240L) {
                readyTitles.add(title)
                continue
            }
            broadcastStatus(context, "Downloading $title...", true, "", catalogUpdated)
            val ok = downloadFile(url, outFile)
            if (ok) {
                readyTitles.add(title)
                onNewSermonReady?.invoke(title)
                broadcastStatus(context, "Saved offline: $title", false, title, catalogUpdated)
            }
        }

        // Auto-clean completed sermon files older than 14 days
        val cutoff = System.currentTimeMillis() - RETENTION_MS
        dir.listFiles()?.forEach { f ->
            if (!f.name.endsWith(".mp3") || f.name.startsWith("shared_")) return@forEach
            val base = f.name.removeSuffix(".mp3")
            if (base !in keepIds && f.lastModified() < cutoff) {
                try { f.delete() } catch (_: Exception) {}
            }
        }

        val status = if (readyTitles.isNotEmpty()) {
            "Ready offline: ${readyTitles.distinct().joinToString(" & ")}"
        } else {
            "Catalogue updated (no scheduled audio yet)."
        }

        // Also sync Church Reading Plan & Studio AI Confessions metadata
        try {
            val plan = downloadText(READING_PLAN_URL)
            if (JSONObject(plan).optJSONArray("days") != null) {
                readingPlanFile(context).writeText(plan, Charsets.UTF_8)
            }
        } catch (_: Exception) {}

        try {
            val conf = downloadText(CONFESSIONS_URL)
            val confObj = JSONObject(conf)
            val mods = confObj.optJSONArray("modules")
            if (mods != null) {
                val remoteVoiceVer = confObj.optString("voiceVersion", "")
                val savedVoiceVer = prefs.getString("voice_version", "") ?: ""
                val refreshVoices = remoteVoiceVer.isNotEmpty() && remoteVoiceVer != savedVoiceVer
                confessionsFile(context).writeText(conf, Charsets.UTF_8)
                val vDir = voicesDir(context)
                for (i in 0 until mods.length()) {
                    val m = mods.optJSONObject(i) ?: continue
                    val mid = safeId(m.optString("id"))
                    val url = m.optString("aiAudioUrl", "")
                    if (mid.isNotBlank() && url.isNotBlank()) {
                        val vf = File(vDir, "$mid.mp3")
                        if (refreshVoices || !vf.exists() || vf.length() < 5120L) {
                            downloadFile(url, vf)
                        }
                    }
                }
                if (refreshVoices) {
                    prefs.edit().putString("voice_version", remoteVoiceVer).apply()
                }
            }
        } catch (_: Exception) {}

        // Also flush any unsynced ledger entries to Google Sheets
        try {
            CloudLedgerSync.syncAsync(context)
        } catch (_: Exception) {}

        prefs.edit()
            .putLong(PREF_LAST_SYNC_MS, System.currentTimeMillis())
            .putString(PREF_LAST_SYNC_STATUS, status)
            .apply()
        broadcastStatus(context, status, false, "", catalogUpdated)
        return status
    }

    fun triggerSyncService(context: Context, force: Boolean = false) {
        val prefs = context.getSharedPreferences(SermonAudioService.PREFS_NAME, Context.MODE_PRIVATE)
        if (!force && !prefs.getBoolean(PREF_AUTO_SYNC, true)) return

        if (!force) {
            val todaySermon = findScheduledSermonForDate(
                getCachedCatalogJson(context),
                watDateString(0),
                getActiveThemeIds(context)
            )
            val todayId = todaySermon?.optString("id", "") ?: ""
            val hasToday = todayId.isNotBlank() && File(sermonsDir(context), "${safeId(todayId)}.mp3").let {
                it.exists() && it.length() > 10240L
            }
            val lastMs = prefs.getLong(PREF_LAST_SYNC_MS, 0L)
            val twoHours = 2L * 60L * 60L * 1000L
            if (hasToday && (System.currentTimeMillis() - lastMs) < twoHours) {
                return
            }
        }

        val intent = Intent(context, SermonSyncService::class.java).apply {
            action = SermonSyncService.ACTION_SYNC
            putExtra("force", force)
        }
        try {
            ContextCompat.startForegroundService(context, intent)
        } catch (_: Exception) {
            // If MIUI blocks background FGS start, silently retry on next app open or alarm
        }
    }
}
