package com.webyne.ironwatch

import android.Manifest
import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.net.http.SslCertificate
import android.net.http.SslError
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.provider.MediaStore
import android.util.Base64
import android.view.View
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.ProgressBar
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_WEAK
import androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.core.view.WindowInsetsControllerCompat
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout
import java.io.ByteArrayInputStream
import java.security.MessageDigest
import java.security.cert.CertificateFactory

/**
 * IronWatch for Android: the IronWatch pages full screen, with the server's own certificate trusted by its
 * fingerprint (so a self-signed IronWatch works, and nothing else does). Native parts: splash screen, status and
 * navigation bars in the page's light or dark colours, app lock (fingerprint / face / PIN after a few minutes away),
 * downloads, file upload, pull to refresh, links that open in new tabs, an offline screen, the screen kept on in
 * consoles and, with Firebase, alert notifications.
 */
class MainActivity : AppCompatActivity() {
    private lateinit var web: WebView
    private lateinit var refresh: SwipeRefreshLayout
    private lateinit var offline: View
    private lateinit var lock: View
    private lateinit var progress: ProgressBar
    private lateinit var prefs: android.content.SharedPreferences
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private val base: Uri by lazy { Uri.parse(BuildConfig.BASE_URL) }
    private val handler = Handler(Looper.getMainLooper())

    /** The splash screen stays until the first page is on screen (or 5 s have passed) */
    private var firstPageShown = false
    /** The page's rendering process died: the activity is rebuilt on "Try again" */
    private var crashed = false
    private var keepAwakeRequested = false
    private var locked = false
    private var leftAt = 0L
    private var backPressedAt = 0L

