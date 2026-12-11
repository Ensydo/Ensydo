package com.ensydo.app

import android.graphics.drawable.ColorDrawable

/**
 * The window's background in the page's colour (NativePlugin.windowColor), which only the page
 * changes. Capacitor's SystemBars sets the decor view's background to the theme's
 * `windowBackground` (AppCompat's #303030 / #fafafa) when it starts, on every `setStyle` (the page
 * calls it with every theme change, right after sending its colour) and on configuration changes
 * (the phone's dark mode), through `View.setBackgroundColor`. On a ColorDrawable that recolours it
 * in place (`setColor`), which this one ignores; before, the theme's grey always won (4Q9pJpcs).
 */
class PageColor : ColorDrawable() {
    override fun setColor(color: Int) {}

    /** The page's colour, "#rrggbb" parsed */
    fun paint(color: Int) = super.setColor(color)
}
