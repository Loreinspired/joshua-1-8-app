package com.loreinspired.joshua18

import android.Manifest
import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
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
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var speechRecognizer: SpeechRecognizer? = null
    private lateinit var sermonsDir: File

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

    private val stateReceiver = object : BroadcastReceiver() {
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

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        sermonsDir = File(filesDir, "sermons").apply { mkdirs() }
        tts = TextToSpeech(this, this)
        requestRuntimePermissions()
        AlarmScheduler.scheduleAll(this)

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .addPathHandler("/sermons/", WebViewAssetLoader.InternalStoragePathHandler(this, sermonsDir))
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
            stateReceiver,
            IntentFilter(PrayerGuardService.ACTION_STATE),
            ContextCompat.RECEIVER_NOT_EXPORTED
        )

        webView.loadUrl("https://appassets.androidplatform.net/assets/index.html")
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
        if (needed.isNotEmpty()) {
            permissionLauncher.launch(needed.toTypedArray())
        }
    }

    override fun onInit(status: Int) {
        if (status == TextToSpeech.SUCCESS) {
            tts?.language = Locale("en", "NG")
            if (tts?.isLanguageAvailable(Locale("en", "NG")) == TextToSpeech.LANG_MISSING_DATA ||
                tts?.isLanguageAvailable(Locale("en", "NG")) == TextToSpeech.LANG_NOT_SUPPORTED
            ) {
                tts?.language = Locale.UK
            }
            tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                override fun onStart(utteranceId: String?) {}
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
                        setRequestProperty("User-Agent", "Joshua18Command/1.1")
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

    override fun onDestroy() {
        try { unregisterReceiver(stateReceiver) } catch (_: Exception) {}
        try { speechRecognizer?.destroy() } catch (_: Exception) {}
        tts?.stop()
        tts?.shutdown()
        super.onDestroy()
    }

    inner class AndroidBridge {
        @JavascriptInterface
        fun isNative(): Boolean = true

        @JavascriptInterface
        fun startPrayerGuard(
            mode: String,
            sensitivity: Int,
            nudgeSec: Int,
            resetSec: Int,
            voicePrompt: Boolean,
            useMic: Boolean
        ) {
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
        fun updatePrayerConfig(
            mode: String,
            sensitivity: Int,
            nudgeSec: Int,
            resetSec: Int,
            voicePrompt: Boolean,
            useMic: Boolean
        ) {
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
            val intent = Intent(this@MainActivity, PrayerGuardService::class.java).apply {
                action = PrayerGuardService.ACTION_PAUSE
                putExtra("seconds", seconds)
            }
            startService(intent)
        }

        @JavascriptInterface
        fun stopPrayerGuard() {
            val intent = Intent(this@MainActivity, PrayerGuardService::class.java).apply {
                action = PrayerGuardService.ACTION_STOP
            }
            startService(intent)
        }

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
                tts?.speak(text, TextToSpeech.QUEUE_FLUSH, null, uttId)
            }
        }

        @JavascriptInterface
        fun stopSpeech() {
            runOnUiThread { tts?.stop() }
        }

        @JavascriptInterface
        fun startSpeechConfirm() {
            runOnUiThread { startSpeechConfirmInternal() }
        }

        @JavascriptInterface
        fun stopSpeechConfirm() {
            runOnUiThread { stopSpeechConfirmInternal() }
        }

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

        @JavascriptInterface
        fun scheduleAlarms() {
            AlarmScheduler.scheduleAll(this@MainActivity)
        }

        @JavascriptInterface
        fun openAppSettings() {
            val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                data = Uri.fromParts("package", packageName, null)
            }
            startActivity(intent)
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
