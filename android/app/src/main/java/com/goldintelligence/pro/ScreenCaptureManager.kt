package com.goldintelligence.pro

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Handler
import android.os.Looper
import android.util.Base64
import java.io.ByteArrayOutputStream
import kotlin.math.roundToInt

/**
 * Manages user-authorized MediaProjection screen capture and scaled JPEG base64 snapshots
 * for MT5 screen inspection when device screen is unlocked.
 */
class ScreenCaptureManager(private val context: Context) {

    private var mediaProjection: MediaProjection? = null
    private var virtualDisplay: VirtualDisplay? = null
    private var imageReader: ImageReader? = null
    private var width = 720
    private var height = 1280

    val isActive: Boolean
        get() = mediaProjection != null && virtualDisplay != null

    fun start(resultCode: Int, data: Intent, onStopped: () -> Unit): Boolean {
        stop()
        val mgr = context.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        val proj = mgr.getMediaProjection(resultCode, data) ?: return false

        val metrics = context.resources.displayMetrics
        val scale = if (metrics.widthPixels > 720) 720f / metrics.widthPixels else 1f
        width = (metrics.widthPixels * scale).roundToInt().coerceAtLeast(360)
        height = (metrics.heightPixels * scale).roundToInt().coerceAtLeast(640)

        proj.registerCallback(object : MediaProjection.Callback() {
            override fun onStop() {
                stop()
                onStopped()
            }
        }, Handler(Looper.getMainLooper()))

        val reader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2)
        val display = proj.createVirtualDisplay(
            "gip_mt5_capture",
            width,
            height,
            metrics.densityDpi,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
            reader.surface,
            null,
            null
        )

        mediaProjection = proj
        imageReader = reader
        virtualDisplay = display
        return true
    }

    fun captureJpegBase64(quality: Int = 62): String? {
        val reader = imageReader ?: return null
        val image = reader.acquireLatestImage() ?: return null
        return try {
            val plane = image.planes[0]
            val buffer = plane.buffer
            val pixelStride = plane.pixelStride
            val rowStride = plane.rowStride
            val rowPadding = rowStride - pixelStride * width
            val bmpWidth = width + rowPadding / pixelStride
            val bitmap = Bitmap.createBitmap(bmpWidth, height, Bitmap.Config.ARGB_8888)
            bitmap.copyPixelsFromBuffer(buffer)
            val cropped = if (bmpWidth != width) {
                Bitmap.createBitmap(bitmap, 0, 0, width, height).also { bitmap.recycle() }
            } else {
                bitmap
            }
            val out = ByteArrayOutputStream()
            cropped.compress(Bitmap.CompressFormat.JPEG, quality, out)
            cropped.recycle()
            Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
        } catch (_: Exception) {
            null
        } finally {
            image.close()
        }
    }

    fun stop() {
        try {
            virtualDisplay?.release()
        } catch (_: Exception) {
        }
        try {
            imageReader?.close()
        } catch (_: Exception) {
        }
        try {
            mediaProjection?.stop()
        } catch (_: Exception) {
        }
        virtualDisplay = null
        imageReader = null
        mediaProjection = null
    }
}
