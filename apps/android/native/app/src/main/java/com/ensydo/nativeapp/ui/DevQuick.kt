package com.ensydo.nativeapp.ui

import android.annotation.SuppressLint
import android.app.Activity
import android.graphics.PixelFormat
import android.os.Build
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewTreeObserver
import android.view.WindowManager
import android.view.inspector.WindowInspector
import android.widget.FrameLayout
import androidx.activity.compose.LocalActivity
import androidx.compose.animation.core.animate
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionContext
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCompositionContext
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.ViewCompositionStrategy
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.dp
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.findViewTreeLifecycleOwner
import androidx.lifecycle.setViewTreeLifecycleOwner
import androidx.savedstate.findViewTreeSavedStateRegistryOwner
import androidx.savedstate.setViewTreeSavedStateRegistryOwner
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.nav.Nav
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.ui.lucide.Code
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** Where the button rests: at which side, and how far down its room it is (0 to 1). */
@Immutable
data class QuickPlace(val left: Boolean = false, val down: Float = 0.6f) {
    /** Its top left corner for a button of [size] px in [room]; a keyboard from [floor] down pushes it up. */
    fun at(room: IntRect, size: Int, floor: Int = room.bottom): IntOffset {
        val y = room.top + (down * max(0, room.height - size)).roundToInt()
        return IntOffset(if (left) room.left else room.right - size, max(room.top, min(y, floor - size)))
    }

    companion object {
        /** The nearest side for one let go at [at]. */
        fun near(at: IntOffset, room: IntRect, size: Int): QuickPlace {
            val free = max(1, room.height - size)
            return QuickPlace(at.x + size / 2 < room.center.x, ((at.y - room.top) / free.toFloat()).coerceIn(0f, 1f))
        }
    }
}

/** Asks every sheet that's up to close, as a swipe down does (each time it goes up). */
internal val sheetsAsked = mutableIntStateOf(0)

internal const val DEVELOPER = "developer"
private val Route.isDeveloper get() = this is Route.SettingsPage && id == DEVELOPER

/**
 * [DevSwitches.QuickAccess]: a small round button over every screen that opens Settings › Developer,
 * and there goes back to the screen before. What's open over the screen closes first, as on Back:
 * sheets, search, and the task card ([afterCard] runs what it's given once that has saved and
 * closed); a task's card is open again on the way back. English only, as Developer is.
 */
@Composable
internal fun DevQuick(ui: Chrome, nav: Nav, route: Route, ready: Boolean, afterCard: (() -> Unit) -> Unit) {
    val dev = LocalDev.current
    if (!ready || !dev.shown || !dev.isOn(DevSwitches.QuickAccess)) return
    // The card it closed, and the screen that was over.
    var closed by remember { mutableStateOf<Pair<Route, TaskRow>?>(null) }
    LaunchedEffect(route) {
        if (route.isDeveloper) return@LaunchedEffect
        closed?.let { (from, task) -> if (from == route && ui.card == null) ui.card = CardRequest(task, CardOrigin.None, still = true) }
        closed = null
    }
    val tap by rememberUpdatedState {
        sheetsAsked.intValue++
        ui.barCard = null
        ui.headerMenu = null
        ui.holdMenu = false
        ui.searchLifted = false
        if (route.isDeveloper) {
            if (!nav.back()) nav.start(Route.Inbox)
        } else {
            val task = ui.card?.task
            val go = {
                closed = task?.let { route to it }
                nav.go(Route.SettingsPage(DEVELOPER))
            }
            if (ui.card == null) go() else afterCard(go)
        }
    }
    QuickButton(if (route.isDeveloper) "Back from Developer" else "Open Developer") { tap() }
}

