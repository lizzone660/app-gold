package com.goldintelligence.pro

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.ToneGenerator
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import org.json.JSONObject
import java.util.Calendar
import java.util.Locale
import java.util.concurrent.atomic.AtomicInteger

/**
 * Native Android TextToSpeech + AudioFocusRequest + ToneGenerator voice alert engine
 * supporting English and Kiswahili, QUICK vs DETAILED mode, volume, sound gate, and quiet hours.
 */
class VoiceAlertEngine(private val context: Context) {

    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private var currentFocusRequest: AudioFocusRequest? = null
    private val mainHandler = Handler(Looper.getMainLooper())
    private val runSeq = AtomicInteger(0)

    init {
        tts = TextToSpeech(context.applicationContext) { status ->
            ttsReady = status == TextToSpeech.SUCCESS
        }
        tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) {}
            override fun onDone(utteranceId: String?) {
                abandonFocus()
            }
            @Deprecated("Deprecated in Java")
            override fun onError(utteranceId: String?) {
                abandonFocus()
            }
        })
    }

    fun announceJsonEvent(rawJson: String) {
        val ev = JSONObject(rawJson)
        announceEventObject(ev)
    }

    fun announceEventObject(ev: JSONObject) {
        val type = ev.optString("type", "")
        if (type == "TRADE_EXECUTED" && !ev.optBoolean("mt5ConfirmedOnly", false)) {
            return
        }
        if (isWithinQuietHours()) {
            return
        }

        val kind = when (type) {
            "BUY_CONFIRMED" -> "BUY"
            "SELL_CONFIRMED" -> "SELL"
            else -> "ALERT"
        }

        val soundEnabled = OverlayPrefs.isSoundAlertsEnabled(context)
        val voiceEnabled = OverlayPrefs.isVoiceEnabled(context)

        if (!soundEnabled && !voiceEnabled) return

        val lang = OverlayPrefs.getVoiceLanguage(context)
        val detailLevel = OverlayPrefs.getVoiceDetailLevel(context)
        val speed = OverlayPrefs.getVoiceSpeed(context)
        val volume = OverlayPrefs.getVoiceVolume(context)
        val repeats = if (type == "BUY_CONFIRMED" || type == "SELL_CONFIRMED") {
            OverlayPrefs.getVoiceRepetitions(context).coerceIn(1, 5)
        } else {
            1
        }

        val script = buildScript(ev, lang, detailLevel)
        playBeepAndSpeak(
            kind = kind,
            script = script,
            lang = lang,
            speed = speed,
            volume = volume,
            repeats = repeats,
            playTone = soundEnabled,
            speakVoice = voiceEnabled
        )
    }

    fun testNativeVoice() {
        val lang = OverlayPrefs.getVoiceLanguage(context)
        val detail = OverlayPrefs.getVoiceDetailLevel(context)
        val script = if (lang == "sw") {
            if (detail == "QUICK") {
                "GOLD INTELLIGENCE PRO. Sauti ya haraka iko tayari."
            } else {
                "GOLD INTELLIGENCE PRO. Injini ya sauti ya Android iko tayari kwa ishara za XAUUSD."
            }
        } else {
            if (detail == "QUICK") {
                "GOLD INTELLIGENCE PRO. Quick voice mode active."
            } else {
                "GOLD INTELLIGENCE PRO. Native Android detailed background voice alert engine is active."
            }
        }
        playBeepAndSpeak(
            kind = "BUY",
            script = script,
            lang = lang,
            speed = OverlayPrefs.getVoiceSpeed(context),
            volume = OverlayPrefs.getVoiceVolume(context),
            repeats = 1,
            playTone = OverlayPrefs.isSoundAlertsEnabled(context),
            speakVoice = true
        )
    }

    fun stopAnnouncement() {
        runSeq.incrementAndGet()
        tts?.stop()
        abandonFocus()
    }

    fun shutdown() {
        stopAnnouncement()
        tts?.shutdown()
        tts = null
    }

    private fun isWithinQuietHours(): Boolean {
        if (!OverlayPrefs.isQuietHoursEnabled(context)) return false
        val start = parseMinutes(OverlayPrefs.getQuietHoursStart(context)) ?: return false
        val end = parseMinutes(OverlayPrefs.getQuietHoursEnd(context)) ?: return false
        val cal = Calendar.getInstance()
        val nowMins = cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE)
        return if (start <= end) {
            nowMins in start until end
        } else {
            nowMins >= start || nowMins < end
        }
    }

    private fun parseMinutes(hhmm: String): Int? {
        val parts = hhmm.trim().split(":")
        if (parts.size != 2) return null
        val h = parts[0].toIntOrNull() ?: return null
        val m = parts[1].toIntOrNull() ?: return null
        if (h !in 0..23 || m !in 0..59) return null
        return h * 60 + m
    }

    private fun playBeepAndSpeak(
        kind: String,
        script: String,
        lang: String,
        speed: Float,
        volume: Float,
        repeats: Int,
        playTone: Boolean,
        speakVoice: Boolean
    ) {
        val seq = runSeq.incrementAndGet()
        if (playTone) {
            playUrgentTone(kind, (volume * 100).toInt().coerceIn(10, 100))
        }
        if (!speakVoice) return

        val delay = if (playTone) 420L else 0L
        mainHandler.postDelayed({
            if (runSeq.get() != seq || !ttsReady) return@postDelayed
            requestSpeechFocus()
            val locale = if (lang == "sw") Locale("sw", "KE") else Locale.US
            tts?.language = locale
            tts?.setSpeechRate(speed.coerceIn(0.6f, 2.0f))

            val params = Bundle().apply {
                putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, volume.coerceIn(0.1f, 1.0f))
            }
            for (i in 0 until repeats) {
                val mode = if (i == 0) TextToSpeech.QUEUE_FLUSH else TextToSpeech.QUEUE_ADD
                tts?.speak(script, mode, params, "gip_utt_${seq}_$i")
            }
        }, delay)
    }

    private fun playUrgentTone(kind: String, gain: Int) {
        try {
            val tone = ToneGenerator(AudioManager.STREAM_ALARM, gain)
            val code = when (kind) {
                "BUY" -> ToneGenerator.TONE_PROP_BEEP2
                "SELL" -> ToneGenerator.TONE_SUP_ERROR
                else -> ToneGenerator.TONE_PROP_BEEP
            }
            tone.startTone(code, 340)
        } catch (_: Exception) {
            // Non-fatal audio device limitation
        }
    }

    private fun requestSpeechFocus() {
        val attrs = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build()
        val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
            .setAudioAttributes(attrs)
            .build()
        currentFocusRequest = req
        audioManager.requestAudioFocus(req)
    }

    private fun abandonFocus() {
        currentFocusRequest?.let { req ->
            audioManager.abandonAudioFocusRequest(req)
            currentFocusRequest = null
        }
    }

    private fun buildScript(ev: JSONObject, lang: String, detailLevel: String): String {
        val type = ev.optString("type", "")
        val tf = ev.optString("timeframe", "M1")
        val decision = ev.optString("decision", "WAIT")
        val entry = if (ev.isNull("entryPrice")) "unavailable" else String.format(Locale.US, "%.2f", ev.optDouble("entryPrice"))
        val sl = if (ev.isNull("stopLoss")) "unavailable" else String.format(Locale.US, "%.2f", ev.optDouble("stopLoss"))
        val tp = if (ev.isNull("takeProfit")) "unavailable" else String.format(Locale.US, "%.2f", ev.optDouble("takeProfit"))
        val pips = String.format(Locale.US, "%.1f", ev.optDouble("projectedPips", 0.0))
        val score = String.format(Locale.US, "%.1f", ev.optDouble("qualityScore", 0.0))
        val ticket = ev.optString("ticketId", "")
        val reason = ev.optString("reason", "")

        if (detailLevel == "QUICK") {
            if (lang == "sw") {
                return when (type) {
                    "BUY_CONFIRMED" -> "NUNUA SASA! NUNUA SASA!"
                    "SELL_CONFIRMED" -> "UZA SASA! UZA SASA!"
                    "SIGNAL_INVALIDATED" -> "Ishara imebatilishwa."
                    "SIGNAL_EXPIRED" -> "Muda wa ishara umeisha."
                    "TRADE_EXECUTED" -> "$decision imethibitishwa."
                    "TRADE_REJECTED" -> "Agizo limekataliwa."
                    "SL_HIT" -> "Stop loss imefikiwa."
                    "TP_HIT" -> "Take profit imefikiwa."
                    "CONNECTION_LOST" -> "Muunganisho umepotea."
                    else -> decision
                }
            }
            return when (type) {
                "BUY_CONFIRMED" -> "BUY NOW! BUY NOW!"
                "SELL_CONFIRMED" -> "SELL NOW! SELL NOW!"
                "SIGNAL_INVALIDATED" -> "Signal invalidated."
                "SIGNAL_EXPIRED" -> "Signal expired."
                "TRADE_EXECUTED" -> "$decision executed."
                "TRADE_REJECTED" -> "Order rejected."
                "SL_HIT" -> "Stop loss hit."
                "TP_HIT" -> "Take profit hit."
                "CONNECTION_LOST" -> "Connection lost."
                else -> decision
            }
        }

        if (lang == "sw") {
            return when (type) {
                "BUY_CONFIRMED" -> "GOLD INTELLIGENCE PRO. NUNUA SASA! NUNUA SASA! XAUUSD bei $entry. Stop loss $sl. Take profit $tp. Lengo $pips pips. Ubora $score kati ya 10."
                "SELL_CONFIRMED" -> "GOLD INTELLIGENCE PRO. UZA SASA! UZA SASA! XAUUSD bei $entry. Stop loss $sl. Take profit $tp. Lengo $pips pips. Ubora $score kati ya 10."
                "SIGNAL_INVALIDATED" -> "GOLD INTELLIGENCE PRO. Ishara ya $tf imebatilishwa. $reason"
                "SIGNAL_EXPIRED" -> "GOLD INTELLIGENCE PRO. Muda wa ishara ya $tf umeisha."
                "TRADE_EXECUTED" -> "GOLD INTELLIGENCE PRO. Agizo la $decision limethibitishwa kwenye MT5 ${if (ticket.isNotEmpty()) "tiketi $ticket" else ""} bei $entry."
                "TRADE_REJECTED" -> "GOLD INTELLIGENCE PRO. Agizo limekataliwa. $reason"
                "SL_HIT" -> "GOLD INTELLIGENCE PRO. Tahadhari: Stop loss imefikiwa."
                "TP_HIT" -> "GOLD INTELLIGENCE PRO. Hongera: Take profit imefikiwa."
                "CONNECTION_LOST" -> "GOLD INTELLIGENCE PRO. Tahadhari: Muunganisho wa XAUUSD umepotea."
                else -> "GOLD INTELLIGENCE PRO. $reason"
            }
        }

        return when (type) {
            "BUY_CONFIRMED" -> "GOLD INTELLIGENCE PRO. BUY NOW! BUY NOW! XAUUSD entry $entry. Stop loss $sl. Take profit $tp. Projected target $pips pips. Quality $score out of 10."
            "SELL_CONFIRMED" -> "GOLD INTELLIGENCE PRO. SELL NOW! SELL NOW! XAUUSD entry $entry. Stop loss $sl. Take profit $tp. Projected target $pips pips. Quality $score out of 10."
            "SIGNAL_INVALIDATED" -> "GOLD INTELLIGENCE PRO. Signal invalidated on $tf. $reason"
            "SIGNAL_EXPIRED" -> "GOLD INTELLIGENCE PRO. $tf signal expired before execution."
            "TRADE_EXECUTED" -> "GOLD INTELLIGENCE PRO. $decision trade confirmed executed on MT5 ${if (ticket.isNotEmpty()) "ticket $ticket" else ""} at $entry."
            "TRADE_REJECTED" -> "GOLD INTELLIGENCE PRO. Trade rejected. $reason"
            "SL_HIT" -> "GOLD INTELLIGENCE PRO. Stop loss hit."
            "TP_HIT" -> "GOLD INTELLIGENCE PRO. Take profit hit."
            "CONNECTION_LOST" -> "GOLD INTELLIGENCE PRO. Live XAUUSD connection lost."
            else -> "GOLD INTELLIGENCE PRO. $reason"
        }
    }
}
