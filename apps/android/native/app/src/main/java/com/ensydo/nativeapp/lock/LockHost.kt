package com.ensydo.nativeapp.lock

import android.os.Build
import android.view.Choreographer
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.createLifecycleAwareWindowRecomposer
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.lifecycleScope
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.SecretWindow
import kotlin.coroutines.resume
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine

/** The lock as Settings shows it. */
@Immutable
data class LockState(
    val setting: LockSetting? = null,
    /** The phone has a PIN, pattern or password; null: not looked yet. */
    val secure: Boolean? = null,
    /** A change is being asked about or kept. */
    val busy: Boolean = false,
    /** The last change couldn't be kept. */
    val failed: Boolean = false,
)

/** What Settings changes the lock with; [set] null: off. */
@Immutable
class LockControl(val state: StateFlow<LockState>, val set: (LockSetting?) -> Unit)

/** The activity's; null in a preview or a test. */
val LocalLockControl = staticCompositionLocalOf<LockControl?> { null }

/**
 * The lock's cover over [activity]: while [AppLock] is locked, nothing of the app shows, is read out,
 * takes a touch or a key, or changes on screen, its sheets and dialogs included; all of it is as it
 * was once it's open. A start that's locked doesn't draw the app at all until then ([opened]).
 * On the main thread; made with the activity.
 */
