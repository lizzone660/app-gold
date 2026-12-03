package com.goldintelligence.pro

import android.content.Context
import android.os.Handler
import android.os.Looper
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * Authenticated OkHttp WebSocket client connecting to `wss://.../ws/signals?timeframe=M1`.
 * Handles 15s application heartbeats, duplicate voiceAlert event LRU protection,
 * and exponential backoff reconnection when auto-reconnect is enabled.
 */
class SignalWebSocketClient(
    private val context: Context,
    private val httpClient: OkHttpClient,
    private val listener: Listener
) {
    interface Listener {
        fun onConnected()
        fun onOverlaySnapshot(snapshot: JSONObject)
        fun onVoiceAlert(alert: JSONObject)
        fun onOverlaySettings(settings: JSONObject)
        fun onDisconnected(reason: String)
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val seenVoiceAlertIds = LinkedHashSet<String>()
    private val backoffScheduleMs = longArrayOf(2000L, 4000L, 8000L, 15000L, 30000L)

    @Volatile
    private var activeSocket: WebSocket? = null
    @Volatile
    private var closedExplicitly = false
    private var reconnectAttempt = 0
    private var timeframe = "M1"

    private val wsClient: OkHttpClient = httpClient.newBuilder()
        .pingInterval(15, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .build()

    private val heartbeatRunnable = object : Runnable {
        override fun run() {
            val ws = activeSocket
            if (!closedExplicitly && ws != null) {
                try {
                    ws.send(JSONObject().put("type", "ping").toString())
                } catch (_: Exception) {
                }
                mainHandler.postDelayed(this, 15_000L)
            }
        }
    }

    fun connect(timeframe: String = "M1") {
        this.timeframe = timeframe
        closedExplicitly = false
        mainHandler.removeCallbacksAndMessages(null)
        openSocket()
    }

    fun disconnect() {
        closedExplicitly = true
        mainHandler.removeCallbacksAndMessages(null)
        try {
            activeSocket?.close(1000, "Service stopped")
        } catch (_: Exception) {
        }
        activeSocket = null
    }

    private fun openSocket() {
        if (closedExplicitly) return
        val baseUrl = OverlayPrefs.getServerUrl(context)
        val token = OverlayPrefs.getOverlayToken(context)
        if (!baseUrl.startsWith("https://") || token.isEmpty()) {
            mainHandler.post { listener.onDisconnected("NO CONFIG") }
            return
        }

        val wssUrl = baseUrl.replaceFirst(Regex("^https://"), "wss://") +
            "/ws/signals?timeframe=$timeframe"

        val req = Request.Builder()
            .url(wssUrl)
            .header("Authorization", "Bearer $token")
            .build()

        activeSocket?.cancel()
        activeSocket = wsClient.newWebSocket(req, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                reconnectAttempt = 0
                mainHandler.post {
                    listener.onConnected()
                    mainHandler.removeCallbacks(heartbeatRunnable)
                    mainHandler.postDelayed(heartbeatRunnable, 15_000L)
                }
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                try {
                    val envelope = JSONObject(text)
                    val type = envelope.optString("type", "")
                    when (type) {
                        "overlay" -> {
                            val data = envelope.optJSONObject("data") ?: return
                            mainHandler.post { listener.onOverlaySnapshot(data) }
                        }
                        "voiceAlert" -> {
                            val data = envelope.optJSONObject("data") ?: return
                            val eventId = data.optString("id", "")
                            if (eventId.isNotEmpty()) {
                                synchronized(seenVoiceAlertIds) {
                                    if (seenVoiceAlertIds.contains(eventId)) return
                                    seenVoiceAlertIds.add(eventId)
                                    if (seenVoiceAlertIds.size > 120) {
                                        val oldest = seenVoiceAlertIds.firstOrNull()
                                        if (oldest != null) seenVoiceAlertIds.remove(oldest)
                                    }
                                }
                                webSocket.send(
                                    JSONObject()
                                        .put("type", "ack")
                                        .put("eventId", eventId)
                                        .toString()
                                )
                            }
                            mainHandler.post { listener.onVoiceAlert(data) }
                        }
                        "overlaySettings" -> {
                            val data = envelope.optJSONObject("data") ?: return
                            mainHandler.post { listener.onOverlaySettings(data) }
                        }
                        "hello" -> {
                            mainHandler.post { listener.onConnected() }
                        }
                    }
                } catch (_: Exception) {
                    // Ignore malformed frame safely
                }
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                handleDisconnect(if (code == 1000) "STOPPED" else "CLOSED")
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                val msg = if (response?.code == 401) "AUTH 401" else "RECONNECTING"
                handleDisconnect(msg)
            }
        })
    }

    private fun handleDisconnect(reason: String) {
        activeSocket = null
        mainHandler.removeCallbacks(heartbeatRunnable)
        mainHandler.post { listener.onDisconnected(reason) }

        if (closedExplicitly) return
        if (!OverlayPrefs.isOverlayEnabled(context)) return
        if (!OverlayPrefs.isAutoReconnectEnabled(context)) return

        val delay = backoffScheduleMs[reconnectAttempt.coerceAtMost(backoffScheduleMs.lastIndex)]
        reconnectAttempt += 1
        mainHandler.postDelayed({
            if (!closedExplicitly && OverlayPrefs.isOverlayEnabled(context)) {
                openSocket()
            }
        }, delay)
    }
}
