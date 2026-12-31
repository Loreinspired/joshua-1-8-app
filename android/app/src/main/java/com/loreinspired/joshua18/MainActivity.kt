package com.loreinspired.joshua18

import android.Manifest
import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.OpenableColumns
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale

class MainActivity : AppCompatActivity(), TextToSpeech.OnInitListener {

    private lateinit var webView: WebView
    private lateinit var prefs: SharedPreferences
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var speechRecognizer: SpeechRecognizer? = null
    private lateinit var sermonsDir: File
    private lateinit var voicesDir: File
    private lateinit var booksDir: File
    private var webPageLoaded = false
    private var pendingOpenView: String? = null
    private var pendingSharedJs: String? = null

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callback = filePathCallback ?: return@registerForActivityResult
        filePathCallback = null
        val uris = WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
        callback.onReceiveValue(uris)
    }

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { /* handled gracefully when services start */ }

    private val prayerStateReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val json = intent?.getStringExtra(PrayerGuardService.EXTRA_JSON) ?: return
            runOnUiThread {
                webView.evaluateJavascript(
                    "if (window.onNativePrayerUpdate) window.onNativePrayerUpdate($json);",
                    null
                )
            }
        }
    }

    private val sermonStateReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val json = intent?.getStringExtra(SermonAudioService.EXTRA_JSON) ?: return
            runOnUiThread {
                webView.evaluateJavascript(
                    "if (window.onNativeSermonState) window.onNativeSermonState($json);",
                    null
                )
            }
        }
    }

    private val syncStateReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val json = intent?.getStringExtra(SermonSyncManager.EXTRA_JSON) ?: return
            runOnUiThread {
                webView.evaluateJavascript(
                    "if (window.onNativeSyncStatus) window.onNativeSyncStatus($json);",
                    null
                )
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        prefs = getSharedPreferences("joshua18_tts_prefs", Context.MODE_PRIVATE)
        sermonsDir = File(filesDir, "sermons").apply { mkdirs() }
        voicesDir = File(filesDir, "voices").apply { mkdirs() }
        booksDir = File(filesDir, "books").apply { mkdirs() }
        tts = TextToSpeech(this, this)
        requestRuntimePermissions()
        AlarmScheduler.scheduleAll(this)
        SermonSyncManager.triggerSyncService(this, force = false)

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .addPathHandler("/sermons/", WebViewAssetLoader.InternalStoragePathHandler(this, sermonsDir))
            .addPathHandler("/voices/", WebViewAssetLoader.InternalStoragePathHandler(this, voicesDir))
            .addPathHandler("/books/", WebViewAssetLoader.InternalStoragePathHandler(this, booksDir))
            .build()

        webView = WebView(this)
        setContentView(webView)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = true
            allowContentAccess = true
            cacheMode = WebSettings.LOAD_DEFAULT
            textZoom = 100
        }

        webView.addJavascriptInterface(AndroidBridge(), "AndroidBridge")

        webView.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                webPageLoaded = true
                flushPendingIntentActions()
            }

            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? {
                return assetLoader.shouldInterceptRequest(request.url)
            }

            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                val url = request.url.toString()
                if (url.startsWith("https://appassets.androidplatform.net/")) {
                    return false
                }
                return try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                    true
                } catch (_: Exception) {
                    false
                }
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                if (request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) {
                    request.grant(request.resources)
                } else {
                    request.deny()
                }
            }

            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                this@MainActivity.filePathCallback?.onReceiveValue(null)
                this@MainActivity.filePathCallback = filePathCallback
                return try {
                    val intent = fileChooserParams?.createIntent() ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "*/*"
                    }
                    fileChooserLauncher.launch(intent)
                    true
                } catch (_: Exception) {
                    this@MainActivity.filePathCallback = null
                    false
                }
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript(
                    "(function(){ return window.handleAndroidBack ? window.handleAndroidBack() : false; })()"
                ) { result ->
                    if (result != "true") {
                        moveTaskToBack(true)
                    }
                }
            }
        })

        ContextCompat.registerReceiver(
            this,
            prayerStateReceiver,
            IntentFilter(PrayerGuardService.ACTION_STATE),
            ContextCompat.RECEIVER_NOT_EXPORTED
        )
        ContextCompat.registerReceiver(
            this,
            sermonStateReceiver,
            IntentFilter(SermonAudioService.ACTION_STATE),
            ContextCompat.RECEIVER_NOT_EXPORTED
        )
        ContextCompat.registerReceiver(
            this,
            syncStateReceiver,
            IntentFilter(SermonSyncManager.ACTION_SYNC_UPDATE),
            ContextCompat.RECEIVER_NOT_EXPORTED
        )

        handleIncomingIntent(intent)
        webView.loadUrl("https://appassets.androidplatform.net/assets/index.html")
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingIntent(intent)
    }

    private fun handleIncomingIntent(intent: Intent?) {
        if (intent == null) return
        val openView = intent.getStringExtra("openView")
        if (!openView.isNullOrBlank()) {
            pendingOpenView = openView
            if (webPageLoaded) flushPendingIntentActions()
        }
        if (intent.action == Intent.ACTION_SEND) {
            val mime = intent.type ?: ""
            @Suppress("DEPRECATION")
            val uri = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
            } else {
                intent.getParcelableExtra(Intent.EXTRA_STREAM)
            }
            if (uri != null) {
                if (mime.startsWith("audio/")) {
                    importSharedAudio(uri)
                } else if (mime == "application/pdf" || mime.startsWith("text/") || mime == "application/epub+zip") {
                    importSharedBook(uri, mime)
                }
            }
        }
    }

    private fun importSharedBook(uri: Uri, mime: String) {
        Thread {
            try {
                var displayName = if (mime == "application/pdf") "Shared Book.pdf" else "Shared Book.txt"
                contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                    if (c.moveToFirst()) {
                        val idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                        if (idx >= 0) {
                            val name = c.getString(idx)
                            if (!name.isNullOrBlank()) displayName = name
                        }
                    }
                }
                val ext = when {
                    mime == "application/pdf" || displayName.lowercase(Locale.US).endsWith(".pdf") -> ".pdf"
                    displayName.lowercase(Locale.US).endsWith(".md") -> ".md"
                    else -> ".txt"
                }
                val bookId = "book_${System.currentTimeMillis()}"
                val outFile = File(booksDir, "$bookId$ext")
                contentResolver.openInputStream(uri)?.use { input ->
                    FileOutputStream(outFile).use { output ->
                        input.copyTo(output, 16 * 1024)
                    }
                }
                if (outFile.exists() && outFile.length() > 100L) {
                    val metaFile = File(booksDir, "$bookId.meta.json")
                    metaFile.writeText(JSONObject().apply {
                        put("id", bookId)
                        put("title", displayName.replace(Regex("\\.(pdf|txt|md|epub)$", RegexOption.IGNORE_CASE), ""))
                        put("filename", outFile.name)
                        put("ext", ext)
                        put("addedAt", Joshua18LedgerDb.watDate(0))
                    }.toString())
                    val qId = JSONObject.quote(bookId)
                    val qName = JSONObject.quote(displayName)
                    val qExt = JSONObject.quote(ext)
                    val js = "if (window.onNativeSharedBook) window.onNativeSharedBook($qId, $qName, $qExt);"
                    runOnUiThread {
                        if (webPageLoaded) webView.evaluateJavascript(js, null)
                        else pendingSharedJs = js
                    }
                }
            } catch (_: Exception) {}
        }.start()
    }

    private fun importSharedAudio(uri: Uri) {
        Thread {
            try {
                var displayName = "Telegram Sermon.mp3"
                contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                    if (c.moveToFirst()) {
                        val idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                        if (idx >= 0) {
                            val name = c.getString(idx)
                            if (!name.isNullOrBlank()) displayName = name
                        }
                    }
                }
                val fileId = "shared_${System.currentTimeMillis()}"
                val outFile = File(sermonsDir, "$fileId.mp3")
                contentResolver.openInputStream(uri)?.use { input ->
                    FileOutputStream(outFile).use { output ->
                        input.copyTo(output, 16 * 1024)
                    }
                }
                if (outFile.exists() && outFile.length() > 1024L) {
                    val localUrl = "https://appassets.androidplatform.net/sermons/$fileId.mp3"
                    val qId = JSONObject.quote(fileId)
                    val qName = JSONObject.quote(displayName)
                    val qUrl = JSONObject.quote(localUrl)
                    val js = "if (window.onNativeSharedAudio) window.onNativeSharedAudio($qId, $qName, $qUrl);"
                    runOnUiThread {
                        if (webPageLoaded) webView.evaluateJavascript(js, null)
                        else pendingSharedJs = js
                    }
                }
            } catch (_: Exception) {}
        }.start()
    }

    private fun flushPendingIntentActions() {
        val view = pendingOpenView
        if (view != null) {
            pendingOpenView = null
            if (view == "reality") {
                webView.evaluateJavascript(
                    "if (window.openRealityReview) window.openRealityReview();",
                    null
                )
            }
        }
        val sharedJs = pendingSharedJs
        if (sharedJs != null) {
            pendingSharedJs = null
            webView.evaluateJavascript(sharedJs, null)
        }
    }

    private fun requestRuntimePermissions() {
        val needed = mutableListOf<String>()
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
            != PackageManager.PERMISSION_GRANTED
        ) {
            needed.add(Manifest.permission.RECORD_AUDIO)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED
        ) {
            needed.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_CONNECT)
            != PackageManager.PERMISSION_GRANTED
        ) {
            needed.add(Manifest.permission.BLUETOOTH_CONNECT)
        }
        if (needed.isNotEmpty()) {
            permissionLauncher.launch(needed.toTypedArray())
        }
    }

    private fun selectBestVoice() {
        val engine = tts ?: return
        val savedName = prefs.getString("tts_voice", "") ?: ""
        val savedPitch = prefs.getFloat("tts_pitch", 0.95f)
        engine.setPitch(savedPitch.coerceIn(0.7f, 1.3f))

        val voices = try { engine.voices } catch (_: Exception) { null }
        if (voices != null && voices.isNotEmpty()) {
            if (savedName.isNotEmpty()) {
                val match = voices.find { it.name == savedName }
                if (match != null) {
                    engine.voice = match
                    return
                }
            }
            val best = voices
                .filter { it.locale.language.equals("en", ignoreCase = true) }
                .sortedWith(
                    compareByDescending<Voice> { it.quality }
                        .thenBy { if (it.isNetworkConnectionRequired) 1 else 0 }
                        .thenBy {
                            when (it.locale.country.uppercase(Locale.US)) {
                                "NG" -> 0
                                "GB" -> 1
                                "US" -> 2
                                else -> 3
                            }
                        }
                )
                .firstOrNull()
            if (best != null) {
                engine.voice = best
                return
            }
        }
        engine.language = Locale.UK
    }

    private fun buildVoicesJson(): String {
        val engine = tts ?: return "[]"
        val activeName = try { engine.voice?.name ?: "" } catch (_: Exception) { "" }
        val voices = try { engine.voices } catch (_: Exception) { null } ?: return "[]"
        val arr = JSONArray()
        voices
            .filter { it.locale.language.equals("en", ignoreCase = true) }
            .sortedWith(
                compareByDescending<Voice> { it.quality }
                    .thenBy {
                        when (it.locale.country.uppercase(Locale.US)) {
                            "NG" -> 0
                            "GB" -> 1
                            "US" -> 2
                            else -> 3
                        }
                    }
            )
            .take(25)
            .forEach { v ->
                val qLabel = when {
                    v.quality >= Voice.QUALITY_VERY_HIGH -> "HD Neural"
                    v.quality >= Voice.QUALITY_HIGH -> "High Quality"
                    v.quality >= Voice.QUALITY_NORMAL -> "Normal"
                    else -> "Basic"
                }
                val locLabel = v.locale.displayCountry.ifBlank { v.locale.toLanguageTag() }
                val netTag = if (v.isNetworkConnectionRequired) " (Online)" else ""
                val obj = JSONObject().apply {
                    put("name", v.name)
                    put("label", "$locLabel - $qLabel$netTag")
                    put("locale", v.locale.toLanguageTag())
                    put("quality", v.quality)
                    put("network", v.isNetworkConnectionRequired)
                    put("active", v.name == activeName)
                }
                arr.put(obj)
            }
        return arr.toString()
    }

    override fun onInit(status: Int) {
        if (status == TextToSpeech.SUCCESS) {
            selectBestVoice()
            tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                override fun onStart(utteranceId: String?) {}
                @Deprecated("Deprecated in Java")
                override fun onError(utteranceId: String?) {
                    if (utteranceId != null && utteranceId.startsWith("coach_")) {
                        val safeId = JSONObject.quote(utteranceId)
                        runOnUiThread {
                            webView.evaluateJavascript(
                                "if (window.onNativeTtsDone) window.onNativeTtsDone($safeId);",
                                null
                            )
                        }
                    }
                }

                override fun onDone(utteranceId: String?) {
                    if (utteranceId != null && utteranceId.startsWith("coach_")) {
                        val safeId = JSONObject.quote(utteranceId)
                        runOnUiThread {
                            webView.evaluateJavascript(
                                "if (window.onNativeTtsDone) window.onNativeTtsDone($safeId);",
                                null
                            )
                        }
                    }
                }
            })
            ttsReady = true
        }
    }

    private fun speakChunked(rawText: String, rate: Float) {
        if (!ttsReady) return
        tts?.stop()
        tts?.setSpeechRate(rate.coerceIn(0.6f, 2.0f))
        tts?.setPitch(prefs.getFloat("tts_pitch", 0.95f))
        val clean = rawText.replace(Regex("\\s+"), " ").trim()
        val maxLen = 3500
        var start = 0
        var idx = 0
        while (start < clean.length) {
            var end = (start + maxLen).coerceAtMost(clean.length)
            if (end < clean.length) {
                val lastPeriod = clean.lastIndexOf('.', end)
                if (lastPeriod > start + 500) end = lastPeriod + 1
            }
            val chunk = clean.substring(start, end)
            val mode = if (idx == 0) TextToSpeech.QUEUE_FLUSH else TextToSpeech.QUEUE_ADD
            tts?.speak(chunk, mode, null, "j18_$idx")
            start = end
            idx++
        }
    }

    private fun startSpeechConfirmInternal() {
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            webView.evaluateJavascript(
                "if (window.onNativeSpeechError) window.onNativeSpeechError(99);",
                null
            )
            return
        }
        try {
            if (speechRecognizer == null) {
                speechRecognizer = SpeechRecognizer.createSpeechRecognizer(this).apply {
                    setRecognitionListener(object : RecognitionListener {
                        override fun onReadyForSpeech(params: Bundle?) {}
                        override fun onBeginningOfSpeech() {}
                        override fun onRmsChanged(rmsdB: Float) {}
                        override fun onBufferReceived(buffer: ByteArray?) {}
                        override fun onEndOfSpeech() {}
                        override fun onEvent(eventType: Int, params: Bundle?) {}

                        override fun onError(error: Int) {
                            webView.evaluateJavascript(
                                "if (window.onNativeSpeechError) window.onNativeSpeechError($error);",
                                null
                            )
                        }

                        override fun onPartialResults(partialResults: Bundle?) {
                            val list = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                            val first = list?.firstOrNull() ?: return
                            val quoted = JSONObject.quote(first)
                            webView.evaluateJavascript(
                                "if (window.onNativeSpeechPartial) window.onNativeSpeechPartial($quoted);",
                                null
                            )
                        }

                        override fun onResults(results: Bundle?) {
                            val list = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION) ?: arrayListOf()
                            val arr = JSONArray(list).toString()
                            webView.evaluateJavascript(
                                "if (window.onNativeSpeechResult) window.onNativeSpeechResult($arr);",
                                null
                            )
                        }
                    })
                }
            }
            val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-GB")
                putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5)
            }
            speechRecognizer?.cancel()
            speechRecognizer?.startListening(intent)
        } catch (_: Exception) {
            webView.evaluateJavascript(
                "if (window.onNativeSpeechError) window.onNativeSpeechError(98);",
                null
            )
        }
    }

    private fun stopSpeechConfirmInternal() {
        try {
            speechRecognizer?.stopListening()
            speechRecognizer?.cancel()
        } catch (_: Exception) {}
    }

    private fun downloadSermonInternal(sermonId: String, urlStr: String) {
        val safeId = sermonId.replace(Regex("[^a-zA-Z0-9_-]"), "")
        val outFile = File(sermonsDir, "$safeId.mp3")
        val tmpFile = File(sermonsDir, "$safeId.mp3.tmp")

        fun postProgress(pct: Int, done: Boolean, err: String = "") {
            val qId = JSONObject.quote(sermonId)
            val qErr = JSONObject.quote(err)
            runOnUiThread {
                webView.evaluateJavascript(
                    "if (window.onSermonDownloadProgress) window.onSermonDownloadProgress($qId, $pct, $done, $qErr);",
                    null
                )
            }
        }

        Thread {
            try {
                var currentUrl = urlStr
                var conn: HttpURLConnection
                var redirects = 0
                while (true) {
                    conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                        instanceFollowRedirects = false
                        connectTimeout = 20000
                        readTimeout = 30000
                        setRequestProperty("User-Agent", "Joshua18Command/1.3")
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
                        throw Exception("HTTP $code")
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
                            if (total > 0) {
                                val pct = ((downloaded * 100L) / total).toInt().coerceIn(0, 99)
                                if (pct != lastPct) {
                                    lastPct = pct
                                    postProgress(pct, false, "")
                                }
                            }
                        }
                    }
                }
                conn.disconnect()
                if (tmpFile.exists() && tmpFile.length() > 10240) {
                    if (outFile.exists()) outFile.delete()
                    tmpFile.renameTo(outFile)
                    postProgress(100, true, "")
                } else {
                    tmpFile.delete()
                    postProgress(0, false, "File incomplete")
                }
            } catch (e: Exception) {
                tmpFile.delete()
                postProgress(0, false, e.message ?: "Download failed")
            }
        }.start()
    }

    override fun onResume() {
        super.onResume()
        if (webPageLoaded) {
            webView.evaluateJavascript("if (window.onAppResume) window.onAppResume();", null)
        }
    }

    override fun onDestroy() {
        try { unregisterReceiver(prayerStateReceiver) } catch (_: Exception) {}
        try { unregisterReceiver(sermonStateReceiver) } catch (_: Exception) {}
        try { unregisterReceiver(syncStateReceiver) } catch (_: Exception) {}
        try { speechRecognizer?.destroy() } catch (_: Exception) {}
        tts?.stop()
        tts?.shutdown()
        super.onDestroy()
    }

    inner class AndroidBridge {
        @JavascriptInterface
        fun isNative(): Boolean = true

        // Prayer Guard
        @JavascriptInterface
        fun startPrayerGuard(mode: String, sensitivity: Int, nudgeSec: Int, resetSec: Int, voicePrompt: Boolean, useMic: Boolean) {
            val intent = Intent(this@MainActivity, PrayerGuardService::class.java).apply {
                action = PrayerGuardService.ACTION_START
                putExtra("mode", mode)
                putExtra("sensitivity", sensitivity)
                putExtra("nudgeSec", nudgeSec)
                putExtra("resetSec", resetSec)
                putExtra("voicePrompt", voicePrompt)
                putExtra("useMic", useMic)
            }
            ContextCompat.startForegroundService(this@MainActivity, intent)
        }

        @JavascriptInterface
        fun updatePrayerConfig(mode: String, sensitivity: Int, nudgeSec: Int, resetSec: Int, voicePrompt: Boolean, useMic: Boolean) {
            val intent = Intent(this@MainActivity, PrayerGuardService::class.java).apply {
                action = PrayerGuardService.ACTION_UPDATE_CFG
                putExtra("mode", mode)
                putExtra("sensitivity", sensitivity)
                putExtra("nudgeSec", nudgeSec)
                putExtra("resetSec", resetSec)
                putExtra("voicePrompt", voicePrompt)
                putExtra("useMic", useMic)
            }
            startService(intent)
        }

        @JavascriptInterface
        fun pausePrayerGuard(seconds: Int) {
            startService(Intent(this@MainActivity, PrayerGuardService::class.java).apply {
                action = PrayerGuardService.ACTION_PAUSE
                putExtra("seconds", seconds)
            })
        }

        @JavascriptInterface
        fun stopPrayerGuard() {
            startService(Intent(this@MainActivity, PrayerGuardService::class.java).apply {
                action = PrayerGuardService.ACTION_STOP
            })
        }

        // Native Sermon Player (exact pause/resume)
        @JavascriptInterface
        fun sermonPlayOrResume(id: String, title: String, url: String, seekSec: Int, speed: Float) {
            val intent = Intent(this@MainActivity, SermonAudioService::class.java).apply {
                action = SermonAudioService.ACTION_PLAY
                putExtra("id", id)
                putExtra("title", title)
                putExtra("url", url)
                putExtra("seekSec", seekSec)
                putExtra("speed", speed)
            }
            ContextCompat.startForegroundService(this@MainActivity, intent)
        }

        @JavascriptInterface
        fun sermonPause() {
            startService(Intent(this@MainActivity, SermonAudioService::class.java).apply {
                action = SermonAudioService.ACTION_PAUSE
            })
        }

        @JavascriptInterface
        fun sermonSeek(sec: Int) {
            startService(Intent(this@MainActivity, SermonAudioService::class.java).apply {
                action = SermonAudioService.ACTION_SEEK
                putExtra("sec", sec)
            })
        }

        @JavascriptInterface
        fun sermonSeekBy(deltaSec: Int) {
            startService(Intent(this@MainActivity, SermonAudioService::class.java).apply {
                action = SermonAudioService.ACTION_SEEK_BY
                putExtra("deltaSec", deltaSec)
            })
        }

        @JavascriptInterface
        fun sermonSetSpeed(speed: Float) {
            startService(Intent(this@MainActivity, SermonAudioService::class.java).apply {
                action = SermonAudioService.ACTION_SPEED
                putExtra("speed", speed)
            })
        }

        @JavascriptInterface
        fun sermonGetSavedPos(id: String): Int {
            val safe = id.replace(Regex("[^a-zA-Z0-9_-]"), "")
            val sp = getSharedPreferences(SermonAudioService.PREFS_NAME, Context.MODE_PRIVATE)
            return sp.getInt("pos_$safe", 0) / 1000
        }

        @JavascriptInterface
        fun getBluetoothAutoPlay(): Boolean {
            val sp = getSharedPreferences(SermonAudioService.PREFS_NAME, Context.MODE_PRIVATE)
            return sp.getBoolean("bt_autoplay", true)
        }

        @JavascriptInterface
        fun setBluetoothAutoPlay(enabled: Boolean) {
            val sp = getSharedPreferences(SermonAudioService.PREFS_NAME, Context.MODE_PRIVATE)
            sp.edit().putBoolean("bt_autoplay", enabled).apply()
        }

        // Background Sermon Auto-Sync & Live Catalogue
        @JavascriptInterface
        fun getCachedCatalogJson(): String = SermonSyncManager.getCachedCatalogJson(this@MainActivity)

        @JavascriptInterface
        fun getAutoSyncEnabled(): Boolean {
            val sp = getSharedPreferences(SermonAudioService.PREFS_NAME, Context.MODE_PRIVATE)
            return sp.getBoolean(SermonSyncManager.PREF_AUTO_SYNC, true)
        }

        @JavascriptInterface
        fun setAutoSyncEnabled(enabled: Boolean) {
            val sp = getSharedPreferences(SermonAudioService.PREFS_NAME, Context.MODE_PRIVATE)
            sp.edit().putBoolean(SermonSyncManager.PREF_AUTO_SYNC, enabled).apply()
        }

        @JavascriptInterface
        fun getLastSyncStatus(): String {
            val sp = getSharedPreferences(SermonAudioService.PREFS_NAME, Context.MODE_PRIVATE)
            return sp.getString(SermonSyncManager.PREF_LAST_SYNC_STATUS, "") ?: ""
        }

        @JavascriptInterface
        fun syncSermonsNow() {
            SermonSyncManager.triggerSyncService(this@MainActivity, force = true)
        }

        @JavascriptInterface
        fun getActiveMessageThemeId(): String {
            val sp = getSharedPreferences(SermonAudioService.PREFS_NAME, Context.MODE_PRIVATE)
            return sp.getString(SermonSyncManager.PREF_ACTIVE_THEME_ID, "") ?: ""
        }

        @JavascriptInterface
        fun setActiveMessageTheme(themeId: String, sermonIdsCsv: String) {
            val sp = getSharedPreferences(SermonAudioService.PREFS_NAME, Context.MODE_PRIVATE)
            sp.edit()
                .putString(SermonSyncManager.PREF_ACTIVE_THEME_ID, themeId.trim())
                .putString(SermonSyncManager.PREF_ACTIVE_THEME_IDS, sermonIdsCsv.trim())
                .apply()
            SermonSyncManager.triggerSyncService(this@MainActivity, force = false)
        }

        // Google Calendar deep-link
        @JavascriptInterface
        fun openGoogleCalendar() {
            try {
                val calIntent = Intent(Intent.ACTION_VIEW, Uri.parse("content://com.android.calendar/time/${System.currentTimeMillis() + 86400000L}")).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                startActivity(calIntent)
            } catch (_: Exception) {
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://calendar.google.com")))
                } catch (_: Exception) {}
            }
        }

        // Permanent SQLite Ledger + Google Sheets Cloud Sync
        @JavascriptInterface
        fun getLedgerDashboardJson(): String = Joshua18LedgerDb.get(this@MainActivity).getDashboardJson()

        @JavascriptInterface
        fun logAutoWordMinutes(activity: String, title: String, mins: Int) {
            Joshua18LedgerDb.get(this@MainActivity).logWordMinutes(
                Joshua18LedgerDb.watDate(0),
                Joshua18LedgerDb.watTime(),
                activity,
                title,
                mins,
                "Auto"
            )
        }

        @JavascriptInterface
        fun logAutoCraftMinutes(bookTitle: String, mins: Int, note: String) {
            Joshua18LedgerDb.get(this@MainActivity).logCraftMinutes(
                Joshua18LedgerDb.watDate(0),
                Joshua18LedgerDb.watTime(),
                bookTitle,
                mins,
                note
            )
        }

        @JavascriptInterface
        fun getSheetsSyncUrl(): String = CloudLedgerSync.getWebAppUrl(this@MainActivity)

        @JavascriptInterface
        fun getGoogleSheetLink(): String = CloudLedgerSync.SHEET_URL

        @JavascriptInterface
        fun setSheetsSyncUrl(url: String) {
            CloudLedgerSync.setWebAppUrl(this@MainActivity, url)
        }

        @JavascriptInterface
        fun syncLedgerToSheetsNow() {
            CloudLedgerSync.syncAsync(this@MainActivity) { ok, msg ->
                val qMsg = JSONObject.quote(msg)
                runOnUiThread {
                    webView.evaluateJavascript("if (window.onLedgerSyncResult) window.onLedgerSyncResult($ok, $qMsg);", null)
                }
            }
        }

        @JavascriptInterface
        fun exportLedgerCsv(): String = Joshua18LedgerDb.get(this@MainActivity).exportCsv()

        // Sermon Playlist / Loop Sermon / Loop Part
        @JavascriptInterface
        fun sermonSetPlaybackMode(mode: String, partStartSec: Int, partEndSec: Int) {
            startService(Intent(this@MainActivity, SermonAudioService::class.java).apply {
                action = SermonAudioService.ACTION_SET_MODE
                putExtra("mode", mode)
                putExtra("partStartSec", partStartSec)
                putExtra("partEndSec", partEndSec)
            })
        }

        // Voice Calibration ("My Voice")
        @JavascriptInterface
        fun getVoiceProfileJson(): String = VoicePrintProfile.getProfileJson(this@MainActivity)

        @JavascriptInterface
        fun clearVoiceProfile() {
            VoicePrintProfile.clearProfile(this@MainActivity)
        }

        @JavascriptInterface
        fun startVoiceCalibration() {
            VoicePrintProfile.runCalibration(
                this@MainActivity,
                onProgress = { pct, msg ->
                    val qMsg = JSONObject.quote(msg)
                    runOnUiThread {
                        webView.evaluateJavascript("if (window.onVoiceCalibrationProgress) window.onVoiceCalibrationProgress($pct, $qMsg);", null)
                    }
                },
                onDone = { ok, msg ->
                    val qMsg = JSONObject.quote(msg)
                    runOnUiThread {
                        webView.evaluateJavascript("if (window.onVoiceCalibrationDone) window.onVoiceCalibrationDone($ok, $qMsg);", null)
                    }
                }
            )
        }

        // Studio AI Confession Voices & Church Reading Plan
        @JavascriptInterface
        fun getCachedConfessionsJson(): String = SermonSyncManager.getCachedConfessionsJson(this@MainActivity)

        @JavascriptInterface
        fun getCachedReadingPlanJson(): String = SermonSyncManager.getCachedReadingPlanJson(this@MainActivity)

        @JavascriptInterface
        fun hasOfflineVoice(modId: String): Boolean {
            val safe = SermonSyncManager.safeId(modId)
            val f = File(voicesDir, "$safe.mp3")
            return f.exists() && f.length() > 5120L
        }

        @JavascriptInterface
        fun downloadConfessionVoice(modId: String, urlStr: String) {
            Thread {
                val safe = SermonSyncManager.safeId(modId)
                val out = File(voicesDir, "$safe.mp3")
                val ok = SermonSyncManager.downloadFile(urlStr, out)
                val qId = JSONObject.quote(modId)
                runOnUiThread {
                    webView.evaluateJavascript("if (window.onVoiceDownloadDone) window.onVoiceDownloadDone($qId, $ok);", null)
                }
            }.start()
        }

        // In-App Imported Books (PDF / TXT / MD shared from WhatsApp/Telegram)
        @JavascriptInterface
        fun listImportedBooksJson(): String {
            val arr = JSONArray()
            booksDir.listFiles()?.filter { it.name.endsWith(".meta.json") }?.sortedByDescending { it.lastModified() }?.forEach { mf ->
                try {
                    arr.put(JSONObject(mf.readText(Charsets.UTF_8)))
                } catch (_: Exception) {}
            }
            return arr.toString()
        }

        @JavascriptInterface
        fun getPdfPageCount(bookId: String): Int {
            val f = File(booksDir, "${SermonSyncManager.safeId(bookId)}.pdf")
            return PdfBookRenderer.getPageCount(f)
        }

        @JavascriptInterface
        fun renderPdfPageBase64(bookId: String, pageIdx: Int): String {
            val f = File(booksDir, "${SermonSyncManager.safeId(bookId)}.pdf")
            return PdfBookRenderer.renderPageBase64(f, pageIdx)
        }

        @JavascriptInterface
        fun readImportedBookText(bookId: String): String {
            val safe = SermonSyncManager.safeId(bookId)
            val txt = File(booksDir, "$safe.txt")
            val md = File(booksDir, "$safe.md")
            val f = if (txt.exists()) txt else if (md.exists()) md else return ""
            return try { f.readText(Charsets.UTF_8) } catch (_: Exception) { "" }
        }

        @JavascriptInterface
        fun deleteImportedBook(bookId: String) {
            val safe = SermonSyncManager.safeId(bookId)
            listOf(".pdf", ".txt", ".md", ".meta.json").forEach { ext ->
                try { File(booksDir, "$safe$ext").delete() } catch (_: Exception) {}
            }
        }

        // TTS & HD Voice Picker
        @JavascriptInterface
        fun speakText(text: String, rate: Float) {
            runOnUiThread { speakChunked(text, rate) }
        }

        @JavascriptInterface
        fun speakCoachLine(text: String, rate: Float, uttId: String) {
            runOnUiThread {
                if (!ttsReady) return@runOnUiThread
                tts?.stop()
                tts?.setSpeechRate(rate.coerceIn(0.6f, 2.0f))
                tts?.setPitch(prefs.getFloat("tts_pitch", 0.95f))
                tts?.speak(text, TextToSpeech.QUEUE_FLUSH, null, uttId)
            }
        }

        @JavascriptInterface
        fun stopSpeech() {
            runOnUiThread { tts?.stop() }
        }

        @JavascriptInterface
        fun listEnglishVoices(): String = buildVoicesJson()

        @JavascriptInterface
        fun setVoice(voiceName: String, pitch: Float) {
            val p = pitch.coerceIn(0.7f, 1.3f)
            prefs.edit().putString("tts_voice", voiceName).putFloat("tts_pitch", p).apply()
            runOnUiThread {
                val engine = tts ?: return@runOnUiThread
                engine.setPitch(p)
                if (voiceName.isNotEmpty()) {
                    val v = try { engine.voices?.find { it.name == voiceName } } catch (_: Exception) { null }
                    if (v != null) engine.voice = v
                }
            }
        }

        @JavascriptInterface
        fun getSavedPitch(): Float = prefs.getFloat("tts_pitch", 0.95f)

        @JavascriptInterface
        fun openTtsSettings() {
            try {
                startActivity(Intent("com.android.settings.TTS_SETTINGS"))
            } catch (_: Exception) {
                openAppSettings()
            }
        }

        // Speech Confirmation
        @JavascriptInterface
        fun startSpeechConfirm() {
            runOnUiThread { startSpeechConfirmInternal() }
        }

        @JavascriptInterface
        fun stopSpeechConfirm() {
            runOnUiThread { stopSpeechConfirmInternal() }
        }

        // Offline Sermon Files
        @JavascriptInterface
        fun hasOfflineSermon(sermonId: String): Boolean {
            val safeId = sermonId.replace(Regex("[^a-zA-Z0-9_-]"), "")
            val f = File(sermonsDir, "$safeId.mp3")
            return f.exists() && f.length() > 10240
        }

        @JavascriptInterface
        fun downloadSermonAudio(sermonId: String, urlStr: String) {
            downloadSermonInternal(sermonId, urlStr)
        }

        // YouVersion Integration
        @JavascriptInterface
        fun hasYouVersion(): Boolean {
            return try {
                packageManager.getPackageInfo("com.sirma.mobile.bible.android", 0)
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun openYouVersion(url: String) {
            try {
                val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
                    setPackage("com.sirma.mobile.bible.android")
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                startActivity(intent)
            } catch (_: Exception) {
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                } catch (_: Exception) {}
            }
        }

        // Alarms & Settings
        @JavascriptInterface
        fun scheduleAlarms() {
            AlarmScheduler.scheduleAll(this@MainActivity)
        }

        @JavascriptInterface
        fun openAppSettings() {
            startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                data = Uri.fromParts("package", packageName, null)
            })
        }

        @JavascriptInterface
        fun openExactAlarmSettings() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                startActivity(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM))
            } else {
                openAppSettings()
            }
        }
    }
}
