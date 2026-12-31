package com.ensydo.nativeapp.lock

import android.content.Context
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewStructure
import android.view.WindowManager
import android.view.WindowManager.LayoutParams.FLAG_SECURE
import android.widget.FrameLayout

/**
 * What the app is drawn into, below the lock's cover. While it's [shut] it isn't drawn or read out,
 * takes no key and no touch, and tells the assistant and autofill nothing. It isn't made invisible:
 * Android takes the cursor out of a field then, and many of the app's fields save what's in them as
 * the cursor leaves, so a half-typed name would be kept, and synced. On the main thread.
 */
internal class AppShade(context: Context) : FrameLayout(context) {
    /** Enter on a keyboard while it's [shut]: the cursor is still in here, so the cover's button doesn't get it. */
    var onEnter: () -> Unit = {}

    var shut = false
        set(value) {
            field = value
            alpha = if (value) 0f else 1f
            importantForAccessibility = if (value) IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS else IMPORTANT_FOR_ACCESSIBILITY_AUTO
        }

    override fun dispatchKeyEventPreIme(event: KeyEvent) = !shut && super.dispatchKeyEventPreIme(event)

    /** (The phone's own keys, back and the volume among them, go on to the activity.) */
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (!shut) return super.dispatchKeyEvent(event)
        if (event.isSystem) return false
        if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0 && event.keyCode in ENTER) onEnter()
        return true
    }

    override fun dispatchKeyShortcutEvent(event: KeyEvent) = !shut && super.dispatchKeyShortcutEvent(event)

    override fun dispatchTouchEvent(event: MotionEvent) = shut || super.dispatchTouchEvent(event)

    override fun dispatchGenericMotionEvent(event: MotionEvent) = shut || super.dispatchGenericMotionEvent(event)

    override fun dispatchProvideStructure(structure: ViewStructure) {
        if (!shut) super.dispatchProvideStructure(structure)
    }

    override fun dispatchProvideAutofillStructure(structure: ViewStructure, flags: Int) {
        if (!shut) super.dispatchProvideAutofillStructure(structure, flags)
    }

    private companion object {
        val ENTER = setOf(KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER, KeyEvent.KEYCODE_SPACE, KeyEvent.KEYCODE_DPAD_CENTER)
    }
}

/** One of the app's other windows, hidden by the lock; [secured]: the lock keeps it from the assistant, which also reads hidden ones. */
internal class HiddenWindow(private val view: View, private val manager: WindowManager) {
    private val secured: Boolean

    init {
        view.visibility = View.INVISIBLE
        val p = view.layoutParams as? WindowManager.LayoutParams
        secured = p != null && p.flags and FLAG_SECURE == 0
        if (secured) flag(FLAG_SECURE)
    }

    fun show() {
        view.visibility = View.VISIBLE
        if (secured) flag(0)
    }

    private fun flag(to: Int) {
        // (Closed meanwhile: it has no window any more.)
        if (view.parent == null) return
        val p = view.layoutParams as? WindowManager.LayoutParams ?: return
        p.flags = p.flags and FLAG_SECURE.inv() or to
        manager.updateViewLayout(view, p)
    }
}
