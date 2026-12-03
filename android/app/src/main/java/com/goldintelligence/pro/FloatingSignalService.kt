package com.goldintelligence.pro

import android.Manifest
import android.animation.ObjectAnimator
import android.animation.ValueAnimator
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.graphics.PixelFormat
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import android.view.Gravity
import android.view.LayoutInflater
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.TextView
import android.widget.Toast
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.time.Instant
import java.util.Locale
import java.util.concurrent.TimeUnit

class FloatingSignalService : Service(), SignalWebSocketClient.Listener {

    companion object {
        const val ACTION_START = "com.goldintelligence.pro.ACTION_START_OVERLAY"
        const val ACTION_STOP_MONITORING = "com.goldintelligence.pro.ACTION_STOP_MONITORING"
        const val ACTION_MUTE_VOICE = "com.goldintelligence.pro.ACTION_MUTE_VOICE"
        const val ACTION_EMERGENCY_STOP = "com.goldintelligence.pro.ACTION_EMERGENCY_STOP"
        const val ACTION_REFRESH_STYLE = "com.goldintelligence.pro.ACTION_REFRESH_STYLE"

        private const val FG_CHANNEL_ID = "gip_floating_overlay"
        private const val ALERT_CHANNEL_ID = "gip_signal_alerts"
        private const val FG_NOTIF_ID = 2026
        private const val ALERT_NOTIF_ID = 2027
    }

    private lateinit var windowManager: WindowManager
    private var buyOverlayView: View? = null
    private var buyLayoutParams: WindowManager.LayoutParams? = null
    private var sellOverlayView: View? = null
    private var sellLayoutParams: WindowManager.LayoutParams? = null

    private var buyMinimized = false
    private var sellMinimized = false
    private var buyGlowAnimator: ObjectAnimator? = null
    private var sellGlowAnimator: ObjectAnimator? = null

    private val mainHandler = Handler(Looper.getMainLooper())
    private var wsClient: SignalWebSocketClient? = null
    private var voiceEngine: VoiceAlertEngine? = null
    private var screenCapture: ScreenCaptureManager? = null

    private var latestSnapshot: JSONObject? = null
    private var lastSignalIdReceived: String? = null
    private var lastConfirmedNotifId: String? = null
    private var buyStep2ArmedAlertId: String? = null
    private var sellStep2ArmedAlertId: String? = null
    private var wsConnLabel = "CONNECTING"

    @Volatile
    private var agentLoopRunning = false
    @Volatile
    private var screenLocked = false

    private val httpClient = OkHttpClient.Builder()
        .readTimeout(15, TimeUnit.SECONDS)
        .connectTimeout(15, TimeUnit.SECONDS)
        .build()

    private val expiryWatchdog = object : Runnable {
        override fun run() {
            latestSnapshot?.let { renderDualPanels(it) }
            mainHandler.postDelayed(this, 1500L)
        }
    }

    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            when (intent?.action) {
                Intent.ACTION_SCREEN_OFF -> {
                    screenLocked = true
                    screenCapture?.stop()
                    Thread { runCatching { sendHeartbeatNow() } }.start()
                }
                Intent.ACTION_USER_PRESENT -> {
                    screenLocked = false
                    Thread { runCatching { sendHeartbeatNow() } }.start()
                }
            }
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        windowManager = getSystemService(WINDOW_SERVICE) as WindowManager
        createNotificationChannels()

