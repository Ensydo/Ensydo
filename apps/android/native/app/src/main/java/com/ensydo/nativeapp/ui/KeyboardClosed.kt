package com.ensydo.nativeapp.ui

import android.content.Context
import android.content.res.Configuration
import android.database.ContentObserver
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.imeAnimationTarget
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.unit.IntSize
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest

/** What the keyboard goes and comes back with, without anybody closing it. */
internal data class KeyboardAround(
    val window: IntSize,
    /** The window has the focus: no dialog, sheet, notification shade or other app does. */
    val focused: Boolean,
    val resumed: Boolean,
    /** Keys of its own: a keyboard connected, a tablet's cover. */
    val hardware: Boolean,
    /** Which keyboard app it is. */
    val board: String?,
) {
    val calm: Boolean get() = focused && resumed && !hardware
}

/** After the keyboard went, how long nothing else may happen before it counts as closed: a turn, a dialog and a swap can take it away first and show themselves after. */
internal const val KEYBOARD_SURE_MS = 120L

/** After something it goes and comes back with, how long it has to stay up before closing it counts again. */
internal const val KEYBOARD_CALM_MS = 1_000L

/**
 * Tells the person closing the keyboard (Back, its own arrow) from it going away by itself. Android
 * says only that it's gone, so everything else that takes it away is ruled out: see [KeyboardAround].
 */
internal class KeyboardWatch(private val board: () -> String?, private val closed: () -> Unit) {
    private var around: KeyboardAround? = null
    private var calm = true
    private var up = false

    /** The keyboard is [shown] or not, in [now]; the next call cancels this one. [counts]: closing it means something. */
    suspend fun see(shown: Boolean, now: KeyboardAround, counts: () -> Boolean) {
        if (around != null && around != now) {
            calm = false
            up = false
        }
        around = now
        if (shown) {
            if (!now.calm) return
            if (!calm) delay(KEYBOARD_CALM_MS)
            calm = true
            up = true
            return
        }
        val was = up
        up = false
        if (!was || !counts()) return
        delay(KEYBOARD_SURE_MS)
        if (counts() && board() == now.board) closed()
    }
}

/**
 * Whether the keyboard is there: it takes room or is about to ([target]), or it floats, which takes
 * none ([visible] lags behind on its way out, so the window has to say so too: [onScreen]).
 */
internal fun keyboardShown(target: Int, visible: Boolean, onScreen: () -> Boolean): Boolean = target > 0 || visible && onScreen()

/** Runs [then] when the person closes the keyboard while [enabled] ([KeyboardWatch]). */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun OnKeyboardClosed(enabled: () -> Boolean, then: () -> Unit) {
    val context = LocalContext.current
    val view = LocalView.current
    val density by rememberUpdatedState(LocalDensity.current)
    val window = LocalWindowInfo.current
    val target by rememberUpdatedState(WindowInsets.imeAnimationTarget)
    val visible by rememberUpdatedState(WindowInsets.isImeVisible)
    val hardware by rememberUpdatedState(LocalConfiguration.current.hardKeyboardHidden == Configuration.HARDKEYBOARDHIDDEN_NO)
    val lifecycle by LocalLifecycleOwner.current.lifecycle.currentStateFlow.collectAsState()
    val counts by rememberUpdatedState(enabled)
    val run by rememberUpdatedState(then)
    LaunchedEffect(view) {
        // (After the tap's first frames: nothing here is needed before the keyboard is up.)
        repeat(2) { withFrameNanos {} }
        var board by mutableStateOf(context.keyboardApp())
        val observer = object : ContentObserver(Handler(Looper.getMainLooper())) {
            override fun onChange(selfChange: Boolean) {
                board = context.keyboardApp()
            }
        }
        context.contentResolver.registerContentObserver(Settings.Secure.getUriFor(Settings.Secure.DEFAULT_INPUT_METHOD), false, observer)
        val watch = KeyboardWatch({ context.keyboardApp() }) { run() }
        try {
            snapshotFlow {
                val shown = keyboardShown(target.getBottom(density), visible) {
                    ViewCompat.getRootWindowInsets(view)?.isVisible(WindowInsetsCompat.Type.ime()) == true
                }
                shown to KeyboardAround(window.containerSize, window.isWindowFocused, lifecycle.isAtLeast(Lifecycle.State.RESUMED), hardware, board)
            }.collectLatest { (shown, around) -> watch.see(shown, around) { counts() } }
        } finally {
            context.contentResolver.unregisterContentObserver(observer)
        }
    }
}

/** How many of the app's own windows that take the keyboard's focus are up: sheets, menus, viewers. */
internal val ownWindows = mutableIntStateOf(0)

/** In the composition of such a window while it's up ([KeyboardStaysClosed]). */
@Composable
internal fun OwnWindow() {
    DisposableEffect(Unit) {
        ownWindows.intValue++
        onDispose { ownWindows.intValue-- }
    }
}

/**
 * A keyboard the person closed stays closed after a menu, a sheet or a viewer of the app: as one opens
 * ([OwnWindow]), [leave] gives up the field's focus, for with a field still focused Android brings the
 * keyboard back once that window goes, over what the menu said (OUMnxrsm). Only while [enabled], which
 * says that the caret is in a field of the caller's. A keyboard that was up comes back as before.
 *
 * Nothing else takes the caret away: not closing the keyboard, not the notification shade or another
 * app, for leaving a field adds what's half written in it. With a hardware keyboard the field keeps the
 * focus too, and so an on-screen keyboard used beside one still comes back after a menu. So it does
 * after a link's menu, whose words are in that field (EnsydoMenu's `keepsField`).
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun KeyboardStaysClosed(enabled: () -> Boolean, leave: () -> Unit) {
    val density by rememberUpdatedState(LocalDensity.current)
    val target by rememberUpdatedState(WindowInsets.imeAnimationTarget)
    val visible by rememberUpdatedState(WindowInsets.isImeVisible)
    val hardware by rememberUpdatedState(LocalConfiguration.current.hardKeyboardHidden == Configuration.HARDKEYBOARDHIDDEN_NO)
    val counts by rememberUpdatedState(enabled)
    val go by rememberUpdatedState(leave)
    val closed = remember { booleanArrayOf(false) }
    OnKeyboardClosed(enabled) { closed[0] = true }
    LaunchedEffect(Unit) {
        var windows = ownWindows.intValue
        snapshotFlow { (target.getBottom(density) > 0 || visible) to ownWindows.intValue }.collect { (up, now) ->
            if (up) closed[0] = false
            val opened = now > windows
            windows = now
            if (opened && closed[0] && !hardware && counts()) go()
        }
    }
}

private fun Context.keyboardApp(): String? = Settings.Secure.getString(contentResolver, Settings.Secure.DEFAULT_INPUT_METHOD)