@Composable
private fun QuickButton(name: String, onTap: () -> Unit) {
    val activity = LocalActivity.current ?: return
    val store = remember(activity) { DevStore.of(activity) }
    val size = with(LocalDensity.current) { SIZE.roundToPx() }
    val margin = with(LocalDensity.current) { MARGIN.roundToPx() }
    val motion by rememberUpdatedState(LocalMotion.current)
    var place by remember { mutableStateOf(store.quick) }
    val put = { p: QuickPlace -> place = p; store.keepQuick(p) }
    val said by rememberUpdatedState(name)
    val tap by rememberUpdatedState(onTap)
    val window = remember(activity, size) { QuickWindow(activity, size) }
    window.onDropped = { at -> put(QuickPlace.near(at, window.room, size)) }

    // Measured again when the bars, the keyboard or the window change.
    val density = LocalDensity.current
    val keyboard = WindowInsets.ime.getBottom(density)
    val bars = WindowInsets.systemBars.let { it.getTop(density) to it.getBottom(density) }
    val screen = LocalWindowInfo.current.containerSize
    val (room, floor) = remember(keyboard, bars, screen, margin) { roomIn(activity.window.decorView, margin) }
    window.room = room

    val parent = rememberCompositionContext()
    DisposableEffect(window) {
        window.at = place.at(room, size, floor)
        window.open(parent) {
            val c = LocalColors.current
            Box(
                Modifier
                    .fillMaxSize()
                    .semantics { testTagsAsResourceId = true }
                    .padding(RIM)
                    .clip(CircleShape)
                    .background(c.foreground)
                    .tap { tap() }
                    .testTag("dev-quick")
                    .semantics {
                        contentDescription = said
                        customActions = listOf(
                            CustomAccessibilityAction(if (place.left) "Move to the right" else "Move to the left") { put(place.copy(left = !place.left)); true },
                            CustomAccessibilityAction("Move up") { put(place.copy(down = max(0f, place.down - STEP))); true },
                            CustomAccessibilityAction("Move down") { put(place.copy(down = min(1f, place.down + STEP))); true },
                        )
                    },
                contentAlignment = Alignment.Center,
            ) { Ico(LucidePaths.Code, c.background, 20.dp) }
        }
        onDispose { window.close() }
    }
    // Dropped, moved by TalkBack, or its room changed: to its place.
    LaunchedEffect(window, place, room, floor, window.drops) {
        val from = window.at
        val to = place.at(room, size, floor)
        if (from == to) return@LaunchedEffect
        animate(0f, 1f, animationSpec = motion.tween(EnsydoTokens.duration.move)) { v, _ ->
            if (!window.held) window.at = IntOffset(lerpF(from.x.toFloat(), to.x.toFloat(), v).roundToInt(), lerpF(from.y.toFloat(), to.y.toFloat(), v).roundToInt())
        }
    }
}

/** Where the button may be, clear of the bars, the cutout and the back gesture's edges; and where the keyboard starts. */
private fun roomIn(decor: View, margin: Int): Pair<IntRect, Int> {
    val insets = ViewCompat.getRootWindowInsets(decor)
    val bars = insets?.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
    val edges = insets?.getInsets(WindowInsetsCompat.Type.systemGestures())
    val keyboard = insets?.getInsets(WindowInsetsCompat.Type.ime())?.bottom ?: 0
    val left = max(margin, max(bars?.left ?: 0, edges?.left ?: 0))
    val right = max(margin, max(bars?.right ?: 0, edges?.right ?: 0))
    val bottom = max(bars?.bottom ?: 0, edges?.bottom ?: 0) + margin
    val room = IntRect(left, (bars?.top ?: 0) + margin, max(left, decor.width - right), max(0, decor.height - bottom))
    return room to min(room.bottom, decor.height - keyboard - margin)
}

/**
 * The button's own window, as small as the button, so every touch beside it stays the app's. Sheets
 * and dialogs are windows too: when one opens, this goes on top again. It never takes the focus, so
 * the keyboard and Back stay with what's below.
 */
@SuppressLint("ViewConstructor")
private class QuickWindow(private val activity: Activity, private val size: Int) : FrameLayout(activity) {
    var room = IntRect.Zero
    var onDropped: (IntOffset) -> Unit = {}

    /** A finger drags it. */
    var held = false
        private set

    /** How often it was let go (at the place it had, too: it goes back there). */
    var drops by mutableIntStateOf(0)
        private set

