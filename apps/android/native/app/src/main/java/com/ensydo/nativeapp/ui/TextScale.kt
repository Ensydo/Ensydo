package com.ensydo.nativeapp.ui

import android.content.Context
import android.content.ContextWrapper
import android.content.res.Configuration
import android.content.res.Resources

/**
 * The context the app's content is drawn in, with Settings › Text size on top of the system's font
 * scale (Configuration.fontScale times [scale], Android 14's non-linear scaling applied to the
 * product): every window the content opens (stock sheets, menus, dialogs, popups) is made from it,
 * so their text follows the choice too, which a density given in the composition can't reach.
 * The activity's own resources stay as the system made them.
 */
class TextScaleContext(base: Context) : ContextWrapper(base) {
    /** Settings › Text size's factor. */
    var scale: Float = 1f
        private set

    private var made: Resources? = null
    private var madeFor: Configuration? = null

    override fun getResources(): Resources {
        val base = super.getResources()
        if (scale == 1f) return base
        val config = base.configuration
        made?.let { if (madeFor == config) return it }
        val scaled = Configuration(config).apply { fontScale = config.fontScale * scale }
        return createConfigurationContext(scaled).resources.also {
            made = it
            madeFor = Configuration(config)
        }
    }

    /** Takes [next] (Settings › Text size's factor); whether it changed. Main thread. */
    fun set(next: Float): Boolean {
        if (next == scale) return false
        scale = next
        made = null
        madeFor = null
        return true
    }
}
