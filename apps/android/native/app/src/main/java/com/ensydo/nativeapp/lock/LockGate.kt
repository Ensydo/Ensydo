package com.ensydo.nativeapp.lock

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.os.Build
import android.util.Log
import android.view.View
import android.view.inspector.WindowInspector
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry

/**
 * [source]'s lifecycle for the app's composition, held at "stopped" while it's [shut]: nothing is
 * composed then, so no sheet, dialog or menu can open under the lock's cover (a sync, a late
 * result), and all of it is there again afterwards. On the main thread.
 */
internal class LockGate(private val source: Lifecycle) : LifecycleOwner {
    private val registry = LifecycleRegistry(this)
    override val lifecycle: Lifecycle get() = registry

    var shut = false
        set(value) {
            field = value
            follow()
        }

    init {
        source.addObserver(LifecycleEventObserver { _, _ -> follow() })
    }

    private fun follow() {
        val to = if (shut) minOf(source.currentState, Lifecycle.State.CREATED) else source.currentState
        // (Never made: nothing to end.)
        if (registry.currentState == Lifecycle.State.INITIALIZED && to == Lifecycle.State.DESTROYED) return
        if (registry.currentState != Lifecycle.State.DESTROYED) registry.currentState = to
    }
}

/** The windows of an activity besides its own: sheets, dialogs, menus, tooltips, full-screen viewers. */
internal object OwnWindows {
    fun of(activity: Activity): List<View> = roots().filter { it !== activity.window.decorView && it.context.activity() === activity }

    private fun Context.activity(): Activity? {
        var c: Context? = this
        while (c is ContextWrapper) {
            if (c is Activity) return c
            c = c.baseContext
        }
        return null
    }

    private fun roots(): List<View> = if (Build.VERSION.SDK_INT >= 29) WindowInspector.getGlobalWindowViews() else older()

    /** Android 8 to 9 have the same list without a public way to it; those versions don't change any more. */
    @Suppress("PrivateApi", "DiscouragedPrivateApi")
    private fun older(): List<View> = try {
        val type = Class.forName("android.view.WindowManagerGlobal")
        val global = type.getMethod("getInstance").invoke(null)
        val views = type.getDeclaredField("mViews").apply { isAccessible = true }.get(global)
        (views as List<*>).filterIsInstance<View>()
    } catch (e: ReflectiveOperationException) {
        Log.e("EnsydoLock", "the app's windows couldn't be listed: ${e::class.simpleName}")
        emptyList()
    }
}