    private val content = ComposeView(activity)
    private val slop = ViewConfiguration.get(activity).scaledTouchSlop
    private val params = WindowManager.LayoutParams(
        size, size,
        WindowManager.LayoutParams.TYPE_APPLICATION,
        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
        PixelFormat.TRANSLUCENT,
    ).apply {
        gravity = Gravity.TOP or Gravity.LEFT
        title = "Developer quick access"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            fitInsetsTypes = 0
            layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }
    }

    var at: IntOffset
        get() = IntOffset(params.x, params.y)
        set(v) {
            if (v == at) return
            params.x = v.x
            params.y = v.y
            if (isAttachedToWindow) activity.windowManager.updateViewLayout(this, params)
        }

    // Another window opened or closed: the one that had the focus tells.
    private val focus = ViewTreeObserver.OnWindowFocusChangeListener { f -> say("focus $f"); post(::onTop) }
    private val watched = mutableListOf<View>()

    private var under = 0
    private fun names() = WindowInspector.getGlobalWindowViews().joinToString { v -> (v.layoutParams as? WindowManager.LayoutParams).let { "${it?.type} ${if (v === this) "QUICK" else v.javaClass.simpleName} f=${v.hasWindowFocus()} a=${v.isAttachedToWindow}" } }
    private fun say(what: String) { android.util.Log.w("QuickDiag", "$what: ${names()} watched=${watched.size}") }
    private val tick = object : Runnable {
        override fun run() {
            say("tick")
            val last = WindowInspector.getGlobalWindowViews().lastOrNull() === this@QuickWindow
            under = if (last) 0 else under + 1
            if (under == 2) { say("tick again"); again() }
            activity.window.decorView.postDelayed(this, 500)
        }
    }

    fun open(parent: CompositionContext, draw: @Composable () -> Unit) {
        val decor = activity.window.decorView
        setViewTreeLifecycleOwner(decor.findViewTreeLifecycleOwner())
        setViewTreeSavedStateRegistryOwner(decor.findViewTreeSavedStateRegistryOwner())
        // (Taken down and put up again to be on top, it stays composed.)
        content.setViewCompositionStrategy(ViewCompositionStrategy.DisposeOnViewTreeLifecycleDestroyed)
        content.setParentCompositionContext(parent)
        content.setContent(draw)
        addView(content)
        activity.windowManager.addView(this, params)
        onTop()
        activity.window.decorView.postDelayed(tick, 500)
    }

    fun close() {
        watch(emptyList())
        content.disposeComposition()
        if (isAttachedToWindow) activity.windowManager.removeViewImmediate(this)
    }

    /** Above the windows opened since; a menu's belongs to the one it opened from, which this is above already. */
    private fun onTop() {
        say("onTop")
        if (!isAttachedToWindow || activity.isFinishing) return
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            // (Which windows there are can't be asked.)
            val decor = activity.window.decorView
            watch(listOf(decor))
            if (!decor.hasWindowFocus()) again()
            return
        }
        val windows = WindowInspector.getGlobalWindowViews().filter { v ->
            v.isAttachedToWindow && ((v.layoutParams as? WindowManager.LayoutParams)?.type ?: 0) <= WindowManager.LayoutParams.LAST_APPLICATION_WINDOW
        }
        watch(windows - this)
        if (windows.lastOrNull() !== this) again()
    }

    private fun again() {
        activity.windowManager.removeViewImmediate(this)
        activity.windowManager.addView(this, params)
    }

    private fun watch(windows: List<View>) {
        (watched - windows.toSet()).forEach { it.viewTreeObserver.removeOnWindowFocusChangeListener(focus) }
        (windows - watched.toSet()).forEach { it.viewTreeObserver.addOnWindowFocusChangeListener(focus) }
        watched.clear()
        watched += windows
    }

    // The finger's place on the screen: the window moves under it, so its own coordinates don't hold still.
    private var downX = 0f
    private var downY = 0f
    private var from = IntOffset.Zero

    override fun onInterceptTouchEvent(e: MotionEvent): Boolean {
        when (e.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                downX = e.rawX
                downY = e.rawY
                from = at
            }
            MotionEvent.ACTION_MOVE -> held = held || hypot(e.rawX - downX, e.rawY - downY) > slop
        }
        return held
    }

    @SuppressLint("ClickableViewAccessibility") // A tap is the button's in [content]; TalkBack moves it by its actions.
    override fun onTouchEvent(e: MotionEvent): Boolean {
        when (e.actionMasked) {
            MotionEvent.ACTION_MOVE -> if (held) {
                at = IntOffset(
                    (from.x + e.rawX - downX).roundToInt().coerceIn(room.left, max(room.left, room.right - size)),
                    (from.y + e.rawY - downY).roundToInt().coerceIn(room.top, max(room.top, room.bottom - size)),
                )
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> if (held) {
                held = false
                onDropped(at)
                drops++
            }
        }
        return true
    }
}

/** Settings › Developer's list: with the button on, where it was left. */
@Composable
internal fun rememberDeveloperList(store: DevStore?): LazyListState {
    val start = remember { store?.takeIf { it.state.value?.isOn(DevSwitches.QuickAccess) == true }?.developerAt ?: (0 to 0) }
    val list = rememberLazyListState(start.first, start.second)
    DisposableEffect(list, store) {
        onDispose { store?.keepDeveloperAt(list.firstVisibleItemIndex to list.firstVisibleItemScrollOffset) }
    }
    return list
}

/** A touch target, the disc a little smaller. */
private val SIZE = 48.dp
private val RIM = 3.dp
private val MARGIN = 8.dp

/** How far TalkBack's Move up and Move down go. */
private const val STEP = 0.2f
