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
import android.speech.tts.TextToSpeech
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
import java.util.Locale

class MainActivity : AppCompatActivity(), TextToSpeech.OnInitListener {

    private lateinit var webView: WebView
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var tts: TextToSpeech? = null
    private var ttsReady = false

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

        tts = TextToSpeech(this, this)
        requestRuntimePermissions()
        AlarmScheduler.scheduleAll(this)

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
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
            ttsReady = true
        }
    }

    private fun speakChunked(rawText: String, rate: Float) {
        if (!ttsReady) return
        tts?.stop()
        tts?.setSpeechRate(rate.coerceIn(0.6f, 1.8f))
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

    override fun onDestroy() {
        try { unregisterReceiver(stateReceiver) } catch (_: Exception) {}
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
        fun stopSpeech() {
            runOnUiThread { tts?.stop() }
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
