package com.goldintelligence.pro

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject

class MainActivity : AppCompatActivity() {

    private lateinit var urlInput: EditText
    private lateinit var tokenInput: EditText
    private lateinit var agentTokenInput: EditText
    private lateinit var voiceEnabledBox: CheckBox
    private lateinit var soundEnabledBox: CheckBox
    private lateinit var vibrationEnabledBox: CheckBox
    private lateinit var statusLabel: TextView
    private lateinit var webView: WebView
    private var voicePreviewEngine: VoiceAlertEngine? = null
    private val httpClient = OkHttpClient()

    private var pendingOverlayPermissionRequest = false
    private var launchMt5AfterOverlayGrant = false

    private val projectionLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK && result.data != null) {
            OverlayPrefs.projectionResultCode = result.resultCode
            OverlayPrefs.projectionData = result.data
            statusLabel.text = "MediaProjection screen capture authorized. Starting service..."
            startFloatingService()
            Mt5AccessibilityService.launchMetaTrader5(this)
        } else {
            statusLabel.setTextColor(0xFFF59E0B.toInt())
            statusLabel.text = "Screen capture permission denied. Floating BUY/SELL overlays can still run in Signal Mode."
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        voicePreviewEngine = VoiceAlertEngine(this)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(0xFF060709.toInt())
            setPadding(20, 20, 20, 12)
        }

        val header = TextView(this).apply {
            text = "GOLD INTELLIGENCE PRO — Android Floating Signal Host"
            setTextColor(0xFFE8C968.toInt())
            textSize = 15f
        }
        root.addView(header)

        urlInput = EditText(this).apply {
            hint = "https://your-gold-intelligence-server"
            setText(OverlayPrefs.getServerUrl(this@MainActivity))
            setTextColor(0xFFF3F4F6.toInt())
            setHintTextColor(0xFF6B7280.toInt())
        }
        root.addView(urlInput)

        tokenInput = EditText(this).apply {
            hint = "Overlay Read Bearer Token (/api/overlay/token)"
            setText(OverlayPrefs.getOverlayToken(this@MainActivity))
            setTextColor(0xFFF3F4F6.toInt())
            setHintTextColor(0xFF6B7280.toInt())
        }
        root.addView(tokenInput)

        agentTokenInput = EditText(this).apply {
            hint = "Mobile Agent Control Token (/api/mobile-agent/token, for Trading Mode)"
            setText(OverlayPrefs.getMobileAgentToken(this@MainActivity))
            setTextColor(0xFFF3F4F6.toInt())
            setHintTextColor(0xFF6B7280.toInt())
        }
        root.addView(agentTokenInput)

        // Row 1: Permissions Checklist
        val permScroll = HorizontalScrollView(this)
        val permRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val btnOverlayPerm = Button(this).apply {
            text = "Overlay Perm"
            setOnClickListener { promptOverlayPermissionWithDialog(launchMt5OnReturn = false) }
        }
        val btnNotifPerm = Button(this).apply {
            text = "Notifications"
            setOnClickListener { requestNotificationPermissionIfNeeded(forceToast = true) }
        }
        val btnAccessibility = Button(this).apply {
            text = "Accessibility"
            setOnClickListener { startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }
        }
        val btnCapture = Button(this).apply {
            text = "Screen Capture"
            setOnClickListener { requestScreenCaptureConsent() }
        }
        val btnBattery = Button(this).apply {
            text = "Battery Exempt"
            setOnClickListener { requestBatteryOptimizationExemption() }
        }
        permRow.addView(btnOverlayPerm)
        permRow.addView(btnNotifPerm)
        permRow.addView(btnAccessibility)
        permRow.addView(btnCapture)
        permRow.addView(btnBattery)
        permScroll.addView(permRow)
        root.addView(permScroll)

        // Row 2: Voice & Alert Controls
        val voiceScroll = HorizontalScrollView(this)
        val voiceRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        voiceEnabledBox = CheckBox(this).apply {
            text = "Voice"
            isChecked = OverlayPrefs.isVoiceEnabled(this@MainActivity)
            setTextColor(0xFFF3F4F6.toInt())
            setOnCheckedChangeListener { _, checked ->
                OverlayPrefs.saveVoicePrefs(
                    this@MainActivity,
                    enabled = checked,
                    language = OverlayPrefs.getVoiceLanguage(this@MainActivity)
                )
            }
        }
        soundEnabledBox = CheckBox(this).apply {
            text = "Sound"
            isChecked = OverlayPrefs.isSoundAlertsEnabled(this@MainActivity)
            setTextColor(0xFFF3F4F6.toInt())
            setOnCheckedChangeListener { _, checked ->
                OverlayPrefs.saveVoicePrefs(
                    this@MainActivity,
                    enabled = voiceEnabledBox.isChecked,
                    language = OverlayPrefs.getVoiceLanguage(this@MainActivity),
                    soundAlertsEnabled = checked
                )
            }
        }
        vibrationEnabledBox = CheckBox(this).apply {
            text = "Vibrate"
            isChecked = OverlayPrefs.isVibrationEnabled(this@MainActivity)
            setTextColor(0xFFF3F4F6.toInt())
            setOnCheckedChangeListener { _, checked ->
                OverlayPrefs.saveVoicePrefs(
                    this@MainActivity,
                    enabled = voiceEnabledBox.isChecked,
                    language = OverlayPrefs.getVoiceLanguage(this@MainActivity),
                    vibrationEnabled = checked
                )
            }
        }
        val btnLang = Button(this).apply {
            text = if (OverlayPrefs.getVoiceLanguage(this@MainActivity) == "sw") "SW" else "EN"
            setOnClickListener {
                val next = if (OverlayPrefs.getVoiceLanguage(this@MainActivity) == "sw") "en" else "sw"
                OverlayPrefs.saveVoicePrefs(this@MainActivity, voiceEnabledBox.isChecked, next)
                text = if (next == "sw") "SW" else "EN"
            }
        }
        val btnVoiceMode = Button(this).apply {
            text = OverlayPrefs.getVoiceDetailLevel(this@MainActivity)
            setOnClickListener {
                val next = if (OverlayPrefs.getVoiceDetailLevel(this@MainActivity) == "QUICK") "DETAILED" else "QUICK"
                OverlayPrefs.saveVoicePrefs(
                    this@MainActivity,
                    enabled = voiceEnabledBox.isChecked,
                    language = OverlayPrefs.getVoiceLanguage(this@MainActivity),
                    detailLevel = next
                )
                text = next
            }
        }
        val btnTestVoice = Button(this).apply {
            text = "Test Voice"
            setOnClickListener { voicePreviewEngine?.testNativeVoice() }
        }
        voiceRow.addView(voiceEnabledBox)
        voiceRow.addView(soundEnabledBox)
        voiceRow.addView(vibrationEnabledBox)
        voiceRow.addView(btnLang)
        voiceRow.addView(btnVoiceMode)
        voiceRow.addView(btnTestVoice)
        voiceScroll.addView(voiceRow)
        root.addView(voiceScroll)

        // Row 3: Dual Overlay Mode & Primary Controls
        val ctrlScroll = HorizontalScrollView(this)
        val ctrlRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val btnStartOverlays = Button(this).apply {
            text = "START OVERLAYS"
            setBackgroundColor(0xFF047857.toInt())
            setTextColor(0xFFFFFFFF.toInt())
            setOnClickListener { startSignalOverlaysFlow() }
        }
        val btnStartPhone = Button(this).apply {
            text = "TRADING ON PHONE"
            setBackgroundColor(0xFF10B981.toInt())
            setTextColor(0xFF041510.toInt())
            setOnClickListener { startTradingOnPhoneFlow() }
        }
        val btnOpMode = Button(this).apply {
            text = if (OverlayPrefs.getOverlayOperationMode(this@MainActivity) == "TRADING_MODE") "TRADING MODE" else "SIGNAL MODE"
            setOnClickListener {
                val next = if (OverlayPrefs.getOverlayOperationMode(this@MainActivity) == "TRADING_MODE") {
                    "SIGNAL_MODE"
                } else {
                    "TRADING_MODE"
                }
                OverlayPrefs.saveOverlaySettings(this@MainActivity, operationMode = next)
                text = if (next == "TRADING_MODE") "TRADING MODE" else "SIGNAL MODE"
                syncOverlaySettingsToServer()
                refreshRunningServiceStyle()
            }
        }
        val btnPanelSize = Button(this).apply {
            text = "SIZE: ${OverlayPrefs.getPanelSize(this@MainActivity)}"
            setOnClickListener {
                val next = when (OverlayPrefs.getPanelSize(this@MainActivity)) {
                    "COMPACT" -> "STANDARD"
                    "STANDARD" -> "LARGE"
                    else -> "COMPACT"
                }
                OverlayPrefs.saveOverlaySettings(this@MainActivity, panelSize = next)
                text = "SIZE: $next"
                syncOverlaySettingsToServer()
                refreshRunningServiceStyle()
            }
        }
        val btnStopService = Button(this).apply {
            text = "STOP"
            setOnClickListener {
                OverlayPrefs.setOverlayEnabled(this@MainActivity, false)
                stopService(Intent(this@MainActivity, FloatingSignalService::class.java))
                statusLabel.text = "Background floating overlay service stopped."
            }
        }
        val btnEmergency = Button(this).apply {
            text = "EMERGENCY STOP"
            setBackgroundColor(0xFFEF4444.toInt())
            setTextColor(0xFFFFFFFF.toInt())
            setOnClickListener { triggerEmergencyStop() }
        }
        ctrlRow.addView(btnStartOverlays)
        ctrlRow.addView(btnStartPhone)
        ctrlRow.addView(btnOpMode)
        ctrlRow.addView(btnPanelSize)
        ctrlRow.addView(btnStopService)
        ctrlRow.addView(btnEmergency)
        ctrlScroll.addView(ctrlRow)
        root.addView(ctrlScroll)

        statusLabel = TextView(this).apply {
            text = buildStatusSummary()
            setTextColor(0xFF9CA3AF.toInt())
            textSize = 12f
        }
        root.addView(statusLabel)

        webView = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                    val uri = request?.url ?: return false
                    return uri.scheme != "https"
                }
            }
        }
        root.addView(webView, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))

        setContentView(root)
        requestNotificationPermissionIfNeeded(forceToast = false)

        val savedUrl = OverlayPrefs.getServerUrl(this)
        if (savedUrl.startsWith("https://")) {
            webView.loadUrl(savedUrl)
        }
    }

    override fun onResume() {
        super.onResume()
        if (pendingOverlayPermissionRequest) {
            pendingOverlayPermissionRequest = false
            if (Settings.canDrawOverlays(this)) {
                statusLabel.setTextColor(0xFF10B981.toInt())
                statusLabel.text = "Display Over Other Apps granted. Starting floating BUY/SELL overlays..."
                if (launchMt5AfterOverlayGrant) {
                    launchMt5AfterOverlayGrant = false
                    startTradingOnPhoneFlow()
                } else if (OverlayPrefs.getServerUrl(this).startsWith("https://") &&
                    OverlayPrefs.getOverlayToken(this).isNotEmpty()
                ) {
                    startFloatingService()
                }
                return
            } else {
                launchMt5AfterOverlayGrant = false
                statusLabel.setTextColor(0xFFEF4444.toInt())
                statusLabel.text = "Overlay permission denied. Grant 'Display over other apps' in Android Settings so BUY & SELL panels float above MetaTrader 5."
                return
            }
        }
        statusLabel.setTextColor(0xFF9CA3AF.toInt())
        statusLabel.text = buildStatusSummary()
    }

    override fun onDestroy() {
        voicePreviewEngine?.shutdown()
        super.onDestroy()
    }

    private fun buildStatusSummary(): String {
        val acc = if (Mt5AccessibilityService.isEnabled()) "ON" else "OFF"
        val cap = if (OverlayPrefs.projectionData != null) "GRANTED" else "NOT SET"
        val ovl = if (Settings.canDrawOverlays(this)) "GRANTED" else "OFF"
        val mode = OverlayPrefs.getOverlayOperationMode(this)
        return "Overlay: $ovl | Mode: $mode | Accessibility: $acc | Capture: $cap"
    }

    private fun promptOverlayPermissionWithDialog(launchMt5OnReturn: Boolean) {
        if (Settings.canDrawOverlays(this)) {
            Toast.makeText(this, "Overlay permission already granted.", Toast.LENGTH_SHORT).show()
            return
        }
        AlertDialog.Builder(this)
            .setTitle("Allow Floating Signal Overlays")
            .setMessage(
                "GOLD INTELLIGENCE PRO needs 'Display over other apps' permission to keep the floating BUY and SELL XAUUSD signal panels visible while you monitor or trade in MetaTrader 5."
            )
            .setPositiveButton("Grant Permission") { _, _ ->
                pendingOverlayPermissionRequest = true
                launchMt5AfterOverlayGrant = launchMt5OnReturn
                startActivity(
                    Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName"))
                )
            }
            .setNegativeButton("Not Now") { _, _ ->
                statusLabel.setTextColor(0xFFEF4444.toInt())
                statusLabel.text = "Overlay permission declined. Background notifications still work, but floating BUY/SELL windows require Display Over Other Apps."
            }
            .show()
    }

    private fun saveInputsOrWarn(): Boolean {
        val url = urlInput.text.toString().trim()
        val overlayToken = tokenInput.text.toString().trim()
        val agentToken = agentTokenInput.text.toString().trim()
        if (!url.startsWith("https://") || overlayToken.isEmpty()) {
            Toast.makeText(this, "Enter valid HTTPS URL and Overlay Read Bearer token", Toast.LENGTH_SHORT).show()
            return false
        }
        OverlayPrefs.saveConfig(this, url, overlayToken, agentToken)
        webView.loadUrl(url)
        return true
    }

    private fun startSignalOverlaysFlow() {
        if (!saveInputsOrWarn()) return
        if (!Settings.canDrawOverlays(this)) {
            promptOverlayPermissionWithDialog(launchMt5OnReturn = false)
            return
        }
        startFloatingService()
    }

    private fun startTradingOnPhoneFlow() {
        if (!saveInputsOrWarn()) return
        if (!Settings.canDrawOverlays(this)) {
            promptOverlayPermissionWithDialog(launchMt5OnReturn = true)
            return
        }
        if (OverlayPrefs.projectionData == null) {
            requestScreenCaptureConsent()
            return
        }
        startFloatingService()
        Mt5AccessibilityService.launchMetaTrader5(this)
    }

    private fun requestScreenCaptureConsent() {
        val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        projectionLauncher.launch(mgr.createScreenCaptureIntent())
    }

    private fun startFloatingService() {
        OverlayPrefs.setOverlayEnabled(this, true)
        val svcIntent = Intent(this, FloatingSignalService::class.java).apply {
            action = FloatingSignalService.ACTION_START
        }
        ContextCompat.startForegroundService(this, svcIntent)
        statusLabel.setTextColor(0xFF10B981.toInt())
        statusLabel.text = "Foreground dual BUY/SELL overlay WebSocket service active."
    }

    private fun refreshRunningServiceStyle() {
        if (!OverlayPrefs.isOverlayEnabled(this)) return
        val svcIntent = Intent(this, FloatingSignalService::class.java).apply {
            action = FloatingSignalService.ACTION_REFRESH_STYLE
        }
        startService(svcIntent)
    }

    private fun syncOverlaySettingsToServer() {
        val url = OverlayPrefs.getServerUrl(this)
        if (!url.startsWith("https://")) return
        Thread {
            runCatching {
                val json = JSONObject().apply {
                    put("floatingModeEnabled", OverlayPrefs.isOverlayEnabled(this@MainActivity))
                    put("backgroundMonitoringEnabled", OverlayPrefs.isOverlayEnabled(this@MainActivity))
                    put("overlayOperationMode", OverlayPrefs.getOverlayOperationMode(this@MainActivity))
                    put("panelSize", OverlayPrefs.getPanelSize(this@MainActivity))
                    put("panelTransparency", OverlayPrefs.getPanelTransparency(this@MainActivity).toDouble())
                    put("autoReconnectEnabled", OverlayPrefs.isAutoReconnectEnabled(this@MainActivity))
                }
                val req = Request.Builder()
                    .url("$url/api/overlay/settings")
                    .post(json.toString().toRequestBody("application/json".toMediaType()))
                    .build()
                httpClient.newCall(req).execute().close()
            }
        }.start()
    }

    private fun triggerEmergencyStop() {
        OverlayPrefs.setOverlayEnabled(this, false)
        voicePreviewEngine?.stopAnnouncement()
        stopService(Intent(this, FloatingSignalService::class.java))
        val url = OverlayPrefs.getServerUrl(this)
        val agentToken = OverlayPrefs.getMobileAgentToken(this)
        if (url.startsWith("https://")) {
            Thread {
                runCatching {
                    val reqBuilder = Request.Builder()
                        .url("$url/api/mobile-agent/emergency-stop")
                        .post("{}".toRequestBody("application/json".toMediaType()))
                    if (agentToken.isNotEmpty()) {
                        reqBuilder.header("Authorization", "Bearer $agentToken")
                    }
                    httpClient.newCall(reqBuilder.build()).execute().close()
                }
            }.start()
        }
        statusLabel.setTextColor(0xFFEF4444.toInt())
        statusLabel.text = "EMERGENCY STOP activated: overlay, capture & voice stopped."
    }

    private fun requestNotificationPermissionIfNeeded(forceToast: Boolean) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED
            ) {
                ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.POST_NOTIFICATIONS), 101)
            } else if (forceToast) {
                Toast.makeText(this, "Notification permission already granted.", Toast.LENGTH_SHORT).show()
            }
        } else if (forceToast) {
            Toast.makeText(this, "Notifications enabled by Android OS version.", Toast.LENGTH_SHORT).show()
        }
    }

    private fun requestBatteryOptimizationExemption() {
        val pm = getSystemService(POWER_SERVICE) as PowerManager
        if (!pm.isIgnoringBatteryOptimizations(packageName)) {
            val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                data = Uri.parse("package:$packageName")
            }
            startActivity(intent)
        } else {
            Toast.makeText(this, "Battery optimization already exempted.", Toast.LENGTH_SHORT).show()
        }
    }
}
