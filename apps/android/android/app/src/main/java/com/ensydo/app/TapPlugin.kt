package com.ensydo.app

import android.os.Build
import android.view.HapticFeedbackConstants
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * A light tick for taps on the app's own controls, like the system's keyboard. Goes through the
 * view's haptic feedback, so it follows the phone's touch-feedback setting and needs no
 * permission.
 */
@CapacitorPlugin(name = "Tap")
class TapPlugin : Plugin() {

    @PluginMethod
    fun tick(call: PluginCall) {
        activity.runOnUiThread {
            bridge.webView.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)
            call.resolve()
        }
    }

    /** A task checked off: the phone's "confirm" effect (API 30+), else a context click. */
    @PluginMethod
    fun confirm(call: PluginCall) {
        activity.runOnUiThread {
            val effect = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                HapticFeedbackConstants.CONFIRM
            } else {
                HapticFeedbackConstants.CONTEXT_CLICK
            }
            bridge.webView.performHapticFeedback(effect)
            call.resolve()
        }
    }

    /** A press on the bottom bar: firmer than a tick (the phone's virtual-key effect). */
    @PluginMethod
    fun press(call: PluginCall) {
        activity.runOnUiThread {
            bridge.webView.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
            call.resolve()
        }
    }
}
