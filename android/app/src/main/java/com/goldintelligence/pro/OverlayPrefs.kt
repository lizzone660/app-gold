package com.goldintelligence.pro

import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey

/**
 * Stores ONLY the backend HTTPS URL, scoped overlay/mobile-agent Bearer tokens,
 * and non-secret voice / floating panel display preferences inside Android Keystore-backed
 * EncryptedSharedPreferences.
 * MT5 broker credentials, Groq/HF/Gemini keys, or EA secrets are NEVER stored on the Android device.
 */
object OverlayPrefs {
    private const val PREF_FILE = "gip_overlay_secure_prefs"
    private const val KEY_SERVER_URL = "server_url"
    private const val KEY_OVERLAY_TOKEN = "overlay_token"
    private const val KEY_MOBILE_AGENT_TOKEN = "mobile_agent_token"
    private const val KEY_OVERLAY_ACTIVE = "overlay_active"

    private const val KEY_VOICE_ENABLED = "voice_enabled"
    private const val KEY_VOICE_LANG = "voice_lang"
    private const val KEY_VOICE_DETAIL_LEVEL = "voice_detail_level"
    private const val KEY_VOICE_SPEED = "voice_speed"
    private const val KEY_VOICE_VOLUME = "voice_volume"
    private const val KEY_VOICE_REPEATS = "voice_repeats"
    private const val KEY_SOUND_ALERTS_ENABLED = "sound_alerts_enabled"
    private const val KEY_VIBRATION_ENABLED = "vibration_enabled"
    private const val KEY_QUIET_HOURS_ENABLED = "quiet_hours_enabled"
    private const val KEY_QUIET_HOURS_START = "quiet_hours_start"
    private const val KEY_QUIET_HOURS_END = "quiet_hours_end"

    private const val KEY_OVERLAY_OPERATION_MODE = "overlay_operation_mode"
    private const val KEY_PANEL_SIZE = "panel_size"
    private const val KEY_PANEL_TRANSPARENCY = "panel_transparency"
    private const val KEY_AUTO_RECONNECT = "auto_reconnect_enabled"

    private const val KEY_BUY_X = "buy_panel_x"
    private const val KEY_BUY_Y = "buy_panel_y"
    private const val KEY_SELL_X = "sell_panel_x"
    private const val KEY_SELL_Y = "sell_panel_y"

    // Ephemeral runtime MediaProjection grant (never persisted across process restarts)
    @Volatile
    var projectionResultCode: Int? = null
    @Volatile
    var projectionData: Intent? = null

    private fun prefs(context: Context): SharedPreferences {
        val masterKey = MasterKey.Builder(context)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
        return EncryptedSharedPreferences.create(
            context,
            PREF_FILE,
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
        )
    }

    fun getServerUrl(context: Context): String =
        prefs(context).getString(KEY_SERVER_URL, "") ?: ""

    fun getOverlayToken(context: Context): String =
        prefs(context).getString(KEY_OVERLAY_TOKEN, "") ?: ""

    fun getMobileAgentToken(context: Context): String =
        prefs(context).getString(KEY_MOBILE_AGENT_TOKEN, "") ?: ""

    fun isOverlayEnabled(context: Context): Boolean =
        prefs(context).getBoolean(KEY_OVERLAY_ACTIVE, false)

    fun isVoiceEnabled(context: Context): Boolean =
        prefs(context).getBoolean(KEY_VOICE_ENABLED, true)

    fun getVoiceLanguage(context: Context): String =
        prefs(context).getString(KEY_VOICE_LANG, "en") ?: "en"

    fun getVoiceDetailLevel(context: Context): String =
        prefs(context).getString(KEY_VOICE_DETAIL_LEVEL, "QUICK") ?: "QUICK"

    fun getVoiceSpeed(context: Context): Float =
        prefs(context).getFloat(KEY_VOICE_SPEED, 1.0f)

    fun getVoiceVolume(context: Context): Float =
        prefs(context).getFloat(KEY_VOICE_VOLUME, 1.0f)

    fun getVoiceRepetitions(context: Context): Int =
        prefs(context).getInt(KEY_VOICE_REPEATS, 2)

    fun isSoundAlertsEnabled(context: Context): Boolean =
        prefs(context).getBoolean(KEY_SOUND_ALERTS_ENABLED, true)

    fun isVibrationEnabled(context: Context): Boolean =
        prefs(context).getBoolean(KEY_VIBRATION_ENABLED, true)

    fun isQuietHoursEnabled(context: Context): Boolean =
        prefs(context).getBoolean(KEY_QUIET_HOURS_ENABLED, false)

    fun getQuietHoursStart(context: Context): String =
        prefs(context).getString(KEY_QUIET_HOURS_START, "23:00") ?: "23:00"

    fun getQuietHoursEnd(context: Context): String =
        prefs(context).getString(KEY_QUIET_HOURS_END, "06:00") ?: "06:00"

    fun getOverlayOperationMode(context: Context): String =
        prefs(context).getString(KEY_OVERLAY_OPERATION_MODE, "SIGNAL_MODE") ?: "SIGNAL_MODE"

