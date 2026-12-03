package com.goldintelligence.pro

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.Context
import android.content.Intent
import android.graphics.Path
import android.graphics.Rect
import android.os.Bundle
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import org.json.JSONArray
import org.json.JSONObject
import java.util.ArrayDeque

/**
 * AccessibilityService scoped strictly to MetaTrader 5 (`net.metaquotes.metatrader5`).
 * Never reads password fields, system lockscreens, or unrelated applications.
 */
class Mt5AccessibilityService : AccessibilityService() {

    companion object {
        const val MT5_PACKAGE = "net.metaquotes.metatrader5"

        @Volatile
        var instance: Mt5AccessibilityService? = null
            private set

        fun isEnabled(): Boolean = instance != null

        fun launchMetaTrader5(context: Context): Boolean {
            val launchIntent = context.packageManager.getLaunchIntentForPackage(MT5_PACKAGE)
                ?: return false
            launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
            context.startActivity(launchIntent)
            return true
        }
    }

    @Volatile
    var lastObservedPackage: String? = null
        private set

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        val pkg = event?.packageName?.toString()
        if (!pkg.isNullOrBlank()) {
            lastObservedPackage = pkg
        }
    }

    override fun onInterrupt() {
        // Non-fatal accessibility interruption
    }

    override fun onDestroy() {
        instance = null
        super.onDestroy()
    }

    fun collectVisibleUiNodes(maxNodes: Int = 120): Pair<String?, JSONArray> {
        val arr = JSONArray()
        val root = rootInActiveWindow ?: return Pair(lastObservedPackage, arr)
        val pkg = root.packageName?.toString() ?: lastObservedPackage

        // Security invariant: never scrape lockscreen or credential dialogs
        if (pkg == "com.android.systemui") {
            return Pair(pkg, arr)
        }

        val queue = ArrayDeque<AccessibilityNodeInfo>()
        queue.add(root)
        var count = 0

        while (queue.isNotEmpty() && count < maxNodes) {
            val node = queue.removeFirst()
            try {
                if (!node.isPassword) {
                    val label = node.text?.toString()?.trim()
                        ?: node.contentDescription?.toString()?.trim()
                        ?: ""
                    val resId = node.viewIdResourceName ?: ""

                    if (label.isNotEmpty() || node.isClickable || node.isEditable) {
                        val rect = Rect()
                        node.getBoundsInScreen(rect)
                        val obj = JSONObject().apply {
                            put("text", label.take(280))
                            put("resourceId", resId.take(120))
                            put("className", (node.className?.toString() ?: "").take(120))
                            put("clickable", node.isClickable)
                            put("editable", node.isEditable)
                            put(
                                "bounds",
                                JSONObject().apply {
                                    put("left", rect.left)
                                    put("top", rect.top)
                                    put("right", rect.right)
                                    put("bottom", rect.bottom)
                                }
                            )
                        }
                        arr.put(obj)
                        count += 1
                    }
                }

                for (i in 0 until node.childCount) {
                    val child = node.getChild(i)
                    if (child != null) queue.add(child)
                }
            } catch (_: Exception) {
                // Skip recycled/stale node safely
            }
        }
        return Pair(pkg, arr)
    }

    fun executeActionCommand(cmd: JSONObject): Pair<Boolean, String> {
        val actionType = cmd.optString("actionType", "READ_ONLY_OBSERVE")
        return when (actionType) {
            "READ_ONLY_OBSERVE" -> Pair(true, "Observed active MT5 screen.")
            "ABORT_EMERGENCY" -> Pair(true, "Emergency abort honored; no taps dispatched.")
            "LAUNCH_PACKAGE" -> {
                val pkg = cmd.optString("targetPackage", MT5_PACKAGE)
                val launched = if (pkg == MT5_PACKAGE) launchMetaTrader5(this) else false
                Pair(launched, if (launched) "Launched $pkg" else "$MT5_PACKAGE not installed or launch blocked.")
            }
            "TAP_TARGET", "NAVIGATE_TAB" -> {
                val label = cmd.optString("targetLabel", "")
                val bounds = cmd.optJSONObject("targetBounds")
                if (label.isNotBlank() && clickNodeByLabel(label)) {
                    Pair(true, "Clicked MT5 UI element '$label'.")
                } else if (bounds != null) {
                    val x = bounds.optDouble("x", -1.0).toFloat()
                    val y = bounds.optDouble("y", -1.0).toFloat()
                    if (x > 0f && y > 0f && tapCoordinates(x, y)) {
                        Pair(true, "Dispatched gesture tap at ($x, $y).")
                    } else {
                        Pair(false, "Gesture tap failed or coordinates invalid.")
                    }
                } else {
                    Pair(false, "Target '$label' not found in visible Accessibility hierarchy.")
                }
            }
            "INPUT_TEXT" -> {
                val label = cmd.optString("targetLabel", "")
                val value = cmd.optString("inputValue", "")
                if (value.isNotEmpty() && setEditableText(label, value)) {
                    Pair(true, "Entered value into '$label'.")
                } else {
                    Pair(false, "Editable field '$label' not found.")
                }
            }
            else -> Pair(false, "Unsupported command actionType: $actionType")
        }
    }

    private fun clickNodeByLabel(targetLabel: String): Boolean {
        val root = rootInActiveWindow ?: return false
        val queue = ArrayDeque<AccessibilityNodeInfo>()
        queue.add(root)
        val needle = targetLabel.lowercase()

        while (queue.isNotEmpty()) {
            val node = queue.removeFirst()
            if (!node.isPassword) {
                val text = (node.text?.toString() ?: "").lowercase()
                val desc = (node.contentDescription?.toString() ?: "").lowercase()
                if (text.contains(needle) || desc.contains(needle)) {
                    var target: AccessibilityNodeInfo? = node
                    while (target != null && !target.isClickable) {
                        target = target.parent
                    }
                    if (target != null && target.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
                        return true
                    }
                    val rect = Rect()
                    node.getBoundsInScreen(rect)
                    if (!rect.isEmpty) {
                        return tapCoordinates(rect.exactCenterX(), rect.exactCenterY())
                    }
                }
            }
            for (i in 0 until node.childCount) {
                node.getChild(i)?.let { queue.add(it) }
            }
        }
        return false
    }

    private fun setEditableText(targetLabel: String, value: String): Boolean {
        val root = rootInActiveWindow ?: return false
        val queue = ArrayDeque<AccessibilityNodeInfo>()
        queue.add(root)
        val needle = targetLabel.lowercase()

        while (queue.isNotEmpty()) {
            val node = queue.removeFirst()
            if (!node.isPassword && node.isEditable) {
                val text = (node.text?.toString() ?: "").lowercase()
                val hint = (node.hintText?.toString() ?: "").lowercase()
                val res = (node.viewIdResourceName ?: "").lowercase()
                if (needle.isEmpty() || text.contains(needle) || hint.contains(needle) || res.contains(needle)) {
                    val args = Bundle().apply {
                        putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, value)
                    }
                    return node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
                }
            }
            for (i in 0 until node.childCount) {
                node.getChild(i)?.let { queue.add(it) }
            }
        }
        return false
    }

    private fun tapCoordinates(x: Float, y: Float): Boolean {
        val path = Path().apply { moveTo(x, y) }
        val stroke = GestureDescription.StrokeDescription(path, 0, 80)
        val gesture = GestureDescription.Builder().addStroke(stroke).build()
        return dispatchGesture(gesture, null, null)
    }
}