    private val pickFiles = registerForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris ->
        fileCallback?.onReceiveValue(uris.toTypedArray())
        fileCallback = null
    }

    private val askNotifications = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        val splash = installSplashScreen()
        super.onCreate(savedInstanceState)
        splash.setKeepOnScreenCondition { !firstPageShown }
        handler.postDelayed({ firstPageShown = true }, 5000)

        setContentView(R.layout.activity_main)
        prefs = getSharedPreferences("app", MODE_PRIVATE)
        web = findViewById(R.id.web)
        refresh = findViewById(R.id.refresh)
        offline = findViewById(R.id.offline)
        lock = findViewById(R.id.lock)
        progress = findViewById(R.id.progress)
        applyTheme(prefs.getString("theme", null) ?: if (systemDark()) "dark" else "light")

        with(web.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            // Alert sounds play without a tap first
            mediaPlaybackRequiresUserGesture = false
            cacheMode = WebSettings.LOAD_DEFAULT
            userAgentString = "$userAgentString IronWatchAndroid/${BuildConfig.VERSION_NAME}"
            setSupportZoom(false)
            // Links that open a new tab (the console) load here instead of being ignored
            setSupportMultipleWindows(true)
            javaScriptCanOpenWindowsAutomatically = true
        }
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false)
        web.addJavascriptInterface(Bridge(), "IronWatchAndroid")

        web.webViewClient = object : WebViewClient() {
            override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
                // Only IronWatch's own certificate, by its SHA-256 fingerprint
                if (isIronWatchCert(error.certificate) && Uri.parse(error.url).host == base.host) handler.proceed() else handler.cancel()
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = openUrl(request.url, view)

            override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
                progress.visibility = View.VISIBLE
            }

            override fun onPageFinished(view: WebView, url: String) {
                progress.visibility = View.GONE
                refresh.isRefreshing = false
                firstPageShown = true
                updateKeepAwake(url)
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) {
                    firstPageShown = true
                    showOffline(true)
                }
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                crashed = true
                firstPageShown = true
                showOffline(true)
                return true
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView, newProgress: Int) {
                progress.progress = newProgress
            }

            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = callback
                pickFiles.launch(params.acceptTypes.firstOrNull { it.isNotBlank() } ?: "*/*")
                return true
            }

            /** window.open / target=_blank: find out the address, then open it in this view or outside */
            override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
                val probe = WebView(this@MainActivity)
                probe.webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(v: WebView, request: WebResourceRequest): Boolean {
                        openUrl(request.url, web)
                        handler.post { probe.destroy() }
                        return true
                    }
                }
                (resultMsg.obj as WebView.WebViewTransport).webView = probe
                resultMsg.sendToTarget()
                return true
            }
        }
        web.setDownloadListener { url, userAgent, contentDisposition, mimeType, _ -> download(url, userAgent, contentDisposition, mimeType) }

        refresh.setColorSchemeResources(R.color.accent)
        refresh.setOnChildScrollUpCallback { _, _ -> web.scrollY > 0 }
        refresh.setOnRefreshListener { web.reload() }
        findViewById<Button>(R.id.retry).setOnClickListener {
            if (crashed) {
                recreate()
            } else {
                showOffline(false)
                web.reload()
            }
        }
        findViewById<Button>(R.id.unlock).setOnClickListener { promptUnlock() }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                when {
                    locked -> moveTaskToBack(true)
                    web.canGoBack() -> web.goBack()
                    System.currentTimeMillis() - backPressedAt < 2000 -> finish()
                    else -> {
                        backPressedAt = System.currentTimeMillis()
                        Toast.makeText(this@MainActivity, R.string.back_again, Toast.LENGTH_SHORT).show()
                    }
                }
            }
        })

        if (BuildConfig.HAS_FIREBASE && Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
        }

        if (savedInstanceState != null) web.restoreState(savedInstanceState)
        else web.loadUrl(startUrl(intent))
    }

    override fun onStart() {
        super.onStart()
        if (lockEnabled() && canLock() && (leftAt == 0L || System.currentTimeMillis() - leftAt > LOCK_AFTER_MS)) showLock()
    }

    override fun onStop() {
        super.onStop()
        leftAt = System.currentTimeMillis()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        // A tapped notification opens its server or alert page
        intent.getStringExtra("url")?.let { web.loadUrl(startUrl(intent)) }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    private fun startUrl(intent: Intent?): String {
        val path = intent?.getStringExtra("url")?.takeIf { it.startsWith("/") } ?: "/dashboard"
        return BuildConfig.BASE_URL.trimEnd('/') + path
    }

    /** IronWatch pages load here; anything else (WhatsApp share, vendor docs) opens outside the app. */
    private fun openUrl(url: Uri, view: WebView): Boolean {
        if (url.host == base.host && url.port == base.port) {
            if (view !== web) web.loadUrl(url.toString())
            return view !== web
        }
        try {
            startActivity(Intent(Intent.ACTION_VIEW, url))
        } catch (_: ActivityNotFoundException) {
        }
        return true
    }

    private fun showOffline(show: Boolean) {
        offline.visibility = if (show) View.VISIBLE else View.GONE
        refresh.visibility = if (show) View.GONE else View.VISIBLE
        refresh.isRefreshing = false
    }

    // ── Light / dark bars ────────────────────────────────────────────────

    private fun systemDark() = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

    /** Status bar, navigation bar and the page's backdrop in the page's own colours (no white flash between pages). */
    private fun applyTheme(theme: String) {
        val dark = theme == "dark"
        val bg = Color.parseColor(if (dark) "#070B14" else "#F8FAFC")
        window.statusBarColor = bg
        window.navigationBarColor = bg
        findViewById<View>(R.id.root).setBackgroundColor(bg)
        web.setBackgroundColor(bg)
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = !dark
            isAppearanceLightNavigationBars = !dark
        }
        prefs.edit().putString("theme", theme).apply()
    }

    /** Consoles keep the screen on; pages can also ask for it */
    private fun updateKeepAwake(url: String?) {
        val on = keepAwakeRequested || (url?.contains("/console/") == true)
        if (on) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

    // ── App lock ─────────────────────────────────────────────────────────

    private fun canLock() = BiometricManager.from(this).canAuthenticate(BIOMETRIC_WEAK or DEVICE_CREDENTIAL) == BiometricManager.BIOMETRIC_SUCCESS

    /** On by default when the phone has a screen lock; Settings → Mobile app switches it */
    private fun lockEnabled() = prefs.getBoolean("lock", true)

    private fun showLock() {
        locked = true
        lock.visibility = View.VISIBLE
        // Nothing of the page shows while locked
        window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)
        handler.postDelayed({ if (locked) promptUnlock() }, 600)
    }

    private fun promptUnlock() {
        if (!locked) return
        val prompt = BiometricPrompt(this, ContextCompat.getMainExecutor(this), object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                locked = false
                lock.visibility = View.GONE
                window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
            }
            // Cancelled or failed: the lock screen stays, with its Unlock button
        })
        prompt.authenticate(
            BiometricPrompt.PromptInfo.Builder()
                .setTitle(getString(R.string.unlock_title))
                .setSubtitle(getString(R.string.unlock_text))
                .setAllowedAuthenticators(BIOMETRIC_WEAK or DEVICE_CREDENTIAL)
                .build(),
        )
    }

    // ── Certificate, downloads ───────────────────────────────────────────

    private fun isIronWatchCert(cert: SslCertificate?): Boolean {
        val pinned = BuildConfig.CERT_SHA256.replace(":", "").lowercase()
        if (cert == null || pinned.isEmpty()) return false
        val der = SslCertificate.saveState(cert).getByteArray("x509-certificate") ?: return false
        val x509 = CertificateFactory.getInstance("X.509").generateCertificate(ByteArrayInputStream(der))
        val sha = MessageDigest.getInstance("SHA-256").digest(x509.encoded).joinToString("") { "%02x".format(it) }
        return sha == pinned
    }

    private fun download(url: String, userAgent: String, contentDisposition: String?, mimeType: String?) {
        if (url.startsWith("blob:") || url.startsWith("data:")) {
            // Files the page made itself (reports): the page hands them over as base64
            val js = """
                (async () => {
                  const b = await (await fetch('$url')).blob();
                  const r = new FileReader();
                  r.onloadend = () => IronWatchAndroid.saveFile(document.title.replace(/[^\w .-]/g, '') + '-download', b.type, r.result.split(',')[1]);
                  r.readAsDataURL(b);
                })();
            """.trimIndent()
            web.evaluateJavascript(js, null)
            return
        }
        val name = URLUtil.guessFileName(url, contentDisposition, mimeType)
        val req = DownloadManager.Request(Uri.parse(url))
            .setMimeType(mimeType)
            .addRequestHeader("Cookie", CookieManager.getInstance().getCookie(url) ?: "")
            .addRequestHeader("User-Agent", userAgent)
            .setTitle(name)
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name)
        (getSystemService(DOWNLOAD_SERVICE) as DownloadManager).enqueue(req)
        Toast.makeText(this, getString(R.string.downloading, name), Toast.LENGTH_SHORT).show()
    }

    /** What the IronWatch pages can ask the app for (window.IronWatchAndroid). */
    inner class Bridge {
        @JavascriptInterface
        fun saveFile(name: String, mime: String, base64: String) {
            val ext = when {
                mime.contains("pdf") -> ".pdf"
                mime.contains("sheet") || mime.contains("excel") -> ".xlsx"
                mime.contains("csv") -> ".csv"
                else -> ""
            }
            val file = if (name.contains('.')) name else name + ext
            val bytes = Base64.decode(base64, Base64.DEFAULT)
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, file)
                put(MediaStore.Downloads.MIME_TYPE, mime.ifBlank { "application/octet-stream" })
            }
            val ok = if (Build.VERSION.SDK_INT >= 29) {
                contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)?.let { uri ->
                    contentResolver.openOutputStream(uri)?.use { it.write(bytes) }
                    true
                } ?: false
            } else {
                val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                runCatching { java.io.File(dir, file).writeBytes(bytes) }.isSuccess
            }
            runOnUiThread { Toast.makeText(this@MainActivity, if (ok) getString(R.string.saved, file) else getString(R.string.save_failed), Toast.LENGTH_SHORT).show() }
        }

        /** Firebase token of this phone, for alert notifications ("" without Firebase). */
        @JavascriptInterface
        fun pushToken(): String = getSharedPreferences("push", MODE_PRIVATE).getString("token", "") ?: ""

        @JavascriptInterface
        fun appVersion(): String = BuildConfig.VERSION_NAME

        @JavascriptInterface
        fun hasPush(): Boolean = BuildConfig.HAS_FIREBASE

        /** The page's theme ("light" / "dark"): bars and backdrop follow it */
        @JavascriptInterface
        fun setTheme(theme: String) {
            runOnUiThread { applyTheme(if (theme == "light") "light" else "dark") }
        }

        @JavascriptInterface
        fun keepAwake(on: Boolean) {
            runOnUiThread {
                keepAwakeRequested = on
                updateKeepAwake(web.url)
            }
        }

        @JavascriptInterface
        fun canAppLock(): Boolean = canLock()

        @JavascriptInterface
        fun appLockEnabled(): Boolean = lockEnabled()

        @JavascriptInterface
        fun setAppLock(on: Boolean) {
            prefs.edit().putBoolean("lock", on).apply()
        }
    }

    companion object {
        /** Away this long → fingerprint / PIN when the app comes back */
        private const val LOCK_AFTER_MS = 5 * 60 * 1000L
    }
}