    fun getPanelSize(context: Context): String =
        prefs(context).getString(KEY_PANEL_SIZE, "STANDARD") ?: "STANDARD"

    fun getPanelTransparency(context: Context): Float =
        prefs(context).getFloat(KEY_PANEL_TRANSPARENCY, 0.9f).coerceIn(0.35f, 1.0f)

    fun isAutoReconnectEnabled(context: Context): Boolean =
        prefs(context).getBoolean(KEY_AUTO_RECONNECT, true)

    fun getBuyPanelPos(context: Context): Pair<Int, Int> {
        val p = prefs(context)
        return Pair(p.getInt(KEY_BUY_X, 24), p.getInt(KEY_BUY_Y, 130))
    }

    fun getSellPanelPos(context: Context): Pair<Int, Int> {
        val p = prefs(context)
        return Pair(p.getInt(KEY_SELL_X, 24), p.getInt(KEY_SELL_Y, 440))
    }

    fun saveBuyPanelPos(context: Context, x: Int, y: Int) {
        prefs(context).edit().putInt(KEY_BUY_X, x).putInt(KEY_BUY_Y, y).apply()
    }

    fun saveSellPanelPos(context: Context, x: Int, y: Int) {
        prefs(context).edit().putInt(KEY_SELL_X, x).putInt(KEY_SELL_Y, y).apply()
    }

    fun saveConfig(
        context: Context,
        serverUrl: String,
        overlayToken: String,
        mobileAgentToken: String = getMobileAgentToken(context)
    ) {
        val cleanUrl = serverUrl.trim().trimEnd('/')
        if (cleanUrl.isNotEmpty() && !cleanUrl.startsWith("https://")) {
            throw IllegalArgumentException("HTTPS server URL is required.")
        }
        prefs(context).edit()
            .putString(KEY_SERVER_URL, cleanUrl)
            .putString(KEY_OVERLAY_TOKEN, overlayToken.trim())
            .putString(KEY_MOBILE_AGENT_TOKEN, mobileAgentToken.trim())
            .apply()
    }

    fun saveVoicePrefs(
        context: Context,
        enabled: Boolean,
        language: String,
        speed: Float = getVoiceSpeed(context),
        repetitions: Int = getVoiceRepetitions(context),
        detailLevel: String = getVoiceDetailLevel(context),
        volume: Float = getVoiceVolume(context),
        soundAlertsEnabled: Boolean = isSoundAlertsEnabled(context),
        vibrationEnabled: Boolean = isVibrationEnabled(context),
        quietHoursEnabled: Boolean = isQuietHoursEnabled(context),
        quietHoursStart: String = getQuietHoursStart(context),
        quietHoursEnd: String = getQuietHoursEnd(context)
    ) {
        prefs(context).edit()
            .putBoolean(KEY_VOICE_ENABLED, enabled)
            .putString(KEY_VOICE_LANG, if (language == "sw") "sw" else "en")
            .putString(KEY_VOICE_DETAIL_LEVEL, if (detailLevel == "QUICK") "QUICK" else "DETAILED")
            .putFloat(KEY_VOICE_SPEED, speed.coerceIn(0.6f, 2.0f))
            .putFloat(KEY_VOICE_VOLUME, volume.coerceIn(0.1f, 1.0f))
            .putInt(KEY_VOICE_REPEATS, repetitions.coerceIn(1, 5))
            .putBoolean(KEY_SOUND_ALERTS_ENABLED, soundAlertsEnabled)
            .putBoolean(KEY_VIBRATION_ENABLED, vibrationEnabled)
            .putBoolean(KEY_QUIET_HOURS_ENABLED, quietHoursEnabled)
            .putString(KEY_QUIET_HOURS_START, quietHoursStart)
            .putString(KEY_QUIET_HOURS_END, quietHoursEnd)
            .apply()
    }

    fun saveOverlaySettings(
        context: Context,
        operationMode: String = getOverlayOperationMode(context),
        panelSize: String = getPanelSize(context),
        panelTransparency: Float = getPanelTransparency(context),
        autoReconnectEnabled: Boolean = isAutoReconnectEnabled(context)
    ) {
        val validMode = if (operationMode == "TRADING_MODE") "TRADING_MODE" else "SIGNAL_MODE"
        val validSize = when (panelSize) {
            "COMPACT", "LARGE" -> panelSize
            else -> "STANDARD"
        }
        prefs(context).edit()
            .putString(KEY_OVERLAY_OPERATION_MODE, validMode)
            .putString(KEY_PANEL_SIZE, validSize)
            .putFloat(KEY_PANEL_TRANSPARENCY, panelTransparency.coerceIn(0.35f, 1.0f))
            .putBoolean(KEY_AUTO_RECONNECT, autoReconnectEnabled)
            .apply()
    }

    fun setOverlayEnabled(context: Context, enabled: Boolean) {
        prefs(context).edit().putBoolean(KEY_OVERLAY_ACTIVE, enabled).apply()
    }
}