        val hasProjection = OverlayPrefs.projectionResultCode != null && OverlayPrefs.projectionData != null
        val notif = buildForegroundNotification("Monitoring XAUUSD live WebSocket & dual BUY/SELL overlays...")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val fgType = if (hasProjection && Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC or ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
            } else {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            }
            startForeground(FG_NOTIF_ID, notif, fgType)
        } else {
            startForeground(FG_NOTIF_ID, notif)
        }

        voiceEngine = VoiceAlertEngine(this)
        screenCapture = ScreenCaptureManager(this)
        wsClient = SignalWebSocketClient(this, httpClient, this)

        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_OFF)
            addAction(Intent.ACTION_USER_PRESENT)
        }
        registerReceiver(screenReceiver, filter)

        if (hasProjection) {
            val code = OverlayPrefs.projectionResultCode!!
            val data = OverlayPrefs.projectionData!!
            screenCapture?.start(code, data) {
                Thread { runCatching { sendHeartbeatNow() } }.start()
            }
        }

        if (Settings.canDrawOverlays(this)) {
            attachBuyPanel()
            attachSellPanel()
            applyPanelVisualSettings()
        }

        wsClient?.connect("M1")
        mainHandler.postDelayed(expiryWatchdog, 1500L)
        startAgentLoop()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP_MONITORING -> {
                OverlayPrefs.setOverlayEnabled(this, false)
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_MUTE_VOICE -> {
                val nowMuted = OverlayPrefs.isVoiceEnabled(this)
                OverlayPrefs.saveVoicePrefs(
                    this,
                    enabled = !nowMuted,
                    language = OverlayPrefs.getVoiceLanguage(this)
                )
                if (nowMuted) {
                    voiceEngine?.stopAnnouncement()
                    Toast.makeText(this, "Voice alerts muted.", Toast.LENGTH_SHORT).show()
                } else {
                    Toast.makeText(this, "Voice alerts unmuted.", Toast.LENGTH_SHORT).show()
                }
            }
            ACTION_EMERGENCY_STOP -> {
                executeEmergencyStopFromService()
                return START_NOT_STICKY
            }
            ACTION_REFRESH_STYLE -> {
                applyPanelVisualSettings()
                latestSnapshot?.let { renderDualPanels(it) }
            }
        }
        return START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        if (OverlayPrefs.isOverlayEnabled(this)) {
            val restartIntent = Intent(this, BootRecoveryReceiver::class.java).apply {
                action = "com.goldintelligence.pro.RESTART_OVERLAY"
            }
            val pi = PendingIntent.getBroadcast(
                this,
                404,
                restartIntent,
                PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE
            )
            val am = getSystemService(Context.ALARM_SERVICE) as AlarmManager
            am.setExactAndAllowWhileIdle(
                AlarmManager.ELAPSED_REALTIME_WAKEUP,
                SystemClock.elapsedRealtime() + 2000,
                pi
            )
        }
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        agentLoopRunning = false
        mainHandler.removeCallbacksAndMessages(null)
        buyGlowAnimator?.cancel()
        sellGlowAnimator?.cancel()
        runCatching { unregisterReceiver(screenReceiver) }
        wsClient?.disconnect()
        wsClient = null
        screenCapture?.stop()
        voiceEngine?.shutdown()
        detachBuyPanel()
        detachSellPanel()
        super.onDestroy()
    }

    // --- SignalWebSocketClient.Listener ---

    override fun onConnected() {
        wsConnLabel = "WS LIVE"
        latestSnapshot?.let { renderDualPanels(it) } ?: updateConnectionBadgeOnly("WS LIVE", 0xFF10B981.toInt())
    }

    override fun onOverlaySnapshot(snapshot: JSONObject) {
        latestSnapshot = snapshot
        syncEmbeddedSettings(snapshot)
        renderDualPanels(snapshot)
    }

    override fun onVoiceAlert(alert: JSONObject) {
        voiceEngine?.announceEventObject(alert)
        if (OverlayPrefs.isVibrationEnabled(this)) {
            vibrateNotice()
        }
    }

    override fun onOverlaySettings(settings: JSONObject) {
        OverlayPrefs.saveOverlaySettings(
            context = this,
            operationMode = settings.optString("overlayOperationMode", OverlayPrefs.getOverlayOperationMode(this)),
            panelSize = settings.optString("panelSize", OverlayPrefs.getPanelSize(this)),
            panelTransparency = settings.optDouble("panelTransparency", OverlayPrefs.getPanelTransparency(this).toDouble()).toFloat(),
            autoReconnectEnabled = settings.optBoolean("autoReconnectEnabled", OverlayPrefs.isAutoReconnectEnabled(this))
        )
        applyPanelVisualSettings()
        latestSnapshot?.let { renderDualPanels(it) }
    }

    override fun onDisconnected(reason: String) {
        wsConnLabel = reason
        updateConnectionBadgeOnly(reason, 0xFFEF4444.toInt())
    }

    // --- Dual Panel Inflation & Interactions ---

    private fun attachBuyPanel() {
        if (buyOverlayView != null) return
        val view = LayoutInflater.from(this).inflate(R.layout.overlay_buy_panel, null)
        val (savedX, savedY) = OverlayPrefs.getBuyPanelPos(this)
        val params = createOverlayParams(savedX, savedY)

        val header = view.findViewById<View>(R.id.buyHeader)
        val body = view.findViewById<View>(R.id.buyBody)
        val btnMin = view.findViewById<TextView>(R.id.btnBuyMinimize)
        val btnMute = view.findViewById<TextView>(R.id.btnBuyStopVoice)
        val btnClose = view.findViewById<TextView>(R.id.btnBuyClose)
        val btnTrade = view.findViewById<Button>(R.id.btnBuyTradeAction)
        val btnConfirm = view.findViewById<Button>(R.id.btnBuyConfirmTrade)
        val btnEmergency = view.findViewById<Button>(R.id.btnBuyEmergencyStop)

        btnMin.setOnClickListener {
            buyMinimized = !buyMinimized
            body.visibility = if (buyMinimized) View.GONE else View.VISIBLE
            btnMin.text = if (buyMinimized) "+" else "—"
        }
        btnMute.setOnClickListener {
            voiceEngine?.stopAnnouncement()
            Toast.makeText(this, "Voice silenced.", Toast.LENGTH_SHORT).show()
        }
        btnClose.setOnClickListener {
            detachBuyPanel()
            if (sellOverlayView == null) {
                OverlayPrefs.setOverlayEnabled(this, false)
                stopSelf()
            }
        }
        body.setOnClickListener { openDashboard() }

        btnTrade.setOnClickListener {
            val sig = latestSnapshot?.optJSONObject("signal") ?: return@setOnClickListener
            val alertId = sig.optString("alertId", "")
            val lots = sig.optDouble("recommendedLots", 0.01)
            val sl = sig.optDouble("stopLoss", 0.0)
            val tp = sig.optDouble("tp1", 0.0)
            buyStep2ArmedAlertId = alertId
            btnConfirm.text = String.format(Locale.US, "CONFIRM BUY %.2fL · SL %.2f · TP %.2f", lots, sl, tp)
            btnConfirm.visibility = View.VISIBLE
        }
        btnConfirm.setOnClickListener {
            val sig = latestSnapshot?.optJSONObject("signal") ?: return@setOnClickListener
            val alertId = sig.optString("alertId", "")
            if (alertId.isEmpty() || alertId != buyStep2ArmedAlertId) {
                btnConfirm.visibility = View.GONE
                Toast.makeText(this, "Signal updated; review before confirming.", Toast.LENGTH_SHORT).show()
                return@setOnClickListener
            }
            val lots = sig.optDouble("recommendedLots", 0.01)
            btnConfirm.isEnabled = false
            btnConfirm.text = "SUBMITTING TO SERVER..."
            submitManualOverlayOrder("BUY", alertId, lots)
        }
        btnEmergency.setOnClickListener { executeEmergencyStopFromService() }

        attachBoundedDragListener(header, view, params) { x, y ->
            OverlayPrefs.saveBuyPanelPos(this, x, y)
        }

        windowManager.addView(view, params)
        buyOverlayView = view
        buyLayoutParams = params
    }

    private fun attachSellPanel() {
        if (sellOverlayView != null) return
        val view = LayoutInflater.from(this).inflate(R.layout.overlay_sell_panel, null)
        val (savedX, savedY) = OverlayPrefs.getSellPanelPos(this)
        val params = createOverlayParams(savedX, savedY)

        val header = view.findViewById<View>(R.id.sellHeader)
        val body = view.findViewById<View>(R.id.sellBody)
        val btnMin = view.findViewById<TextView>(R.id.btnSellMinimize)
        val btnMute = view.findViewById<TextView>(R.id.btnSellStopVoice)
        val btnClose = view.findViewById<TextView>(R.id.btnSellClose)
        val btnTrade = view.findViewById<Button>(R.id.btnSellTradeAction)
        val btnConfirm = view.findViewById<Button>(R.id.btnSellConfirmTrade)
        val btnEmergency = view.findViewById<Button>(R.id.btnSellEmergencyStop)

        btnMin.setOnClickListener {
            sellMinimized = !sellMinimized
            body.visibility = if (sellMinimized) View.GONE else View.VISIBLE
            btnMin.text = if (sellMinimized) "+" else "—"
        }
        btnMute.setOnClickListener {
            voiceEngine?.stopAnnouncement()
            Toast.makeText(this, "Voice silenced.", Toast.LENGTH_SHORT).show()
        }
        btnClose.setOnClickListener {
            detachSellPanel()
            if (buyOverlayView == null) {
                OverlayPrefs.setOverlayEnabled(this, false)
                stopSelf()
            }
        }
        body.setOnClickListener { openDashboard() }

        btnTrade.setOnClickListener {
            val sig = latestSnapshot?.optJSONObject("signal") ?: return@setOnClickListener
            val alertId = sig.optString("alertId", "")
            val lots = sig.optDouble("recommendedLots", 0.01)
            val sl = sig.optDouble("stopLoss", 0.0)
            val tp = sig.optDouble("tp1", 0.0)
            sellStep2ArmedAlertId = alertId
            btnConfirm.text = String.format(Locale.US, "CONFIRM SELL %.2fL · SL %.2f · TP %.2f", lots, sl, tp)
            btnConfirm.visibility = View.VISIBLE
        }
        btnConfirm.setOnClickListener {
            val sig = latestSnapshot?.optJSONObject("signal") ?: return@setOnClickListener
            val alertId = sig.optString("alertId", "")
            if (alertId.isEmpty() || alertId != sellStep2ArmedAlertId) {
                btnConfirm.visibility = View.GONE
                Toast.makeText(this, "Signal updated; review before confirming.", Toast.LENGTH_SHORT).show()
                return@setOnClickListener
            }
            val lots = sig.optDouble("recommendedLots", 0.01)
            btnConfirm.isEnabled = false
            btnConfirm.text = "SUBMITTING TO SERVER..."
            submitManualOverlayOrder("SELL", alertId, lots)
        }
        btnEmergency.setOnClickListener { executeEmergencyStopFromService() }

        attachBoundedDragListener(header, view, params) { x, y ->
            OverlayPrefs.saveSellPanelPos(this, x, y)
        }

        windowManager.addView(view, params)
        sellOverlayView = view
        sellLayoutParams = params
    }

    private fun detachBuyPanel() {
        buyOverlayView?.let { runCatching { windowManager.removeView(it) } }
        buyOverlayView = null
        buyLayoutParams = null
    }

    private fun detachSellPanel() {
        sellOverlayView?.let { runCatching { windowManager.removeView(it) } }
        sellOverlayView = null
        sellLayoutParams = null
    }

    private fun createOverlayParams(posX: Int, posY: Int): WindowManager.LayoutParams {
        val dm = resources.displayMetrics
        val maxX = (dm.widthPixels - dpToPx(180)).coerceAtLeast(0)
        val maxY = (dm.heightPixels - dpToPx(160)).coerceAtLeast(0)
        return WindowManager.LayoutParams(
            dpToPx(panelWidthDp()),
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = posX.coerceIn(0, maxX)
            y = posY.coerceIn(0, maxY)
        }
    }

    private fun attachBoundedDragListener(
        dragHandle: View,
        panelView: View,
        params: WindowManager.LayoutParams,
        onSavePosition: (Int, Int) -> Unit
    ) {
        dragHandle.setOnTouchListener(object : View.OnTouchListener {
            private var startX = 0
            private var startY = 0
            private var touchX = 0f
            private var touchY = 0f

            override fun onTouch(v: View?, event: MotionEvent): Boolean {
                val dm = resources.displayMetrics
                val panelW = panelView.width.takeIf { it > 0 } ?: dpToPx(panelWidthDp())
                val panelH = panelView.height.takeIf { it > 0 } ?: dpToPx(140)
                val maxX = (dm.widthPixels - panelW).coerceAtLeast(0)
                val maxY = (dm.heightPixels - panelH).coerceAtLeast(0)

                when (event.action) {
                    MotionEvent.ACTION_DOWN -> {
                        startX = params.x
                        startY = params.y
                        touchX = event.rawX
                        touchY = event.rawY
                        return true
                    }
                    MotionEvent.ACTION_MOVE -> {
                        params.x = (startX + (event.rawX - touchX).toInt()).coerceIn(0, maxX)
                        params.y = (startY + (event.rawY - touchY).toInt()).coerceIn(0, maxY)
                        runCatching { windowManager.updateViewLayout(panelView, params) }
                        return true
                    }
                    MotionEvent.ACTION_UP -> {
                        onSavePosition(params.x, params.y)
                        return true
                    }
                }
                return false
            }
        })
    }

    private fun panelWidthDp(): Int = when (OverlayPrefs.getPanelSize(this)) {
        "COMPACT" -> 184
        "LARGE" -> 276
        else -> 228
    }

    private fun dpToPx(dp: Int): Int =
        (dp * resources.displayMetrics.density).toInt()

    private fun applyPanelVisualSettings() {
        val size = OverlayPrefs.getPanelSize(this)
        val alpha = OverlayPrefs.getPanelTransparency(this)
        val widthPx = dpToPx(panelWidthDp())
        val isCompact = size == "COMPACT"

        buyOverlayView?.let { v ->
            v.alpha = alpha
            v.findViewById<View>(R.id.buyMetaRow).visibility = if (isCompact) View.GONE else View.VISIBLE
            v.findViewById<View>(R.id.tvBuyTapHint).visibility = if (isCompact) View.GONE else View.VISIBLE
            buyLayoutParams?.let { p ->
                p.width = widthPx
                runCatching { windowManager.updateViewLayout(v, p) }
            }
        }
        sellOverlayView?.let { v ->
            v.alpha = alpha
            v.findViewById<View>(R.id.sellMetaRow).visibility = if (isCompact) View.GONE else View.VISIBLE
            v.findViewById<View>(R.id.tvSellTapHint).visibility = if (isCompact) View.GONE else View.VISIBLE
            sellLayoutParams?.let { p ->
                p.width = widthPx
                runCatching { windowManager.updateViewLayout(v, p) }
            }
        }
    }

    private fun syncEmbeddedSettings(snapshot: JSONObject) {
        snapshot.optJSONObject("voiceSettings")?.let { vs ->
            OverlayPrefs.saveVoicePrefs(
                context = this,
                enabled = vs.optBoolean("enabled", OverlayPrefs.isVoiceEnabled(this)),
                language = vs.optString("language", OverlayPrefs.getVoiceLanguage(this)),
                speed = vs.optDouble("speed", OverlayPrefs.getVoiceSpeed(this).toDouble()).toFloat(),
                repetitions = vs.optInt("repetitions", OverlayPrefs.getVoiceRepetitions(this)),
                detailLevel = vs.optString("detailLevel", OverlayPrefs.getVoiceDetailLevel(this)),
                volume = vs.optDouble("volume", OverlayPrefs.getVoiceVolume(this).toDouble()).toFloat(),
                soundAlertsEnabled = vs.optBoolean("soundAlertsEnabled", OverlayPrefs.isSoundAlertsEnabled(this)),
                vibrationEnabled = vs.optBoolean("vibrationEnabled", OverlayPrefs.isVibrationEnabled(this)),
                quietHoursEnabled = vs.optBoolean("quietHoursEnabled", OverlayPrefs.isQuietHoursEnabled(this)),
                quietHoursStart = vs.optString("quietHoursStart", OverlayPrefs.getQuietHoursStart(this)),
                quietHoursEnd = vs.optString("quietHoursEnd", OverlayPrefs.getQuietHoursEnd(this))
            )
        }
        snapshot.optJSONObject("overlaySettings")?.let { os ->
            val prevSize = OverlayPrefs.getPanelSize(this)
            val prevAlpha = OverlayPrefs.getPanelTransparency(this)
            val nextSize = os.optString("panelSize", prevSize)
            val nextAlpha = os.optDouble("panelTransparency", prevAlpha.toDouble()).toFloat()
            OverlayPrefs.saveOverlaySettings(
                context = this,
                operationMode = os.optString("overlayOperationMode", OverlayPrefs.getOverlayOperationMode(this)),
                panelSize = nextSize,
                panelTransparency = nextAlpha,
                autoReconnectEnabled = os.optBoolean("autoReconnectEnabled", OverlayPrefs.isAutoReconnectEnabled(this))
            )
            if (prevSize != nextSize || kotlin.math.abs(prevAlpha - nextAlpha) > 0.02f) {
                applyPanelVisualSettings()
            }
        }
    }

    private fun isSignalExpired(expiresAtIso: String?): Boolean {
        if (expiresAtIso.isNullOrBlank()) return false
        return try {
            Instant.now().isAfter(Instant.parse(expiresAtIso))
        } catch (_: Exception) {
            false
        }
    }

    private fun renderDualPanels(obj: JSONObject) {
        val mid = if (obj.isNull("mid")) null else obj.optDouble("mid")
        val health = obj.optString("healthStatus", "UNKNOWN")
        val priceText = if (mid != null) String.format(Locale.US, "$%,.2f", mid) else "—"
        val connText = if (wsConnLabel == "WS LIVE") health else wsConnLabel
        val connColor = when {
            wsConnLabel != "WS LIVE" -> 0xFFEF4444.toInt()
            health == "LIVE" -> 0xFF10B981.toInt()
            health == "STALE" || health == "DELAYED" -> 0xFFF59E0B.toInt()
            else -> 0xFFEF4444.toInt()
        }

        val sig = obj.optJSONObject("signal")
        val exec = obj.optJSONObject("execution")
        val emergencyStopped = exec?.optBoolean("emergencyStop", false) == true
        val tradingMode = OverlayPrefs.getOverlayOperationMode(this) == "TRADING_MODE"

        val alertId = sig?.optString("alertId", "") ?: ""
        if (alertId.isNotEmpty()) {
            lastSignalIdReceived = alertId
        }
        val expiresAt = sig?.optString("expiresAt", "")
        val expired = isSignalExpired(expiresAt)

        val buyPct = sig?.optDouble("buyPowerPct", 50.0) ?: 50.0
        val sellPct = sig?.optDouble("sellPowerPct", 50.0) ?: 50.0
        val score = sig?.optDouble("confluenceScore", 0.0) ?: 0.0
        val pips = sig?.optDouble("projectedMovePips", 0.0) ?: 0.0
        val rawButtonState = sig?.optString("buttonState", "WAITING") ?: "WAITING"
        val decision = sig?.optString("decision", "WAIT") ?: "WAIT"
        val effectiveButtonState = if (expired && rawButtonState == "CONFIRMED") "WAIT" else rawButtonState

        val buyConfirmed = !expired && effectiveButtonState == "CONFIRMED" && decision == "BUY"
        val sellConfirmed = !expired && effectiveButtonState == "CONFIRMED" && decision == "SELL"

        val buyStatusText = when {
            emergencyStopped -> "STOPPED"
            expired -> "WAIT (TTL)"
            buyConfirmed -> "CONFIRMED BUY"
            effectiveButtonState == "ANALYZING" && buyPct >= sellPct -> "ANALYZING"
            effectiveButtonState == "NO_TRADE" -> "NO TRADE"
            else -> "WAITING"
        }

        val sellStatusText = when {
            emergencyStopped -> "STOPPED"
            expired -> "WAIT (TTL)"
            sellConfirmed -> "CONFIRMED SELL"
            effectiveButtonState == "ANALYZING" && sellPct > buyPct -> "ANALYZING"
            effectiveButtonState == "NO_TRADE" -> "NO TRADE"
            else -> "WAITING"
        }

        // Render BUY panel
        buyOverlayView?.let { v ->
            v.findViewById<TextView>(R.id.tvBuyMidPrice).text = priceText
            val tvConn = v.findViewById<TextView>(R.id.tvBuyConn)
            tvConn.text = connText
            tvConn.setTextColor(connColor)

            v.findViewById<TextView>(R.id.tvBuyStrengthPct).text = String.format(Locale.US, "%.1f%%", buyPct)
            val tvStat = v.findViewById<TextView>(R.id.tvBuyStatusLabel)
            tvStat.text = buyStatusText
            tvStat.setTextColor(if (buyConfirmed) 0xFF6EE7B7.toInt() else 0xFFD1FAE5.toInt())
            v.findViewById<TextView>(R.id.tvBuyQualityScore).text = String.format(Locale.US, "Score: %.1f/10", score)
            v.findViewById<TextView>(R.id.tvBuyTargetPips).text =
                if (buyConfirmed || buyPct >= sellPct) String.format(Locale.US, "+%.1f pips", pips) else "Standby"

            val btnTrade = v.findViewById<Button>(R.id.btnBuyTradeAction)
            val btnConfirm = v.findViewById<Button>(R.id.btnBuyConfirmTrade)
            val btnEmergency = v.findViewById<Button>(R.id.btnBuyEmergencyStop)

            if (tradingMode && buyConfirmed && !emergencyStopped && health == "LIVE") {
                btnTrade.visibility = View.VISIBLE
                btnEmergency.visibility = View.VISIBLE
                if (buyStep2ArmedAlertId != alertId) {
                    btnConfirm.visibility = View.GONE
                    btnConfirm.isEnabled = true
                }
            } else {
                btnTrade.visibility = View.GONE
                btnConfirm.visibility = View.GONE
                btnConfirm.isEnabled = true
                btnEmergency.visibility = if (tradingMode && !emergencyStopped) View.VISIBLE else View.GONE
                buyStep2ArmedAlertId = null
            }
            updatePanelGlow(v, isBuy = true, active = buyConfirmed)
        }

        // Render SELL panel
        sellOverlayView?.let { v ->
            v.findViewById<TextView>(R.id.tvSellMidPrice).text = priceText
            val tvConn = v.findViewById<TextView>(R.id.tvSellConn)
            tvConn.text = connText
            tvConn.setTextColor(connColor)

            v.findViewById<TextView>(R.id.tvSellStrengthPct).text = String.format(Locale.US, "%.1f%%", sellPct)
            val tvStat = v.findViewById<TextView>(R.id.tvSellStatusLabel)
            tvStat.text = sellStatusText
            tvStat.setTextColor(if (sellConfirmed) 0xFFFCA5A5.toInt() else 0xFFFEE2E2.toInt())
            v.findViewById<TextView>(R.id.tvSellQualityScore).text = String.format(Locale.US, "Score: %.1f/10", score)
            v.findViewById<TextView>(R.id.tvSellTargetPips).text =
                if (sellConfirmed || sellPct > buyPct) String.format(Locale.US, "+%.1f pips", pips) else "Standby"

            val btnTrade = v.findViewById<Button>(R.id.btnSellTradeAction)
            val btnConfirm = v.findViewById<Button>(R.id.btnSellConfirmTrade)
            val btnEmergency = v.findViewById<Button>(R.id.btnSellEmergencyStop)

            if (tradingMode && sellConfirmed && !emergencyStopped && health == "LIVE") {
                btnTrade.visibility = View.VISIBLE
                btnEmergency.visibility = View.VISIBLE
                if (sellStep2ArmedAlertId != alertId) {
                    btnConfirm.visibility = View.GONE
                    btnConfirm.isEnabled = true
                }
            } else {
                btnTrade.visibility = View.GONE
                btnConfirm.visibility = View.GONE
                btnConfirm.isEnabled = true
                btnEmergency.visibility = if (tradingMode && !emergencyStopped) View.VISIBLE else View.GONE
                sellStep2ArmedAlertId = null
            }
            updatePanelGlow(v, isBuy = false, active = sellConfirmed)
        }

        // Update persistent & high-priority notifications when newly confirmed
        if ((buyConfirmed || sellConfirmed) && alertId.isNotEmpty() && alertId != lastConfirmedNotifId) {
            lastConfirmedNotifId = alertId
            val nm = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
            val summary = String.format(
                Locale.US,
                "%s CONFIRMED · Score %.1f/10 · Target +%.1f pips",
                decision,
                score,
                pips
            )
            nm.notify(FG_NOTIF_ID, buildForegroundNotification(summary))
            pushHighPrioritySignalNotification(decision, priceText, score, pips)
        }
    }

    private fun updatePanelGlow(view: View, isBuy: Boolean, active: Boolean) {
        val baseAlpha = OverlayPrefs.getPanelTransparency(this)
        val existing = if (isBuy) buyGlowAnimator else sellGlowAnimator
        if (active) {
            if (existing == null || !existing.isRunning) {
                val anim = ObjectAnimator.ofFloat(view, View.ALPHA, (baseAlpha * 0.72f).coerceAtLeast(0.35f), 1.0f).apply {
                    duration = 650
                    repeatMode = ValueAnimator.REVERSE
                    repeatCount = ValueAnimator.INFINITE
                    start()
                }
                if (isBuy) buyGlowAnimator = anim else sellGlowAnimator = anim
            }
        } else {
            existing?.cancel()
            if (isBuy) buyGlowAnimator = null else sellGlowAnimator = null
            view.alpha = baseAlpha
        }
    }

    private fun updateConnectionBadgeOnly(label: String, color: Int) {
        buyOverlayView?.findViewById<TextView>(R.id.tvBuyConn)?.apply {
            text = label
            setTextColor(color)
        }
        sellOverlayView?.findViewById<TextView>(R.id.tvSellConn)?.apply {
            text = label
            setTextColor(color)
        }
    }

    private fun submitManualOverlayOrder(side: String, signalId: String, lots: Double) {
        val baseUrl = OverlayPrefs.getServerUrl(this)
        val controlToken = OverlayPrefs.getMobileAgentToken(this)
        if (!baseUrl.startsWith("https://") || controlToken.isEmpty()) {
            Toast.makeText(
                this,
                "Mobile-Agent Control Bearer token required for Trading Mode order initiation.",
                Toast.LENGTH_LONG
            ).show()
            resetStep2Buttons()
            return
        }

        Thread {
            try {
                val payload = JSONObject().apply {
                    put("timeframe", "M1")
                    put("side", side)
                    put("signalId", signalId)
                    put("confirmedStep2", true)
                    put("requestedLots", lots)
                }
                val req = Request.Builder()
                    .url("$baseUrl/api/overlay/order")
                    .header("Authorization", "Bearer $controlToken")
                    .post(payload.toString().toRequestBody("application/json".toMediaType()))
                    .build()
                httpClient.newCall(req).execute().use { resp ->
                    val raw = resp.body?.string() ?: "{}"
                    val json = JSONObject(raw)
                    val ok = resp.isSuccessful && json.optBoolean("ok", false)
                    val msg = if (ok) {
                        val receipt = json.optJSONObject("receipt")
                        val status = receipt?.optString("status", "SUBMITTED") ?: "SUBMITTED"
                        "Order $side: $status"
                    } else {
                        json.optString("error", "Order rejected (${resp.code})")
                    }
                    mainHandler.post {
                        Toast.makeText(this, msg, Toast.LENGTH_LONG).show()
                        resetStep2Buttons()
                    }
                }
            } catch (ex: Exception) {
                mainHandler.post {
                    Toast.makeText(this, "Order submission error: ${ex.message}", Toast.LENGTH_LONG).show()
                    resetStep2Buttons()
                }
            }
        }.start()
    }

    private fun resetStep2Buttons() {
        buyStep2ArmedAlertId = null
        sellStep2ArmedAlertId = null
        buyOverlayView?.findViewById<Button>(R.id.btnBuyConfirmTrade)?.apply {
            isEnabled = true
            visibility = View.GONE
        }
        sellOverlayView?.findViewById<Button>(R.id.btnSellConfirmTrade)?.apply {
            isEnabled = true
            visibility = View.GONE
        }
    }

    private fun executeEmergencyStopFromService() {
        OverlayPrefs.setOverlayEnabled(this, false)
        voiceEngine?.stopAnnouncement()
        val url = OverlayPrefs.getServerUrl(this)
        val agentToken = OverlayPrefs.getMobileAgentToken(this)
        if (url.startsWith("https://")) {
            Thread {
                runCatching {
                    val builder = Request.Builder()
                        .url("$url/api/mobile-agent/emergency-stop")
                        .post("{}".toRequestBody("application/json".toMediaType()))
                    if (agentToken.isNotEmpty()) {
                        builder.header("Authorization", "Bearer $agentToken")
                    }
                    httpClient.newCall(builder.build()).execute().close()
                }
            }.start()
        }
        Toast.makeText(this, "EMERGENCY STOP activated.", Toast.LENGTH_LONG).show()
        stopSelf()
    }

    private fun openDashboard() {
        val launch = Intent(this, MainActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        }
        startActivity(launch)
    }

    // --- Mobile Agent Loop & Extended Heartbeat ---

    private fun startAgentLoop() {
        agentLoopRunning = true
        Thread {
            while (agentLoopRunning) {
                runCatching {
                    sendHeartbeatNow()
                    observeAndExecuteNextStep()
                }
                Thread.sleep(3500)
            }
        }.start()
    }

    private fun sendHeartbeatNow() {
        val baseUrl = OverlayPrefs.getServerUrl(this)
        val agentToken = OverlayPrefs.getMobileAgentToken(this)
        if (!baseUrl.startsWith("https://") || agentToken.isEmpty()) return

        val pm = getSystemService(POWER_SERVICE) as PowerManager
        val unlocked = !screenLocked && pm.isInteractive
        val acc = Mt5AccessibilityService.instance
        val mt5PkgInstalled = packageManager.getLaunchIntentForPackage(Mt5AccessibilityService.MT5_PACKAGE) != null
        val notifGranted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
        val batteryExempt = pm.isIgnoringBatteryOptimizations(packageName)

        val body = JSONObject().apply {
            put("deviceModel", "${Build.MANUFACTURER} ${Build.MODEL}")
            put("accessibilityEnabled", Mt5AccessibilityService.isEnabled())
            put("mediaProjectionActive", screenCapture?.isActive == true)
            put("overlayPermissionGranted", Settings.canDrawOverlays(this@FloatingSignalService))
            put("overlayRunning", buyOverlayView != null || sellOverlayView != null)
            put("notificationPermissionGranted", notifGranted)
            put("batteryOptimizationExempt", batteryExempt)
            put("androidVersion", "Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})")
            put("lastSignalIdReceived", lastSignalIdReceived ?: JSONObject.NULL)
            put("screenUnlocked", unlocked)
            put("mt5Installed", mt5PkgInstalled)
            put("mt5Foreground", acc?.lastObservedPackage == Mt5AccessibilityService.MT5_PACKAGE)
        }

        val req = Request.Builder()
            .url("$baseUrl/api/mobile-agent/heartbeat")
            .header("Authorization", "Bearer $agentToken")
            .post(body.toString().toRequestBody("application/json".toMediaType()))
            .build()
        httpClient.newCall(req).execute().close()
    }

    private fun observeAndExecuteNextStep() {
        val baseUrl = OverlayPrefs.getServerUrl(this)
        val agentToken = OverlayPrefs.getMobileAgentToken(this)
        if (!baseUrl.startsWith("https://") || agentToken.isEmpty()) return
        if (screenLocked) return

        val acc = Mt5AccessibilityService.instance ?: return
        val (pkg, nodes) = acc.collectVisibleUiNodes(120)
        val jpegB64 = screenCapture?.captureJpegBase64(60)

        val body = JSONObject().apply {
            put("detectedAppPackage", pkg ?: JSONObject.NULL)
            put("uiNodes", nodes)
            if (jpegB64 != null) {
                put("screenshotBase64", jpegB64)
                put("screenshotMimeType", "image/jpeg")
                put("useGeminiVision", true)
            }
            put("timeframe", "M1")
        }

        val req = Request.Builder()
            .url("$baseUrl/api/mobile-agent/observe")
            .header("Authorization", "Bearer $agentToken")
            .post(body.toString().toRequestBody("application/json".toMediaType()))
            .build()

        httpClient.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) return
            val json = JSONObject(resp.body?.string() ?: return)
            val nextCmd = json.optJSONObject("nextCommand") ?: return
            val cmdId = nextCmd.optString("commandId", "")
            val (dispatched, note) = acc.executeActionCommand(nextCmd)

            val report = JSONObject().apply {
                put("commandId", cmdId)
                put("dispatched", dispatched)
                if (!dispatched) put("uncertainReason", note)
                if (nextCmd.has("alertId")) put("alertId", nextCmd.optString("alertId"))
                if (nextCmd.has("side")) put("side", nextCmd.optString("side"))
            }
            val repReq = Request.Builder()
                .url("$baseUrl/api/mobile-agent/dispatch-result")
                .header("Authorization", "Bearer $agentToken")
                .post(report.toString().toRequestBody("application/json".toMediaType()))
                .build()
            httpClient.newCall(repReq).execute().close()
        }
    }

    private fun vibrateNotice() {
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vm = getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager
                vm.defaultVibrator.vibrate(VibrationEffect.createOneShot(240, VibrationEffect.DEFAULT_AMPLITUDE))
            } else {
                @Suppress("DEPRECATION")
                val vib = getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
                vib.vibrate(VibrationEffect.createOneShot(240, VibrationEffect.DEFAULT_AMPLITUDE))
            }
        }
    }

    private fun createNotificationChannels() {
        val nm = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
        val fgChannel = NotificationChannel(
            FG_CHANNEL_ID,
            getString(R.string.channel_name),
            NotificationManager.IMPORTANCE_LOW
        )
        val alertChannel = NotificationChannel(
            ALERT_CHANNEL_ID,
            getString(R.string.signal_alert_channel_name),
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            enableVibration(true)
        }
        nm.createNotificationChannel(fgChannel)
        nm.createNotificationChannel(alertChannel)
    }

    private fun buildForegroundNotification(text: String): Notification {
        val openIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE
        )
        val stopIntent = PendingIntent.getService(
            this,
            10,
            Intent(this, FloatingSignalService::class.java).apply { action = ACTION_STOP_MONITORING },
            PendingIntent.FLAG_IMMUTABLE
        )
        val muteIntent = PendingIntent.getService(
            this,
            11,
            Intent(this, FloatingSignalService::class.java).apply { action = ACTION_MUTE_VOICE },
            PendingIntent.FLAG_IMMUTABLE
        )
        val emergIntent = PendingIntent.getService(
            this,
            12,
            Intent(this, FloatingSignalService::class.java).apply { action = ACTION_EMERGENCY_STOP },
            PendingIntent.FLAG_IMMUTABLE
        )

        return NotificationCompat.Builder(this, FG_CHANNEL_ID)
            .setContentTitle("GOLD INTELLIGENCE PRO")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentIntent(openIntent)
            .setOngoing(true)
            .addAction(0, "Stop", stopIntent)
            .addAction(0, "Mute", muteIntent)
            .addAction(0, "Emergency Stop", emergIntent)
            .build()
    }

    private fun pushHighPrioritySignalNotification(
        decision: String,
        priceText: String,
        score: Double,
        pips: Double
    ) {
        val openIntent = PendingIntent.getActivity(
            this,
            20,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE
        )
        val notif = NotificationCompat.Builder(this, ALERT_CHANNEL_ID)
            .setContentTitle("XAUUSD $decision CONFIRMED ($priceText)")
            .setContentText(String.format(Locale.US, "Score %.1f/10 · Projected target +%.1f pips", score, pips))
            .setSmallIcon(android.R.drawable.ic_dialog_alert)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(openIntent)
            .build()
        val nm = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(ALERT_NOTIF_ID, notif)
    }
}
