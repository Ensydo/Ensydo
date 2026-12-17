package com.ensydo.nativeapp.ui

import android.app.UiModeManager
import android.content.Context
import android.os.Build
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.Composable
import com.ensydo.nativeapp.core.OffMain

/**
 * The theme picked in the account sheet or Settings › Appearance (the web's Theme: `system`,
 * `light` or `dark`). The app keeps it in [AppearanceStore]; from Android 12 the system keeps it
 * for the app too ([UiModeManager.setApplicationNightMode]), so a start opens in it from its
 * splash on.
 */
object ThemeChoice {
    const val SYSTEM = "system"
    const val LIGHT = "light"
    const val DARK = "dark"

    /** The theme's order in the sheet, as the web's (Light, Dark, System). */
    val all = listOf(LIGHT, DARK, SYSTEM)

    /** Tells the system (Android 12 on); off the main thread, as it writes the system's settings. */
    fun apply(c: Context, theme: String) {
        OffMain.check("ThemeChoice.apply")
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
        val mode = when (theme) {
            LIGHT -> UiModeManager.MODE_NIGHT_NO
            DARK -> UiModeManager.MODE_NIGHT_YES
            else -> UiModeManager.MODE_NIGHT_AUTO
        }
        runCatching { c.getSystemService(UiModeManager::class.java)?.setApplicationNightMode(mode) }
    }
}

/** Whether [theme] draws dark here: the system's setting for `system`. */
@Composable
fun isDark(theme: String): Boolean = when (theme) {
    ThemeChoice.LIGHT -> false
    ThemeChoice.DARK -> true
    else -> isSystemInDarkTheme()
}