// @feature:settings.app-lock
class LockHost(
    private val activity: ComponentActivity,
    private val opened: () -> Unit,
    /** Back on the cover: out of the app. */
    private val leave: () -> Unit = { activity.moveTaskToBack(true) },
    private val drawn: () -> Boolean,
) {
    private val check = OwnerCheck(activity)
    private lateinit var lock: AppLock
    private lateinit var shade: AppShade
    private lateinit var gate: LockGate
    private lateinit var look: CoverLook

    private var cover: ComposeView? = null
    private var opening: Job? = null
    private var hidden = emptyList<HiddenWindow>()

    /** This way back was asked already: a no leaves the cover with its button. */
    private var asked = false

    /** The phone's own page stopped us: coming back from it isn't a new way back, whether its answer is here before the start or after. */
    private var underPage = false

    /** The cover's first frame is made ([MainActivity] holds the window's until then). */
    var coverDrawn = false
        private set

    private val back = object : OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
            leave()
        }
    }

    private val _state = MutableStateFlow(LockState())
    val control = LockControl(_state.asStateFlow(), ::change)

    /** The phone's own page is started by the lock itself: that isn't another app started for a result. */
    val startsPage: Boolean get() = check.starting

    internal fun attach(lock: AppLock, shade: AppShade, gate: LockGate, look: CoverLook) {
        this.lock = lock
        this.shade = shade
        shade.onEnter = ::unlock
        this.gate = gate
        this.look = look
        activity.lifecycleScope.launch { lock.locked.collect { follow() } }
        activity.lifecycleScope.launch {
            lock.setting.collect { s ->
                _state.update { it.copy(setting = s) }
                keepOutOfRecents(s != null)
            }
        }
        follow()
    }

    /** Before the next frame is drawn: what [AppLock] says is on screen. */
    fun follow() {
        if (lock.locked.value) shut() else open()
    }

    fun started() {
        if (!underPage) asked = false
        follow()
    }

    fun resumed() {
        underPage = false
        lookForScreenLock()
        if (!lock.locked.value || asked || check.asking) return
        asked = true
        unlock()
    }

    fun stopped() {
        underPage = check.onPage
        check.left()
    }

    /**
     * A window that came up meanwhile (a dialog on its way as the lock closed), or the way back from
     * Android's settings beside the app in split screen, which doesn't pause it.
     */
    fun focusChanged(has: Boolean) {
        if (lock.locked.value) hideWindows()
        if (has) lookForScreenLock()
    }

    private fun lookForScreenLock() {
        activity.lifecycleScope.launch {
            val secure = check.secure()
            _state.update { it.copy(secure = secure) }
        }
    }

    private fun unlock() {
        activity.lifecycleScope.launch {
            // (No screen lock on the phone any more: nothing to ask for, and nobody is locked out of their tasks.)
            if (check.ask() != Owner.NotShown) lock.open()
        }
    }

    /** On, off, later or with titles: whatever makes it weaker asks first, right then. */
    private fun change(to: LockSetting?) {
        val now = lock.setting.value
        if (to == now || _state.value.busy) return
        _state.update { it.copy(busy = true, failed = false) }
        activity.lifecycleScope.launch {
            try {
                if (asksFirst(now, to)) {
                    when (check.ask(confirm = true)) {
                        Owner.There -> lock.open()
                        Owner.NotShown -> return@launch
                        Owner.NoScreenLock -> if (now == null) {
                            _state.update { it.copy(secure = false) }
                            return@launch
                        }
                    }
                }
                val app = activity.applicationContext
                val kept = lock.set(to) { AppLock.redraw(app) }
                _state.update { it.copy(failed = !kept) }
            } finally {
                _state.update { it.copy(busy = false) }
            }
        }
    }

    private fun shut() {
        opening?.cancel()
        opening = null
        gate.shut = true
        shade.shut = true
        // No keyboard of the phone's over the cover, and none that types into the field below it.
        activity.window.addFlags(WindowManager.LayoutParams.FLAG_ALT_FOCUSABLE_IM)
        WindowCompat.getInsetsController(activity.window, activity.window.decorView).hide(WindowInsetsCompat.Type.ime())
        hideWindows()
        // Again, so it's before the app's own ways back, some of them newer than a cover that was about to go.
        back.remove()
        activity.onBackPressedDispatcher.addCallback(back)
        if (cover != null) return
        val content = activity.findViewById<ViewGroup>(android.R.id.content)
        cover = ComposeView(activity).also { v ->
            // Its own state: without an ID it would take the app's, kept from before the process died.
            v.id = R.id.app_lock_cover
            v.setParentCompositionContext(v.createLifecycleAwareWindowRecomposer(lifecycle = activity.lifecycle))
            v.setContent { LockCover(look, onDrawn = { coverDrawn = true }, onUnlock = ::unlock) }
            // The cursor stays in the app's field ([AppShade]); without one the cover's button can have it.
            v.descendantFocusability = if (shade.hasFocus()) ViewGroup.FOCUS_BLOCK_DESCENDANTS else ViewGroup.FOCUS_AFTER_DESCENDANTS
            // Nothing falls through to what's below while it opens.
            @Suppress("ClickableViewAccessibility")
            v.setOnTouchListener { _, _ -> true }
            content.addView(v, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        }
    }

    private fun open() {
        gate.shut = false
        shade.shut = false
        activity.window.clearFlags(WindowManager.LayoutParams.FLAG_ALT_FOCUSABLE_IM)
        opened()
        val over = cover ?: return
        if (opening != null) return
        // The cover stays until the app is drawn below it.
        opening = activity.lifecycleScope.launch {
            do frame() while (!drawn())
            frame()
            back.remove()
            (over.parent as? ViewGroup)?.removeView(over)
            cover = null
            for (w in hidden) w.show()
            hidden = emptyList()
            opening = null
        }
    }

    private fun hideWindows() {
        val up = OwnWindows.of(activity).filter { it.visibility == View.VISIBLE }
        hidden = hidden + up.map { HiddenWindow(it, activity.windowManager) }
    }

    /** The picture in the recent apps: none while the lock is on. Before Android 13 that takes the screenshots along. */
    private fun keepOutOfRecents(on: Boolean) {
        if (Build.VERSION.SDK_INT >= 33) activity.setRecentsScreenshotEnabled(!on) else SecretWindow.set(activity.window, "lock", on)
    }

    private suspend fun frame() = suspendCancellableCoroutine { c ->
        val then = Choreographer.FrameCallback { c.resume(Unit) }
        Choreographer.getInstance().postFrameCallback(then)
        c.invokeOnCancellation { Choreographer.getInstance().removeFrameCallback(then) }
    }

    companion object {
        /** Whether going from [now] to [to] needs the phone's owner; making it stricter doesn't. */
        internal fun asksFirst(now: LockSetting?, to: LockSetting?): Boolean =
            now == null || to == null || to.after.ms > now.after.ms || to.showsTasks && !now.showsTasks
    }
}
