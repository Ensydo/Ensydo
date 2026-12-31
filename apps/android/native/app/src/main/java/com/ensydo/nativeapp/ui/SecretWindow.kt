package com.ensydo.nativeapp.ui

import android.view.Window
import android.view.WindowManager
import java.util.WeakHashMap

/**
 * FLAG_SECURE's one owner: keeps a window out of screenshots and the recent apps while anyone has a
 * reason for it (a recovery key on screen, the app lock before Android 13), so that the first one
 * to be done doesn't take the flag from the others. On the main thread.
 */
internal object SecretWindow {
    private val why = WeakHashMap<Window, MutableSet<String>>()

    fun set(window: Window, reason: String, on: Boolean) {
        val all = why.getOrPut(window) { mutableSetOf() }
        if (!(if (on) all.add(reason) else all.remove(reason))) return
        window.setFlags(if (all.isEmpty()) 0 else WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)
    }
}
