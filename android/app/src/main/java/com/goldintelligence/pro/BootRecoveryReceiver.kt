package com.goldintelligence.pro

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.provider.Settings
import androidx.core.content.ContextCompat

class BootRecoveryReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (!OverlayPrefs.isOverlayEnabled(context)) return
        if (!Settings.canDrawOverlays(context)) return
        val svcIntent = Intent(context, FloatingSignalService::class.java)
        ContextCompat.startForegroundService(context, svcIntent)
    }
}
