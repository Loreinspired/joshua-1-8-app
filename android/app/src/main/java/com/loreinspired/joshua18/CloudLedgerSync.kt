package com.loreinspired.joshua18

import android.content.Context
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

object CloudLedgerSync {
    const val PREF_SHEETS_URL = "sheets_webapp_url"
    const val DEFAULT_TOKEN = "j18_sync_2027"
    const val SHEET_URL = "https://docs.google.com/spreadsheets/d/1BVOI41I9E_uVCZlKPdHsRUbbkBe5NJIs-HpZlvsS070/edit"

    @Volatile private var syncing = false

    fun getWebAppUrl(context: Context): String {
        val sp = context.getSharedPreferences(SermonAudioService.PREFS_NAME, Context.MODE_PRIVATE)
        return sp.getString(PREF_SHEETS_URL, "") ?: ""
    }

    fun setWebAppUrl(context: Context, url: String) {
        val sp = context.getSharedPreferences(SermonAudioService.PREFS_NAME, Context.MODE_PRIVATE)
        sp.edit().putString(PREF_SHEETS_URL, url.trim()).apply()
    }

    fun syncAsync(context: Context, onResult: ((Boolean, String) -> Unit)? = null) {
        val webAppUrl = getWebAppUrl(context)
        if (webAppUrl.isBlank() || !webAppUrl.startsWith("https://")) {
            onResult?.invoke(false, "Saved locally on phone. Paste your Google Sheet Web App URL to sync to Drive.")
            return
        }
        if (!SermonSyncManager.isNetworkAvailable(context)) {
            onResult?.invoke(false, "Offline: saved in phone ledger, will sync when online.")
            return
        }
        if (syncing) return
        syncing = true

        Thread {
            try {
                val db = Joshua18LedgerDb.get(context)
                val body = db.getUnsyncedPayloadJson(DEFAULT_TOKEN).toByteArray(Charsets.UTF_8)

                var targetUrl = webAppUrl
                var redirects = 0
                var responseText = ""
                var code = 0

                while (true) {
                    val conn = (URL(targetUrl).openConnection() as HttpURLConnection).apply {
                        instanceFollowRedirects = false
                        connectTimeout = 15000
                        readTimeout = 20000
                        setRequestProperty("User-Agent", "Joshua18Command/2.0")
                        if (redirects == 0) {
                            requestMethod = "POST"
                            doOutput = true
                            setRequestProperty("Content-Type", "application/json; charset=UTF-8")
                        } else {
                            requestMethod = "GET"
                        }
                    }
                    if (redirects == 0) {
                        conn.outputStream.use { it.write(body) }
                    }
                    code = conn.responseCode
                    if (code in 301..308 && redirects < 5) {
                        val loc = conn.getHeaderField("Location") ?: break
                        conn.disconnect()
                        targetUrl = URL(URL(targetUrl), loc).toString()
                        redirects++
                        continue
                    }
                    responseText = try {
                        conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                    } catch (_: Exception) {
                        ""
                    }
                    conn.disconnect()
                    break
                }

                if (code in 200..299 && responseText.contains("\"ok\":true")) {
                    val json = JSONObject(responseText)
                    val arr = json.optJSONArray("syncedIds")
                    val ids = mutableListOf<String>()
                    if (arr != null) {
                        for (i in 0 until arr.length()) {
                            ids.add(arr.optString(i))
                        }
                    }
                    db.markSynced(ids)
                    onResult?.invoke(true, "Synced ${ids.size} record(s) to Google Sheets.")
                } else {
                    onResult?.invoke(false, "Sync returned HTTP $code. Data remains safely saved on phone.")
                }
            } catch (e: Exception) {
                onResult?.invoke(false, "Sync paused (${e.message ?: "network error"}). Saved safely on phone.")
            } finally {
                syncing = false
            }
        }.start()
    }
}
