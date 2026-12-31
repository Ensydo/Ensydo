package com.ensydo.nativeapp.ui

import android.os.SystemClock
import androidx.compose.animation.core.Easing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animate
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.lerp
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.isUnspecified
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.ResolvedTextDirection
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.offset
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import com.ensydo.nativeapp.CardChecklist
import com.ensydo.nativeapp.CardFacts
import com.ensydo.nativeapp.CheckLine
import com.ensydo.nativeapp.DraftLine
import com.ensydo.nativeapp.NewTaskDraft
import com.ensydo.nativeapp.Progress
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.TaskRow as Task
import com.ensydo.nativeapp.ask.Ask
import com.ensydo.nativeapp.ask.StepDrafts
import com.ensydo.nativeapp.ask.offersSteps
import com.ensydo.nativeapp.ask.stepsMenuEntry
import com.ensydo.nativeapp.guide.Guide
import com.ensydo.nativeapp.guide.GuideDrafting
import com.ensydo.nativeapp.guide.guideAnchor
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.ChipTransformation
import com.ensydo.nativeapp.notes.LinkTap
import com.ensydo.nativeapp.notes.LocalNoteLinks
import com.ensydo.nativeapp.notes.NoteLink
import com.ensydo.nativeapp.notes.NoteLinkContext
import com.ensydo.nativeapp.notes.NoteLinkMenu
import com.ensydo.nativeapp.notes.NotesCore
import com.ensydo.nativeapp.notes.NotesDraft
import com.ensydo.nativeapp.notes.NotesEditor
import com.ensydo.nativeapp.notes.NotesModel
import com.ensydo.nativeapp.notes.NotesView
import com.ensydo.nativeapp.notes.SaveNotes
import com.ensydo.nativeapp.notes.UniffiNotesCore
import com.ensydo.nativeapp.notes.editTitle
import com.ensydo.nativeapp.notes.linkAt
import com.ensydo.nativeapp.notes.linkTaps
import com.ensydo.nativeapp.tips.Tips
import com.ensydo.nativeapp.ui.dates.QuickDay
import com.ensydo.nativeapp.ui.dates.WhenButtons
import com.ensydo.nativeapp.ui.dates.WhenButtonsComing
import com.ensydo.nativeapp.ui.dates.WhenModel
import com.ensydo.nativeapp.ui.dates.WhenPage
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.ChevronDown
import com.ensydo.nativeapp.ui.lucide.CircleSlash
import com.ensydo.nativeapp.ui.lucide.Copy
import com.ensydo.nativeapp.ui.lucide.CornerLeftUp
import com.ensydo.nativeapp.ui.lucide.Ellipsis
import com.ensydo.nativeapp.ui.lucide.Eye
import com.ensydo.nativeapp.ui.lucide.Flag
import com.ensydo.nativeapp.ui.lucide.FolderInput
import com.ensydo.nativeapp.ui.lucide.ListChecks
import com.ensydo.nativeapp.ui.lucide.ListIndentDecrease
import com.ensydo.nativeapp.ui.lucide.ListTree
import com.ensydo.nativeapp.ui.lucide.MessageSquarePlus
import com.ensydo.nativeapp.ui.lucide.Paperclip
import com.ensydo.nativeapp.ui.lucide.Pin
import com.ensydo.nativeapp.ui.lucide.PinOff
import com.ensydo.nativeapp.ui.lucide.Plus
import com.ensydo.nativeapp.ui.lucide.Signature
import com.ensydo.nativeapp.ui.lucide.SkipForward
import com.ensydo.nativeapp.ui.lucide.SquareCheck
import com.ensydo.nativeapp.ui.lucide.StickyNote
import com.ensydo.nativeapp.ui.lucide.Tag
import com.ensydo.nativeapp.ui.lucide.Trash2
import com.ensydo.nativeapp.ui.lucide.Undo2
import com.ensydo.nativeapp.ui.lucide.User
import com.ensydo.nativeapp.ui.tokens.ControlsTouch
import com.ensydo.nativeapp.ui.lucide.X
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import androidx.lifecycle.compose.LocalLifecycleOwner

/** Where a card comes from: a row's box, the + (a new task), the place in the list + was let go on, or nowhere (a search result). */
sealed interface CardOrigin {
    data class Row(val rect: Rect) : CardOrigin
    data class Plus(val center: Offset) : CardOrigin
    data class Spot(val place: PlusPlace) : CardOrigin
    data object None : CardOrigin
}

/**
 * [section]: a new task's place in the open list (a board's column in view): `""` for no section, null for its end as quick add picks it.
 * [at]: a new task's day on the calendar, and where on its hours the finger was.
 */
data class CardRequest(
    val task: Task?,
    val origin: CardOrigin,
    val nonce: Long = System.nanoTime(),
    val section: String? = null,
    /** A new task's list, where the page has several ([section]'s: an area's board); null: the page's. */
    val list: String? = null,
    val at: CalendarSpot? = null,
    /** Opens with its ⋯ menu shown (a row swiped to Menu). */
    val more: Boolean = false,
    /** A new note's card (+ held, Note): added as a note. */
    val note: Boolean = false,
    /** A new task's card that goes right above or below a task (+ dragged in, Shift+Enter's next one). */
    val beside: Beside? = null,
    /** A new task's card in the list's Pinned (+ dragged onto it): added pinned (the core's `Place.pinned`). */
    val pinned: Boolean = false,
    /** A new task's card for the Inbox, whatever the screen (+ dropped on the Inbox target). */
    val inbox: Boolean = false,
    /** A new task's card that starts listening (the quick-add notification's Speak). */
    val listen: Boolean = false,
    /** A note just made (+ in a notebook, NewNote.kt): its title focused and selected, so typing replaces it. */
    val selectTitle: Boolean = false,
    /** Open already, without a ride: the screen was built again around it (OpenCard.kt). */
    val still: Boolean = false,
    /** Back after Android ended the app: the core had its task then, so one it doesn't have now is gone. */
    val back: Boolean = false,
    /** With [still]: it fills the screen (Add and start another from a card that does), and is this high (px) once it doesn't; 0: it doesn't. */
    val full: Float = 0f,
    /** What a new task's title starts with (an example on the empty Inbox). */
    val text: String = "",
) {
    internal var hand = CardHand()
        private set

    /** Its list on [route]; a new task's is where quick add puts it: the one it was let go in, the list on screen ([space]), else the [inboxId]. */
    internal fun listOn(route: Route, space: String?, inboxId: String?): String? = when {
        task != null -> task.listId ?: space
        inbox -> inboxId
        list != null -> list
        route == Route.Inbox || route is Route.List -> space
        else -> inboxId
    }

    /** A new task's card opened on a list the user may only look at: it goes to the Inbox. */
    // @feature:share.look-only
    internal fun offLooking(): CardRequest = copy(inbox = true, section = null, beside = null, pinned = false).also { it.hand = hand }

    /** The same open card, its title and place as they are now (OpenCard.kt). */
    internal fun moved(task: Task?, origin: CardOrigin): CardRequest = copy(task = task, origin = origin).also { it.hand = hand }
}

/** Right above ([before]) or below task [id] of the list on screen (the core's add `Place.beside`), or of [group] of the view on screen. */
data class Beside(val id: String, val before: Boolean, val group: PlusGroup? = null)

/** A day tapped on the calendar ([date], `YYYY-MM-DD`), at [minute] from midnight on its hours (unsnapped: the core picks the time), or on its all-day row (null); held and dragged down to [end], that long. */
data class CalendarSpot(val date: String, val minute: Int?, val end: Int? = null, val quarter: Boolean = false)

// FloatTaskCard's insides at phone width (dp from the card's left and top): the grip's strip, the
// title's line (16.5/22.7) and the box (20) centred on it.
private const val GRIP_H = 14f
private const val TITLE_TOP = 17f
private const val BOX_TOP = 17.8f
private const val TITLE_LINE = 22.7f
private const val TITLE_MID = TITLE_TOP + TITLE_LINE / 2f
private const val BOX_X = 12f
private const val TITLE_X = 42f

/** A subtask's line with its parent, between the grip and the title: the web's 16, with room for a finger. */
private const val PARENT_H = 24f

/** How far a plain row is from the list's side. */
private const val SPOT_X = 8f

/** How long typing in the notes pauses before they're written (the web's editor: 300 ms). */

/** How long a confirmed new task's card waits for its id, then for its row, before it goes back into the + instead. */
private const val ADDED_WAIT_MS = 250L

/** The same for a card for a place in the list on screen without a + to go back into (TalkBack's Add below): its row is there, so it waits longer for it. */
private const val DROPPED_WAIT_MS = 1000L

/** How far the + has turned into its row when the card starts to grow out of it. */
private const val DROPPED_ENOUGH = 0.95f

/** What the title and the line over it leave free for the × of a card beside the list (more than their own edge). */
private val CLOSE_ROOM = 34.dp

/** How long its box shows the tap before the core has said what the task is now. */
private const val TICKED_MS = 1500L

/** A frame at 60 Hz. */
private const val FRAME_MS = 16f

enum class CardPhase { Opening, Rest, Drag, Full, Closing }

private enum class Landing { Full, Card, Closed }

/**
 * The card's moving parts, all on one place so a gesture can take over any animation where it's
 * drawn: [ride] (row → card), [m] (card → full screen), [ty] (pulled down), the veil and the
 * close's fades. Layout fills in the measured geometry.
 */
@Stable
class CardGeo(private val scope: CoroutineScope) {
    var ride by mutableFloatStateOf(0f)
    var m by mutableFloatStateOf(0f)
    var ty by mutableFloatStateOf(0f)
    var veil by mutableFloatStateOf(0f)
    var body by mutableFloatStateOf(1f)
    var alpha by mutableFloatStateOf(1f)
    /** How much of its row's light the card has taken on, on its ride home: it lands as lit as the row then is, which only fades (7TLYPFDU). */
    var glow by mutableFloatStateOf(0f)

    /** What the row stands on, once the card is on its way there. */
    var landsOn by mutableStateOf<Color?>(null)
    /** [CardOrigin.Spot]'s: how far the + has turned into its row (it does before the card grows out of it), and how far the card goes to the + instead of that row. */
    var dropped by mutableFloatStateOf(1f)
    var turned by mutableFloatStateOf(0f)
    internal var spot = false
    /** It stands beside the list (Columns.kt), the whole of its column: nothing drags it. [slide]: how far it has come in. */
    var beside by mutableStateOf(false)
        private set
    var slide by mutableFloatStateOf(1f)
    /** The + is its row now: the card leaves it. */
    internal var onRow: () -> Unit = {}
    /** How much of its row the card's insides still have. */
    internal val rowed: Float get() = (1f - ride) * if (spot) 1f - turned else 1f
    var phase by mutableStateOf(CardPhase.Opening)
    /** Where the card rides back to on closing: its row now, which may have moved since it opened (dZMelzwY). */
    var back by mutableStateOf<Rect?>(null)

    // Measured by the layout.
    var restH = 0f

    /** The same as it opened, with nothing written yet: as high as the next new task's is. */
    var firstH = 0f
    var cardTop = 0f
    var screenH = 0f
    var density = 1f
    /** Drawn by the surface: state, so it's drawn again when only the corners change (under the back gesture). */
    var radius by mutableFloatStateOf(18f)
    /** The card's inside width (px): full screen keeps what's inside at it. */
    var innerW = 0
    /** The middle of the card's box on the screen (0 to 1): what the back gesture shrinks it around. */
    var middle by mutableStateOf(TransformOrigin.Center)
    /** A finger is down on the card. */
    var finger = false
    /** The keyboard's height, as laid out last. */
    var ime = 0f
    /**
     * The keyboard's height as the drag began: a drag closes it, and the card's place, which stands on
     * it, would fall away from under the finger. Held until the card settles, which lets it run out.
     */
    var heldIme by mutableFloatStateOf(0f)
    var motion = Motion()

    private var job: Job? = null
    /** The opening's ride and veil: a finger's drag ([job]) may start while they still play. */
    private var opening: Job? = null
    var active = false
        private set
    private var startedFull = false
    private var wentUp = false
    /** A card in [CardPhase.Drag] is on its way to full screen. */
    private var goesFull = false
    private var landing = Landing.Card
    var onTick: () -> Unit = {}
    var onDragStart: () -> Unit = {}

    private val dist: Float get() = max(160f * density, cardTop)

    fun run(
        ms: Int,
        easing: Easing,
        m: Float? = null,
        ty: Float? = null,
        then: suspend () -> Unit = {},
    ) {
        job?.cancel()
        job = scope.launch {
            val m0 = this@CardGeo.m
            val t0 = this@CardGeo.ty
            val i0 = heldIme
            animate(0f, 1f, animationSpec = motion.tween(ms, easing = easing)) { t, _ ->
                if (m != null) this@CardGeo.m = lerpF(m0, m, t)
                if (ty != null) this@CardGeo.ty = lerpF(t0, ty, t)
                if (m == 0f) heldIme = lerpF(i0, 0f, t)
            }
            then()
        }
    }

    /** The card comes: its ride (or its rise) and the veil, which a close or a drag takes over where they are. */
    fun open(ms: Int, easing: Easing) {
        opening = scope.launch {
            if (dropped < 1f) {
                launch { animate(dropped, 1f, animationSpec = motion.tween(EnsydoTokens.duration.move, easing = Ease.Menu)) { v, _ -> dropped = v } }
                // (Not at its very end: the two are one movement.)
                snapshotFlow { dropped }.first { it >= DROPPED_ENOUGH }
            }
            onRow()
            launch { animate(veil, 1f, animationSpec = motion.tween(EnsydoTokens.duration.veilIn, easing = Ease.InOut)) { v, _ -> veil = v } }
            animate(ride, 1f, animationSpec = motion.tween(ms, easing = easing)) { v, _ -> ride = v }
            if (phase == CardPhase.Opening) phase = CardPhase.Rest
        }
    }

    fun stop() {
        job?.cancel()
        opening?.cancel()
        active = false
    }

    /** The window got room for it beside the list, or lost it: it stands there at once, open as it was. */
    internal fun stand(besideList: Boolean) {
        beside = besideList
        slide = 1f
        if (phase == CardPhase.Closing) return
        stop()
        held = null
        pose = CardPose.rest(full = besideList)
        dropped = 1f
        heldIme = 0f
        phase = if (besideList) CardPhase.Full else CardPhase.Rest
    }

    private fun predicted(): Landing = when {
        m >= 0.5f -> Landing.Full
        ty > restH * 0.5f -> Landing.Closed
        else -> Landing.Card
    }

    /** A finger's vertical move (px, + down) on the card; returns what the card used. */
    fun drag(dy: Float): Float {
        if (phase == CardPhase.Closing || beside) return 0f
        var left = dy
        var m1 = m
        var ty1 = ty
        val starting = !active
        val wasFull = m >= 1f
        if (left < 0f) {
            if (ty1 > 0f) {
                val use = max(left, -ty1)
                ty1 += use
                left -= use
            }
            if (left < 0f && m1 < 1f) {
                val use = max(left, -(1f - m1) * dist)
                m1 -= use / dist
                left -= use
            }
        } else if (left > 0f) {
            if (m1 > 0f) {
                val use = min(left, m1 * dist)
                m1 -= use / dist
                left -= use
            }
            // A pull that went up into the morph can't close.
            if (left > 0f && !(wentUp && !startedFull)) {
                ty1 += left
                left = 0f
            }
        }
        val used = dy - left
        if (used == 0f) return 0f
        if (starting) {
            job?.cancel()
            active = true
            startedFull = wasFull
            goesFull = wasFull
            wentUp = false
            landing = predicted()
            phase = CardPhase.Drag
            heldIme = max(heldIme, ime)
            onDragStart()
        }
        if (m1 > m) wentUp = true
        m = m1.coerceIn(0f, 1f)
        ty = ty1
        val p = predicted()
        if (p != landing) {
            landing = p
            onTick()
        }
        return used
    }

    fun preScroll(dy: Float): Float = when {
        dy < 0f -> drag(dy)
        dy > 0f && (ty > 0f || (m > 0f && m < 1f)) -> drag(dy)
        else -> 0f
    }

    fun postScroll(dy: Float): Float = if (dy > 0f) drag(dy) else 0f

    /** Let go (v px/ms, + down): Android's BottomSheetBehavior-like decider ("material"). */
    fun release(v0: Float, close: () -> Unit, flingOff: (Float) -> Unit): Boolean {
        // A finger still down as the card closes (Back, the veil) no longer moves it.
        if (!active || phase == CardPhase.Closing) return false
        active = false
        val v = if (abs(v0) < 0.05f * density) 0f else v0
        val target = when {
            startedFull -> if (v < 0f || (v == 0f && m >= 0.5f) || (m >= 1f && ty <= 0f)) Landing.Full else Landing.Card
            m > 0f -> if (v < 0f) Landing.Full else if (v == 0f) (if (m >= 0.5f) Landing.Full else Landing.Card) else Landing.Card
            ty > 0f -> {
                val projected = (ty + v * 100f) / max(1f, restH)
                val belowMiddle = cardTop + ty > screenH / 2f
                if (projected > 0.5f && (v > 0.5f || belowMiddle)) Landing.Closed else Landing.Card
            }
            v < 0f -> Landing.Full
            else -> Landing.Card
        }
        when (target) {
            Landing.Full -> toFull(v)
            Landing.Card -> toCard()
            Landing.Closed -> flingOff(v)
        }
        return true
    }

    fun toFull(v: Float = 0f) {
        phase = CardPhase.Drag
        goesFull = true
        // ms(round(260 · (1 − 0.5p) · (flick ? 0.7 : 1))) at pace 1.5.
        val base = EnsydoTokens.duration.open.toFloat() * (1f - 0.5f * m) * (if (abs(v) > 1f * density) 0.7f else 1f)
        run((base * 1.5f).roundToInt().coerceAtLeast(137), Ease.Sheet, m = 1f, ty = 0f) {
            phase = CardPhase.Full
            heldIme = 0f
        }
    }

    fun toCard() {
        phase = CardPhase.Drag
        goesFull = false
        run(390, Ease.Sheet, m = 0f, ty = 0f) { phase = CardPhase.Rest }
    }

    /** The card as it's drawn. */
    internal var pose: CardPose
        get() = CardPose(ride, m, ty, body, veil, alpha, turned, turns = spot)
        set(p) {
            ride = p.ride
            m = p.m
            ty = p.ty
            body = p.body
            veil = p.veil
            alpha = p.alpha
            turned = p.turned
        }

    /** Where the card was as the back gesture took hold of it ([pull]), whether it stays full screen when that's taken back, and what the finger has done since. */
    private class Held(val from: CardPose, val full: Boolean) {
        var moved = 0f
        var faded = 0f
        val speed = GestureSpeed()
    }
    private var held: Held? = null

    /**
     * The back gesture has taken the card [k] (0 to 1) of the way back to its row, which is at [home]
     * ([BackLayers.RIDE]), at [now] (uptime, ms); it's [faded]. [finger]: the same for the finger alone,
     * which goes on when the card has come as far as the gesture takes it.
     */
    internal fun pull(k: Float, faded: Float, home: Rect?, now: Long, finger: Float = k) {
        if (phase == CardPhase.Closing || beside) return
        val h = held ?: run {
            stop()
            if (home != null) back = home
            if (phase == CardPhase.Opening) phase = CardPhase.Rest
            // (Open, it's nowhere near its row: straight to the +.)
            if (spot && ride >= 1f) turned = 1f
            Held(pose, full = phase == CardPhase.Full || (phase == CardPhase.Drag && goesFull)).also { held = it }
        }
        h.moved = k
        h.faded = faded
        h.speed.add(now, finger)
        pose = h.from.ridden(k).let { it.copy(alpha = it.alpha * (1f - faded)) }
    }

    /** The finger let go for the card to close: the rest of its ride home, null when no gesture had it. */
    internal fun letGo(way: CardWay, now: Long): LetGo? {
        val h = held ?: return null
        held = null
        return LetGo(h.from.copy(alpha = h.from.alpha * (1f - h.faded)), way, h.moved, h.speed.at(now))
    }

    /** The gesture was taken back: the card returns the way it came, to where it rests. */
    internal fun takeBack(now: Long) {
        val h = held ?: return
        held = null
        if (phase == CardPhase.Closing) return
        val returns = TakenBack(h.from, CardPose.rest(h.full).copy(turned = h.from.turned), h.moved, h.faded, h.speed.at(now))
        val i0 = heldIme
        val spec = motion.tween<Float>(returns.ms, easing = LinearEasing)
        // Its place is the finger's again at once ([drag] takes [job]); its ride plays on, as while it opens.
        job?.cancel()
        job = scope.launch {
            animate(0f, 1f, animationSpec = spec) { t, _ ->
                val p = returns.at(t)
                m = p.m
                ty = p.ty
                if (!h.full) heldIme = lerpF(i0, 0f, t)
            }
            phase = if (h.full) CardPhase.Full else CardPhase.Rest
            heldIme = 0f
        }
        val dropped0 = dropped
        onRow()
        opening = scope.launch {
            animate(0f, 1f, animationSpec = spec) { t, _ ->
                val p = returns.at(t)
                dropped = lerpF(dropped0, 1f, t)
                turned = p.turned
                ride = p.ride
                body = p.body
                veil = p.veil
                alpha = p.alpha
            }
        }
    }

    /** The card closes some other way: from where the gesture has it. */
    fun drop() {
        held = null
    }
}

/**
 * The floating task card (FloatTaskCard): rides out of its row in 510 ms (the row's strip at
 * radius 8 grows to the card at 18, the title and box move and scale from the row's), sits 6 dp
 * from the sides over a veil, grows to full screen when swiped up (radius → 0, shadow → none), and
 * closes back into its row (420 ms) on Back, the veil or ✓, or flies off when swiped down.
 */
@Composable
fun TaskCardOverlay(
    req: CardRequest,
    /** On a list the user can only look at (share.look-only): all of it to read, nothing to change. */
    looks: Boolean = false,
    /** Its place in a window with several columns; null: over all of the one there is. */
    room: CardRoom? = null,
    /** Beside the list it comes in from the side: not when it takes another one's place there. */
    slides: Boolean = true,
    /** Beside the list: something over the list is open, which Back closes first. */
    backOff: Boolean = false,
    /** The list it's in (or goes to), as Browse names it, and whether that's the Inbox. */
    listName: String,
    inInbox: Boolean,
    /** The list's own icon; null: the plain list's (or the Inbox's). */
    listGlyph: ListGlyph? = null,
    /** The list's colour, which its icon is drawn in. */
    listColor: String? = null,
    /** Its section's name, small under the list's; null: in none. */
    sectionName: String? = null,
    rowRect: (String) -> Rect?,
    /** The colour the row stands on, which the card takes on as it lands. */
    rowGround: (String) -> Color? = { null },
    /** After how many lines its row cuts the title (0: never). */
    rowLines: (String) -> Int = { 2 },
    onSave: (title: String) -> Unit,
    /**
     * A new task's quick add: the marks on its title as typed (the core's), but for the words kept
     * as text; with it, a tap on a mark keeps that word as text and [onSaveNew] adds the task.
     */
    quickMarks: (suspend (text: String, kept: List<String>) -> List<QuickMark>)? = null,
    /** Asked to close from outside the card: it saves and closes as on Back. */
    shut: Boolean = false,
    /** What else [quickMarks] goes by (a date picked by hand, a note): the title is read again when it changes. */
    marksBy: Any? = null,
    /** Adds the new task with the words kept as text (lower-cased, as the core reads them); false when nothing was sent (not unlocked yet): what's written is kept. */
    onSaveNew: (suspend (title: String, kept: List<String>, draft: NewTaskDraft) -> Boolean)? = null,
    /** Asked before a new task's card adds it and closes: false (said on screen) when there's no list for it yet, and the card stays. */
    mayAdd: () -> Boolean = { true },
    /**
     * Shift+Enter in a new task's title (a hardware keyboard): adds it as [onSaveNew] does and the
     * caller opens the next card right below it. Null where tasks don't chain (Enter's close).
     */
    onAddAgain: AddNew? = null,
    /**
     * The id of the next task added (the core's add call's end): a new task's card, confirmed,
     * closes into its row as an open one does (the web's FloatNewCards), when its row is on screen.
     */
    awaitAdded: (suspend () -> String?)? = null,
    onRename: (task: Task, title: String) -> Unit,
    /** The task's notes (Markdown) from the core's task card; null until it has them. A new task has none. */
    body: String? = null,
    /** Whether a null [body] is still on its way: what's under the notes waits for them. */
    bodyComing: Boolean = false,
    /** The notes after an edit, as Markdown: written after a short pause and when the card closes. */
    onBody: (task: Task, markdown: String, from: String?) -> Unit = { _, _, _ -> },
    notesCore: NotesCore = UniffiNotesCore(""),
    /** How the links in the notes look and what a tap on one does (the chips are the tasks the core's task card lists). */
    links: NoteLinkContext = NoteLinkContext.None,
    /** A tap on a chip: the card closes as it does for ✓ (a changed title is kept), then this opens the task. */
    onOpenTask: (String) -> Unit = {},
    /** What's set on the task, from the core's task card: its chips over the band. */
    facts: CardFacts = CardFacts(),
    onDone: (flashId: String?) -> Unit,
    onCheckOff: (String) -> Unit,
    onUncheck: (String) -> Unit,
    /** Pins or unpins it (⋯ → Pin). */
    onPin: (task: Task, pinned: Boolean) -> Unit = { _, _ -> },
    /** Deletes it (⋯ → Delete task), once the card has closed. */
    onDelete: (task: Task) -> Unit = {},
    /** Takes it out of the trash: the note a card of one in there has ([CardFacts.trashed]); null: only to look at, no button. */
    onRestore: ((task: Task) -> Unit)? = null,
    /** Won't do (its ⋯), for the series when the sheet asked and that was picked. */
    onWontDo: (task: Task, series: Boolean) -> Unit = { _, _ -> },
    onSkip: ((task: Task) -> Unit)? = null,
    /** Its tags chip: the tag sheet (App.kt's). */
    onTags: (() -> Unit)? = null,
    /** Sets its priority, 0 (none) to 3 (high): its chip and ⋯ → Priority open the picker. */
    onPriority: ((task: Task, priority: Int) -> Unit)? = null,
    /** A new task's priority picked on its card (its chip and ⋯ → Priority, as a task's): kept with its other picks until ✓. */
    onDraftPriority: ((priority: Int) -> Unit)? = null,
    /** A new task's checklist button: the core's `draft_checklist` (KeptFields.switchChecklist). */
    onDraftChecklist: ((input: String) -> String?)? = null,
    /** Turns it into a note ([toNote]) or back into a task (⋯, an open one only, as on the web). */
    onConvert: ((task: Task, toNote: Boolean) -> Unit)? = null,
    /** Duplicates it with its subtasks (⋯): the card closes onto the original, the copy right below it. */
    onDuplicate: ((task: Task) -> Unit)? = null,
    /** A subtask made a task of its own (⋯ → Make it a normal task, as on the web). */
    onUnnest: ((task: Task) -> Unit)? = null,
    /** Its assignee chip: the member picker; null where the list doesn't let the user assign. */
    onAssignee: (() -> Unit)? = null,
    /** Other features' entries in ⋯, after Pin ([CardMenuEntry]). */
    moreEntries: List<CardMenuEntry> = emptyList(),
    /** Its ⋯ opened or closed: [moreEntries] work out what costs something only while it shows. */
    onMenuShown: (Boolean) -> Unit = {},
    /** Opens already full screen, with no ride (a screenshot of the maximized card). */
    startFull: Boolean = false,
    /** Its dates from the core's task card (the When chip), a new task's from its draft card ([DraftPicks]); null until the core has them. */
    dates: WhenModel? = null,
    /** A tap on a date button: the picker opens on this page. */
    onWhen: (WhenPage) -> Unit = {},
    /** What ⋯'s sub-menus show, as pages of its sheet; the band's place opens [CardPages.move] too (the web's `detail-place`). */
    pages: CardPages = CardPages(),
    /** A quick day set from ⋯ itself ([MenuSet]); null: only from the When picker. */
    onQuickDay: ((QuickDay) -> Unit)? = null,
    /** What ⋯ → Attach picks from ([attachEntries]); empty: it can't be used. */
    attachFrom: List<CardMenuEntry> = emptyList(),
    /** Draws a new drawing for the task; null: not offered. */
    onDraw: (() -> Unit)? = null,
    /** Opens with ⋯'s sheet shown: a row swiped to Menu (its menu is the card's), and screenshots of it. */
    startMore: Boolean = false,
    /** Its subtasks from the core's task card, open ones first, and how many of them are done. */
    subtasks: List<Task> = emptyList(),
    subtaskProgress: Progress? = null,
    /** A subtask's box: done or not. */
    onSubtaskCheck: (Task, Boolean) -> Unit = { _, _ -> },
    /** A subtask's title: its own card. */
    onOpenSubtask: (Task) -> Unit = {},
    /** Its checklist from the core's task card. */
    checklist: CardChecklist = CardChecklist(),
    /** A tap on the checklist or the band's toggle: the core's `checklist` event. */
    onChecklist: (Task, ChecklistTap) -> Unit = { _, _ -> },
    /** The band's attach button, before ⋯ (CardAttachments.kt). */
    attachButton: (@Composable () -> Unit)? = null,
    /** Its files, under the subtasks (CardAttachments.kt). */
    attachments: (@Composable (Modifier) -> Unit)? = null,
    /** How many files a new task's card holds ([com.ensydo.nativeapp.DraftFiles]). */
    draftFiles: Int = 0,
    /** Its comments, under the subtasks (an existing task's only): [CardCommentsSection], drawn with the modifier given. */
    comments: (@Composable (Modifier) -> Unit)? = null,
    /** A new task's: what's kept of new tasks given up (KeptDraftCard.kt). */
    kept: KeptDraftCard? = null,
) {
    val motion = LocalMotion.current
    val c = LocalColors.current
    val density = LocalDensity.current
    val haptics = rememberHaptics()
    val scope = rememberCoroutineScope()
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val focus = LocalFocusManager.current
    // The place in the list it stands for (+ let go there).
    val place = (req.origin as? CardOrigin.Spot)?.place
    // How much of that the list goes along with, on the ways out that don't ride back.
    val stays = remember { mutableFloatStateOf(1f) }
    val geo = remember {
        CardGeo(scope).also {
            it.spot = place != null
            // (From its first frame: it stands where the one before it did.)
            if (req.still) {
                it.ride = 1f
                it.veil = 1f
                it.restH = req.full
                it.firstH = req.full
                it.m = if (req.full > 0f) 1f else 0f
                it.phase = if (req.full > 0f) CardPhase.Full else CardPhase.Rest
            }
            if (place == null) return@also
            if (!req.still) it.dropped = 0f
            it.onRow = { place.face = true }
            place.raised = { min(it.ride, stays.floatValue) }
        }
    }
    // @feature:tasks.open-details
    val beside = room?.beside == true
    if (geo.beside != beside) {
        geo.stand(beside)
        if (beside && geo.phase != CardPhase.Closing && remember { arrayOf(true) }.let { first -> first[0].also { first[0] = false } } && slides && !req.still && !startFull) geo.slide = 0f
    }
    DisposableEffect(place) { onDispose { place?.gone() } }
    geo.density = density.density
    geo.motion = motion
    // How it goes with the back gesture (a style being tried, ui/BackStyle.kt).
    val backStyle = cardBackStyle()
    val peek = rememberBackPeek(backStyle)
    geo.onTick = { haptics.tick() }
    geo.onDragStart = { focus.clearFocus() }

    // (Beside the list it stays open as it's ticked: it shows what the task is now.)
    var ticked by remember { mutableStateOf<Boolean?>(null) }
    LaunchedEffect(ticked, facts.done) {
        if (ticked == null) return@LaunchedEffect
        // (One that repeats is open again, on its next day.)
        if (ticked != facts.done) delay(TICKED_MS)
        ticked = null
    }
    val task = req.task?.let { t -> if (!beside) t else t.copy(done = ticked ?: facts.done ?: t.done, cancelled = if (facts.done != null) facts.cancelled else t.cancelled) }
    val isNew = task == null
    // Unread comments are marked read once the card opens, so their chip keeps the tint it had
    // then, and takes it from new ones that arrive while it's open (the web's `hadUnread`).
    var hadUnread by remember(task?.id) { mutableStateOf(false) }
    LaunchedEffect(facts.unread) { if (facts.unread) hadUnread = true }
    val titles = remember { TitleDraft(task?.title, req.text) }
    if (!isNew) facts.title?.let(titles::take)
    // Read where it's drawn or used, never in this body: a letter typed would compose the whole card
    // (CardTypingWorkTest counts it).
    var title by titles::text
    val titleNow = remember(titles) { { titles.text } }
    // @feature:onboarding.guide
    if (isNew && !req.note) GuideDrafting(titleNow) { title = it }
    // Add and start another (AddAgain.kt).
    val again = remember { AddAgain() }
    // (Being added, its row keeps the title it was added with.)
    if (place != null) OnTitle(titleNow) { if (!again.fired) place.title = it }
    SideEffect {
        place?.note = req.note
        req.hand.full = { if (geo.phase == CardPhase.Full) geo.firstH else 0f }
    }
    val keep = remember { if (task == null && quickMarks != null) QuickKeep(quickMarks) else null }
    SideEffect { keep?.by = marksBy }
    // A new task's checklist, written on its card before it's added (the web's draft `lines`).
    var draftMode by rememberSaveable { mutableStateOf(false) }
    // Its open lines and its ticked ones: a tick moves a line from one to the other.
    val draftOpen = remember { mutableStateListOf<DraftLine>() }
    val draftDone = remember { mutableStateListOf<DraftLine>() }
    var draftCount by remember { mutableIntStateOf(0) }
    // The notes editor's wait for what's typed in it to reach [NotesDraft.latest] (it answers off the main thread).
    val notesSettled = remember { arrayOfNulls<suspend () -> Unit>(1) }

    val ime = WindowInsets.ime
    val statusInsets = WindowInsets.statusBars
    val navInsets = WindowInsets.navigationBars
    val px = density.density
    // The same card for a new task as for an open one (Xy5okTUc).
    val edge = 6f * px
    val barBottom = Bar.bottom()
    val barShape = LocalBarShape.current
    val barTop = barBottom + Bar.top(barShape)
    // Where rows end in sight: at the +.
    val rowsEnd = barBottom + Bar.plusRise(barShape)
    val plusR = Bar.plus.value / 2f * px

    // The notes as they're written: saved once typing pauses and when the card closes or leaves the
    // screen, and a change from another device waits until they're no longer written in.
    val notes = remember { NotesDraft() }
    if (!isNew && body != null) notes.take(body, checklist.on)
    val saveNotes = { md: String -> if (task != null && !looks) onBody(task, md, notes.from) }
    SaveNotes(notes, saveNotes)
    var bodyBlank by remember { mutableStateOf(true) }
    // @feature:tasks.draft-kept
    val keptFields = remember { KeptFields({ title }, keep?.kept, notes, { draftMode }, draftOpen, draftDone) { t, m -> title = t; draftMode = m; bodyBlank = notes.latest.isNullOrBlank() } }
    KeptDraftEffects(kept, keptFields)

    // An existing task keeps a changed title (an emptied one keeps its old).
    fun commitTitle() {
        val (now, was) = titles.flush() ?: return
        if (task != null) onRename(task.copy(title = was), now)
    }
    fun commit() {
        notes.flush()?.let(saveNotes)
        commitTitle()
    }
    // The app left or the phone turned with the card open: the title is saved, as the notes are.
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { commitTitle() }
    // And after a pause in typing, as on the web: Android may end the app right after it's left.
    if (!isNew) {
        val save by rememberUpdatedState { commitTitle() }
        // Also when the whole app's screen goes under it (the session ended).
        DisposableEffect(Unit) { onDispose { save() } }
        LaunchedEffect(titles) {
            snapshotFlow { titles.text }.collectLatest {
                delay(TITLE_SAVE_MS)
                save()
            }
        }
    }

    val lineTask by rememberUpdatedState(task?.id)
    val cardLines = LocalCardLines.current
    val addLines = remember { AddLines(cardLines) { lineTask } }

    // Another task takes its place beside the list, or its page is left: what's typed is saved first.
    SideEffect {
        req.hand.left = {
            if (geo.beside && geo.phase != CardPhase.Closing) {
                addLines.add()
                commit()
            }
        }
    }

    // Without a title, but with something else on it, it's added as "Unnamed task" (the web's `submit`).
    val unnamed = if (isNew) stringResource(if (req.note) R.string.unnamed_note else R.string.unnamed_task) else ""
    fun draftNow() = NewTaskDraft(notes.latest ?: "", draftMode, draftOpen + draftDone, files = draftFiles, unnamed = unnamed)

    /** Adds a new task, once its notes have caught up with what's typed in them; whether it was sent: not when there's nothing on it, or the app isn't unlocked yet. */
    suspend fun addNew(): Boolean {
        notesSettled[0]?.invoke()
        val t = title.trim()
        // Its notes, checklist and files come along (NewTaskDraft.svelte's `submit`).
        val draft = draftNow()
        if (t.isEmpty() && !draft.filled) return false
        if (onSaveNew != null) return onSaveNew(t, keep?.kept?.toList().orEmpty(), draft)
        onSave(t)
        return true
    }

    // A done task's row doesn't light up (the web's `lit`).
    val lit = task?.done != true

    /** Plays what the back gesture left of the card's ride home; its row ([home]) is followed, as on a tap. */
    suspend fun playOut(rest: LetGo, home: () -> Rect?) {
        if (rest.ms == 0) return
        // Its first frame is one on already: the finger's last place was drawn before it.
        val first = (FRAME_MS / rest.ms).coerceAtMost(1f)
        animate(first, 1f, animationSpec = motion.tween((rest.ms * (1f - first)).roundToInt(), easing = LinearEasing)) { t, _ ->
            geo.pose = rest.at(t)
            if (rest.way == CardWay.Row) {
                home()?.let { geo.back = it }
                if (lit) {
                    geo.landsOn = task?.let { rowGround(it.id) }
                    geo.glow = rowGlow(t)
                }
            }
        }
    }

    /** [leaving]: the task goes (Delete; a new one: Esc, nothing added), so the card fades rather than riding back into its row. [add]: a new one's ✓ (else it's kept). [byBack]: from where the back gesture has it. */
    fun close(leaving: Boolean = false, add: Boolean = false, byBack: Boolean = false, then: (() -> Unit)? = null) {
        if (geo.phase == CardPhase.Closing) return
        addLines.add()
        if (geo.beside) {
            // Its place is the list's again at once.
            geo.stop()
            req.hand.leaving = true
            focus.clearFocus()
            commit()
            geo.phase = CardPhase.Closing
            onDone(null)
            then?.invoke()
            return
        }
        // Being added already (Add and start another): it only closes, onto that task's place.
        val sent = again.fired
        val late = req.hand.late()
        val adds = task == null && add && !sent
        if (adds && (title.isNotBlank() || draftNow().filled) && !mayAdd()) {
            // (The keyboard goes, it would cover why.)
            focus.clearFocus()
            return
        }
        geo.stop()
        req.hand.leaving = true
        // A new task confirmed from the +: its id is listened for before it's added, so the card
        // can close into its row once that's on screen.
        val filled = adds && (title.isNotBlank() || draftNow().filled)
        val adding = if (place == null && adds && awaitAdded != null && (title.isNotBlank() || draftNow().filled) && geo.m < 0.5f && geo.ty < 1f) {
            scope.async(start = CoroutineStart.UNDISPATCHED) { awaitAdded() }
        } else {
            null
        }
        val home = byBack && backStyle?.pick == BackLayers.RIDE
        // A style that takes the card away: it goes on the way the finger had it going, and the veil with it.
        val away = byBack && backStyle != null && peek.value > 0f && !BackLayers.ridesHome(backStyle.pick)
        if (!away) geo.veil *= peek.takeVeil()
        focus.clearFocus()
        // A new task is added once its notes have caught up with the last keystroke ([addNew]).
        if (task != null) commit()
        geo.phase = CardPhase.Closing
        val row = if (leaving) null else task?.let { rowRect(it.id) }
        // The gesture had the card on its ride home: that goes on, at the finger's speed.
        val way = if (row != null) CardWay.Row else if (req.origin is CardOrigin.Plus || place != null) CardWay.Plus else CardWay.Fade
        val rest = if (home) geo.letGo(way, SystemClock.uptimeMillis()) else null
        geo.drop()
        // Its place gets a row.
        val lands = filled || sent
        if (place != null) {
            if (lands) {
                place.add()
            } else {
                place.cancel()
            }
        }
        scope.launch {
            if (place != null && !away && (geo.m < 0.5f || home)) {
                val sending = launch {
                    val goes = filled && addNew()
                    kept?.closed(notesSettled[0], added = goes || sent, next = late)
                    if (filled && !goes) place.cancel()
                }
                if (rest != null) {
                    playOut(rest) { null }
                } else {
                    val from = geo.pose
                    // (Open, it's nowhere near either: straight there.)
                    val turned = if (from.ride < 1f) from.turned else if (lands) 0f else 1f
                    peek.settle(EnsydoTokens.duration.cardPlus)
                    launch { animate(from.veil, 0f, animationSpec = motion.tween(EnsydoTokens.duration.cardPlus, easing = Ease.InOut)) { v, _ -> geo.veil = v } }
                    animate(0f, 1f, animationSpec = motion.tween(EnsydoTokens.duration.cardPlus, easing = LinearEasing)) { k, _ ->
                        val left = 1f - Ease.InOut.transform(k)
                        geo.ride = from.ride * left
                        geo.m = from.m * left
                        geo.ty = from.ty * left
                        geo.turned = lerpF(if (lands) 0f else 1f, turned, left)
                        if (lands) geo.body = from.body * (1f - ((k - 0.15f) / 0.4f).coerceIn(0f, 1f))
                    }
                }
                sending.join()
                // (Into its row: the + is still to come back. Else the card is the + again.)
                place.back(grows = lands)
                onDone(null)
                then?.invoke()
                return@launch
            }
            if (place != null) {
                place.back(grows = true)
                launch { animate(1f, 0f, animationSpec = motion.tween(EnsydoTokens.duration.cardExit, easing = Ease.InOut)) { v, _ -> stays.floatValue = v } }
            }
            if (rest != null) {
                // (A new task's notes catch up meanwhile: the card doesn't wait for them.)
                val keeping = if (task == null) launch { kept?.closed(notesSettled[0], added = sent, next = late) } else null
                playOut(rest) { task?.let { rowRect(it.id) } }
                keeping?.join()
                onDone(task?.id?.takeIf { lit && rest.way == CardWay.Row })
                then?.invoke()
                return@launch
            }
            if (!away) launch { animate(geo.veil, 0f, animationSpec = motion.tween(EnsydoTokens.duration.ride, easing = Ease.InOut)) { v, _ -> geo.veil = v } }
            val goes = adds && addNew()
            if (task == null) kept?.closed(notesSettled[0], added = goes || sent, next = late)
            if (filled && !goes) place?.cancel()
            // Its row: there once the list has the task (a frame or two after the add) and between
            // the app bar and the + or the bar (not under one), else the card goes back into the +.
            val top = statusInsets.getTop(density) + 56f * px
            val bottom = geo.screenH - rowsEnd.value * px
            // (Its time runs from the add, not from the tap: the notes may take a moment before it.)
            val beside = req.origin is CardOrigin.None && req.at == null && !req.inbox
            val wait = if (beside) DROPPED_WAIT_MS else ADDED_WAIT_MS
            val added = adding?.let { withTimeoutOrNull(wait) { it.await() } }
            adding?.cancel()
            val addedRow = added?.let { id ->
                withTimeoutOrNull(wait) {
                    var r = rowRect(id)
                    while (r == null || r.top < top || r.bottom > bottom) {
                        delay(16)
                        r = rowRect(id)
                    }
                    r
                }
            }
            val rideTo = if (row != null && task != null) task.id else if (addedRow != null) added else null
            when {
                away -> peek.leave(EnsydoTokens.duration.cardFade) { onDone(null) }
                geo.m >= 0.5f && !home -> {
                    // From full screen: slides down by its height + 40 on the `in` curve.
                    peek.settle(EnsydoTokens.duration.cardExit)
                    animate(geo.ty, geo.screenH + 40f * px, animationSpec = motion.tween(EnsydoTokens.duration.cardExit, easing = Ease.In)) { v, _ -> geo.ty = v }
                    onDone(null)
                }
                // Pulled down (a swipe-down close) a card from a row rides back into it too, from
                // where it was let go, so it doesn't close onto an empty spot (dZMelzwY).
                rideTo != null && (addedRow != null || geo.ty < 1f || req.origin is CardOrigin.Row) -> {
                    // The ride back into the row (where it is now): inOut for every track; the body fades 15 % → 55 %.
                    geo.back = row ?: addedRow!!
                    // From where it's drawn: Back may come while it still opens, or settles from an enlarge.
                    val ride0 = geo.ride
                    val m0 = geo.m
                    val body0 = geo.body
                    peek.settle(EnsydoTokens.duration.ride)
                    if (geo.ty != 0f) {
                        launch { animate(geo.ty, 0f, animationSpec = motion.tween(EnsydoTokens.duration.ride, easing = Ease.InOut)) { v, _ -> geo.ty = v } }
                    }
                    animate(1f, 0f, animationSpec = motion.tween(EnsydoTokens.duration.ride, easing = LinearEasing)) { t, _ ->
                        val k = 1f - t
                        val left = 1f - Ease.InOut.transform(k)
                        geo.ride = ride0 * left
                        geo.m = m0 * left
                        // A row that moves on (the list sorted again after the edit) is followed.
                        rowRect(rideTo)?.let { geo.back = it }
                        geo.body = body0 * (1f - ((k - 0.15f) / 0.4f).coerceIn(0f, 1f))
                        if (lit) {
                            geo.landsOn = rowGround(rideTo)
                            geo.glow = rowGlow(k)
                        }
                    }
                    onDone(rideTo.takeIf { lit })
                }
                req.origin is CardOrigin.Plus && geo.ty < 1f && !leaving -> {
                    val ride0 = geo.ride
                    val m0 = geo.m
                    peek.settle(EnsydoTokens.duration.cardPlus)
                    animate(1f, 0f, animationSpec = motion.tween(EnsydoTokens.duration.cardPlus, easing = Ease.InOut)) { v, _ ->
                        geo.ride = ride0 * v
                        geo.m = m0 * v
                    }
                    onDone(null)
                }
                else -> {
                    animate(geo.alpha, 0f, animationSpec = motion.tween(EnsydoTokens.duration.cardFade, easing = peek.closing)) { v, _ -> geo.alpha = v }
                    onDone(null)
                }
            }
            then?.invoke()
        }
    }

    /** Closes, then makes a [change] to the task: at once when the app is left meanwhile (8nq2R9Xq). */
    fun closeWith(leaving: Boolean = false, change: () -> Unit) {
        if (geo.phase == CardPhase.Closing) return
        val once = OnceOrLeft(lifecycle, change)
        close(leaving) { once.now() }
    }

    // @feature:tasks.voice-add
    // A new task's mic, in place of ✓ while nothing's written (the device has a recognizer).
    val voice = if (task == null) rememberVoiceInput() else null
    LaunchedEffect(shut) { if (shut) close() }
    LaunchedEffect(voice) { if (req.listen) voice?.asked = true }

    // @feature:tasks.add-again
    // Shift+Enter (AddAgain.kt): added, and the next card follows; nothing typed: it closes.
    fun addAgain() {
        if (geo.phase == CardPhase.Closing) return
        addLines.add()
        again.fire(scope, onAddAgain.takeIf { task == null && title.isNotBlank() && mayAdd() }, { close(add = true) }, { kept?.added(); place?.addNext() }) {
            notesSettled[0]?.invoke()
            notes.flush()?.let(saveNotes)
            val now = title
            place?.title = now
            req.hand.late = { typedSince(now, title) }
            Triple(now.trim(), keep?.kept?.toList().orEmpty(), draftNow()).takeIf { it.first.isNotEmpty() }
        }
    }

    var moreOpen by remember { mutableStateOf(startMore) }
    // @feature:keys.task-menu-keys
    // A menu key on the open task (CardKeys.kt): its entry, as if picked in the ⋯ menu.
    val keyed = rememberCardKey(true)
    var wontDoAsking by remember { mutableStateOf(false) }
    var moveOpen by remember { mutableStateOf(false) }
    var priorityOpen by remember { mutableStateOf(false) }
    // @feature:tasks.subtasks
    val subtaskAdd = rememberSubtaskAdd(task.takeUnless { looks }, LocalAddSubtask.current)
    val stepsOn = devOn(DevSwitches.Ask)
    val asked = remember(subtaskAdd, task?.id) { CardAsked(subtaskAdd, task?.id.orEmpty()) }
    val canPriority = if (task == null) onDraftPriority != null else onPriority != null
    // @feature:tasks.priority
    val priorities = if (!canPriority || !(priorityOpen || moreOpen)) emptyList() else priorityEntries(facts.priority) { p ->
        if (task != null) onPriority?.invoke(task, p) else onDraftPriority?.invoke(p)
    }
    // Its sub-menus (CardPages.kt): the same page in ⋯'s sheet or, from a chip or a key, in one of its own.
    val pageOfPriority = priorityPage(priorities)
    // @feature:tasks.move
    // (What's typed is saved first: in another list it goes on as another task.)
    val pageOfMove = pages.move?.invoke { commit() }
    val tagCount = facts.tags.size
    val tagNote = if (tagCount > 0) pluralStringResource(R.plurals.page_tags, tagCount, tagCount) else null
    // A new task's ⋯ offers what can be picked by hand before it's added: who, tags, priority
    // (always, so ⋯ doesn't come and go under the thumb as chips appear; the chips open them too).
    val shown = bandActions(chains = onAddAgain != null)
    val draftMenu = if (task != null) emptyList() else buildList {
        if (onAssignee != null) add(CardMenuEntry("assign", stringResource(R.string.assign), LucidePaths.User, page = pages.assignee) { onAssignee() })
        if (onTags != null) add(CardMenuEntry("tags", stringResource(R.string.add_tag), LucidePaths.Tag, note = tagNote, page = pages.tags) { onTags() })
        if (canPriority) add(CardMenuEntry("priority", stringResource(R.string.batch_priority), LucidePaths.Flag, sub = priorities, page = pageOfPriority) { priorityOpen = true })
        // And the band's own that weren't chosen for it, as an open task's (a file can't be attached otherwise).
        if (keyed.value == null) addAll(draftMenuAdd(checklist = !req.note, { asked.checklist++ }, attachFrom, onDraw))
    }
    // @feature:tasks.repeat-wont-do
    // One that repeats asks which: this one (the next still comes) or the whole series.
    val wontDoPage = if (task == null || !facts.wontDoAsks) null else choicesPage(
        stringResource(R.string.wontdo_action),
        "wontdo-page",
        listOf(
            CardMenuEntry("wontdo-once", stringResource(R.string.wontdo_repeat_once), LucidePaths.CircleSlash, note = stringResource(R.string.page_once_note)) { onWontDo(task, false) },
            CardMenuEntry("wontdo-series", stringResource(R.string.wontdo_repeat_series), LucidePaths.CircleSlash) { onWontDo(task, true) },
        ),
    ) { e ->
        moreOpen = false
        wontDoAsking = false
        closeWith { e.onClick() }
    }
    // (Only looked at: what others add that changes nothing, as the link to it.)
    val fullMenu = if (task == null) draftMenu else if (looks) moreEntries else buildList {
        // (A note has no Done, as on the web.)
        if (task.kind != "note" || task.done) add(
            CardMenuEntry("done", stringResource(if (!task.done) R.string.tile_done else if (task.cancelled) R.string.wontdo_reopen else R.string.tile_undone), if (task.done) LucidePaths.Undo2 else LucidePaths.Check, closesCard = !beside) {
                if (beside) ticked = !task.done
                if (!task.done) onCheckOff(task.id) else onUncheck(task.id)
            },
        )
        val pinned = facts.pinned
        add(CardMenuEntry("pin", stringResource(if (pinned) R.string.unpin_task else R.string.pin_task), if (pinned) LucidePaths.PinOff else LucidePaths.Pin, note = if (pinned) stringResource(R.string.page_pinned) else null, stays = true) { onPin(task, !pinned) })
        // @feature:tasks.move
        // Move, after Pin as in the web's Task group.
        if (pageOfMove != null) add(CardMenuEntry("move", stringResource(R.string.tile_move), LucidePaths.FolderInput, page = pageOfMove) { moveOpen = true })
        if (onAssignee != null) add(CardMenuEntry("assign", stringResource(R.string.assign), LucidePaths.User, page = pages.assignee) { onAssignee() })
        if (onTags != null) add(CardMenuEntry("tags", stringResource(R.string.add_tag), LucidePaths.Tag, note = tagNote, page = pages.tags) { onTags() })
        // (A note's subtask is in its place, greyed out.)
        add(subtaskAdd?.let { subtaskMenuEntry(it) } ?: CardMenuEntry("subtask", stringResource(R.string.tile_subtask), LucidePaths.ListTree, enabled = false) {})
        add(CardMenuEntry("checklist", stringResource(R.string.tile_checklist), LucidePaths.ListChecks, enabled = checklist.allowed) { asked.checklist++ })
        add(CardMenuEntry("comment", stringResource(R.string.tile_comment), LucidePaths.MessageSquarePlus, enabled = comments != null) { asked.comment++ })
        add(CardMenuEntry("attach", stringResource(R.string.tile_attach), LucidePaths.Paperclip, sub = attachFrom, enabled = attachFrom.isNotEmpty()) {})
        // @feature:attachments.drawing
        add(CardMenuEntry("drawing", stringResource(R.string.tile_drawing), LucidePaths.Signature, enabled = onDraw != null) { onDraw?.invoke() })
        if (onPriority != null) add(CardMenuEntry("priority", stringResource(R.string.batch_priority), LucidePaths.Flag, sub = priorities, page = pageOfPriority) { priorityOpen = true })
        if (onConvert != null && !task.done) {
            val note = task.kind == "note"
            add(
                CardMenuEntry(if (note) "to-task" else "to-note", stringResource(if (note) R.string.batch_to_task else R.string.batch_to_note), if (note) LucidePaths.SquareCheck else LucidePaths.StickyNote) {
                    onConvert(task, !note)
                },
            )
        }
        if (onDuplicate != null) add(CardMenuEntry("duplicate", stringResource(R.string.duplicate), LucidePaths.Copy, closesCard = !beside) { onDuplicate(task) })
        if (onUnnest != null && task.parent != null) {
            add(CardMenuEntry("unnest", stringResource(R.string.unnest_task), LucidePaths.ListIndentDecrease) { onUnnest(task) })
        }
        // @feature:tasks.suggest-steps
        if (stepsOn && offersSteps(subtaskAdd != null, task.done)) add(stepsMenuEntry(task.id))
        addAll(moreEntries)
        if (facts.wontDo) {
            val asks = facts.wontDoAsks
            add(CardMenuEntry("wontdo", stringResource(R.string.wontdo_action), LucidePaths.CircleSlash, closesCard = !asks, page = wontDoPage.takeIf { asks }) {
                if (asks) wontDoAsking = true else onWontDo(task, false)
            })
        }
        // @feature:tasks.open-details
        if (facts.skip && onSkip != null) add(CardMenuEntry("skip", stringResource(R.string.skip_this_one), LucidePaths.SkipForward) { onSkip(task) })
        add(CardMenuEntry("delete", stringResource(if (task.kind == "note") R.string.delete_note else R.string.delete_task), LucidePaths.Trash2, destructive = true, closesCard = true) { onDelete(task) })
    }
    val menu = if (moreOpen || keyed.value != null) fullMenu else emptyList()
    LaunchedEffect(moreOpen) { onMenuShown(moreOpen) }
    // @feature:tasks.detail-actions
    val quick = cardQuick(shown, fullMenu, task?.done == true, facts.priority.takeIf { canPriority }, { priorityOpen = true }, onAssignee, onTags, { asked.comment += 1 }.takeIf { task != null && comments != null && !looks })

    CardKeyPick(keyed, menu, dates?.let { { p: WhenPage -> onWhen(p) } }, dates?.quick.orEmpty(), onQuickDay, onDrop = if (task == null) ({ close(leaving = true) }) else null) { e -> if (e.closesCard) closeWith(leaving = e.destructive) { e.onClick() } else e.onClick() }

    val openThroughClose = rememberUpdatedState { id: String -> close { onOpenTask(id) } }
    val appThroughClose = rememberUpdatedState { url: String -> close { links.openApp(url) } }
    val cardLinks = remember(links) { links.withOpen({ openThroughClose.value(it) }, { appThroughClose.value(it) }) }

    fun flingOff(v: Float) {
        if (geo.phase == CardPhase.Closing) return
        // From its place in the list: back into the + with the gap closing, however it closes.
        if (place != null) {
            close()
            return
        }
        // Opened from a row that's still on screen: back into it, as a tap outside closes.
        if (req.origin is CardOrigin.Row && task?.let { rowRect(it.id) }?.let { it.top > 0f && it.bottom < geo.screenH } == true) {
            close()
            return
        }
        geo.stop()
        addLines.add()
        focus.clearFocus()
        // A new task is kept for the next one, once its notes have caught up with the last keystroke.
        if (task != null) commit()
        geo.phase = CardPhase.Closing
        req.hand.leaving = true
        scope.launch {
            if (task == null) kept?.closed(notesSettled[0], added = again.fired, next = req.hand.late())
            launch { animate(geo.veil, 0f, animationSpec = motion.tween(EnsydoTokens.duration.enter, easing = Ease.Out)) { x, _ -> geo.veil = x } }
            val target = geo.screenH - geo.cardTop + 24f * px
            val ms = if (v > 0.01f) ((target - geo.ty) / v).toInt().coerceIn(100, 400) else 300
            animate(geo.ty, target, animationSpec = motion.tween(ms, easing = LinearEasing)) { x, _ -> geo.ty = x }
            onDone(null)
        }
    }

    LaunchedEffect(Unit) {
        if (geo.beside) {
            if (geo.slide < 1f) animate(geo.slide, 1f, animationSpec = motion.tween(PANEL_MS, easing = Ease.Menu)) { v, _ -> geo.slide = v }
            return@LaunchedEffect
        }
        if (startFull) {
            geo.ride = 1f
            geo.veil = 1f
            geo.m = 1f
            geo.phase = CardPhase.Full
            return@LaunchedEffect
        }
        if (req.still) {
            if (place != null) animate(place.step, 1f, animationSpec = motion.tween(EnsydoTokens.duration.open, easing = Ease.Menu)) { v, _ -> place.step = v }
            place?.after?.flying = false
            return@LaunchedEffect
        }
        // The ride starts the frame after the tap; the veil fades in over 380 ms.
        val (ms, easing) = when (req.origin) {
            is CardOrigin.Row -> 510 to Ease.Sheet
            is CardOrigin.Plus, is CardOrigin.Spot -> 340 to Ease.Sheet
            CardOrigin.None -> 450 to Ease.Out
        }
        geo.open(ms, easing)
    }

    // @feature:tasks.open-details
    // Under the back gesture the card shrinks with the finger; let go, it closes from there.
    if (beside) {
        BackHandler(enabled = !backOff && geo.phase != CardPhase.Closing) { close() }
    } else if (backStyle?.pick == BackLayers.RIDE) {
        FollowBack(
            enabled = geo.phase != CardPhase.Closing,
            follow = { e ->
                val v = backStyle.held(e.progress)
                geo.pull(backStyle.far * v, backStyle.fade * v, task?.let { rowRect(it.id) }, SystemClock.uptimeMillis(), finger = backStyle.far * backStyle.finger(e.progress))
            },
            cancel = { geo.takeBack(SystemClock.uptimeMillis()) },
            follows = true,
        ) { close(byBack = true) }
    } else {
        PeekBack(peek, enabled = geo.phase != CardPhase.Closing) { close(byBack = true) }
    }

    CardMoreSheet(
        visible = moreOpen && geo.phase != CardPhase.Closing,
        entries = menu,
        title = titles.stored ?: remember(moreOpen) { Snapshot.withoutReadObservation { title.trim() } },
        set = MenuSet(
            dated = dates != null,
            whenPage = if (dates != null) pages.dates?.invoke(WhenPage.Main) else null,
            onWhen = { onWhen(WhenPage.Main) },
            whenChip = facts.whenChip,
            tone = facts.tone,
            days = if (onQuickDay != null) dates?.quickDays.orEmpty() else emptyList(),
            onDay = { onQuickDay?.invoke(it) },
            priorities = priorities,
            assignee = facts.assignee,
            assigns = onAssignee != null,
            onAssign = { onAssignee?.invoke() },
        ),
        onPick = { e ->
            if (!e.stays) moreOpen = false
            if (e.closesCard) closeWith(leaving = e.destructive) { e.onClick() } else e.onClick()
        },
        onDismiss = { moreOpen = false },
    )
    // The same pages as sheets of their own: from a chip, the band or a key.
    val up = geo.phase != CardPhase.Closing
    PageSheet(priorityOpen && up, { priorityOpen = false }, body = rememberHeld(priorityOpen, pageOfPriority))
    rememberHeld(wontDoAsking, wontDoPage)?.let { PageSheet(wontDoAsking && up, { wontDoAsking = false }, body = it) }
    rememberHeld(moveOpen, pageOfMove)?.let { PageSheet(moveOpen && up, { moveOpen = false }, body = it) }
    if (pageOfMove != null) {
        val moveKey = LocalMoveKey.current
        LaunchedEffect(moveKey) { moveKey.collect { moveOpen = true } }
    }

    val connection = remember(geo) {
        object : NestedScrollConnection {
            // Only a finger moves the card: the cursor or a comment brought into view, and TalkBack,
            // scroll as "user input" too, and would leave it half grown.
            private fun moves(source: NestedScrollSource) = source == NestedScrollSource.UserInput && (geo.finger || geo.active)

            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset =
                if (moves(source)) Offset(0f, geo.preScroll(available.y)) else Offset.Zero

            override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset =
                if (moves(source)) Offset(0f, geo.postScroll(available.y)) else Offset.Zero

            override suspend fun onPreFling(available: Velocity): Velocity =
                if (geo.release(available.y / 1000f, { close() }, { flingOff(it) })) available else Velocity.Zero
        }
    }
    val dragState = rememberDraggableState { d -> geo.drag(d) }

    // Title and box start on the row's: x offsets and scales the ride takes back to 1.
    // A new task's card closes into its row once added ([geo.back]): from then on it rides as one opened from it.
    val rowOrigin = (req.origin as? CardOrigin.Row) ?: geo.back?.takeIf { isNew }?.let { CardOrigin.Row(it) }
        // (As wide as the list's plain rows; where it is moves it as it's laid out.)
        ?: place?.let { CardOrigin.Row(Rect(it.rowsFrom + SPOT_X * px, 0f, max(it.rowsTo, it.rowsFrom + 100f * px) - SPOT_X * px, 44f * px)) }
    // (Where its place starts, in a wide window.)
    val areaLeft = if (beside) 0f else room?.left ?: 0f
    val titleDx = rowOrigin?.let { (it.rect.left + 38f * px) - (areaLeft + edge + TITLE_X * px) } ?: 0f
    val boxDx = rowOrigin?.let { (it.rect.left + 8f * px) - (areaLeft + edge + BOX_X * px) } ?: 0f
    val intoRow = rowOrigin != null
    // The title line's middle from the card's top: lower under a parent's line, so it still rides from and to its row's.
    val titleMid = TITLE_MID * px + if (facts.parent != null) with(density) { parentHeight().toPx() } else 0f

    val closeLabel = stringResource(R.string.close_card)
    // What TalkBack says as the card opens: without it, the card comes in silence and the focus lands
    // on any of its buttons. As opened: a pane whose name changes is said again, at every letter typed.
    val untitled = stringResource(R.string.untitled)
    val newName = stringResource(if (req.note) R.string.new_note else R.string.new_task)
    val paneName = remember(req) { if (task == null) newName else task.title.ifBlank { untitled } }
    // (Beside the list it's the panel's alone: over the whole window it'd hide the list from TalkBack.)
    val pane = Modifier.semantics { paneTitle = paneName }
    Box(Modifier.fillMaxSize()) {
        // The veil; a tap on it closes the card.
        if (!beside) Box(
            Modifier
                .fillMaxSize()
                .graphicsLayer { alpha = geo.veil * peek.veil }
                .background(c.veil)
                .tap(role = null) { close() }
                .testTag("card-veil")
                .semantics { contentDescription = closeLabel },
        )

        Layout(
            modifier = Modifier.fillMaxSize().peekBack(peek) { geo.middle }.keyFocus(take = !isNew && !req.selectTitle).then(if (beside) Modifier else pane),
            content = {
                // 0: the surface (fill and shadow), sized to the moving box.
                Box(
                    Modifier.then(if (beside) pane else Modifier).testTag("card-surface").drawBehind {
                        val r = geo.radius
                        val shadow = when (req.origin) {
                            CardOrigin.None -> 1f - geo.m
                            else -> geo.ride * (1f - geo.m)
                        } * geo.alpha
                        drawShadowLayers(c.shadowFloat, Offset.Zero, size, r, alpha = shadow)
                        if (!c.dark) {
                            drawRoundRect(
                                Color.Black.copy(alpha = 0.07f * shadow),
                                topLeft = Offset(-0.5f, -0.5f),
                                size = androidx.compose.ui.geometry.Size(size.width + 1f, size.height + 1f),
                                cornerRadius = CornerRadius(r + 0.5f),
                            )
                        }
                        val own = if (place == null || place.lit.isUnspecified) c.taskCard else lerp(c.taskCard, place.lit, plusFace(geo.ride) * (1f - geo.turned))
                        val ground = geo.landsOn?.let { lerp(own, it, geo.glow) } ?: own
                        val plus = if (place == null) 0f else spotPlus(geo)
                        if (plus > 0f) drawShadowLayers(c.shadowPlus, Offset.Zero, size, r, alpha = plus)
                        drawRoundRect(ground.copy(alpha = geo.alpha), cornerRadius = CornerRadius(r))
                        if (plus > 0f) drawRoundRect(c.primary.copy(alpha = plus), cornerRadius = CornerRadius(r))
                        if (geo.glow > 0f) drawRoundRect(c.rowLight(geo.glow * geo.alpha), cornerRadius = CornerRadius(r))
                        if (req.origin is CardOrigin.Plus && !intoRow) {
                            // A copy of the +'s face fades as the window grows out of it.
                            val face = plusFace(geo.ride)
                            if (face > 0f) drawRoundRect(c.primary.copy(alpha = face), cornerRadius = CornerRadius(r))
                        }
                    },
                    contentAlignment = Alignment.Center,
                ) {
                    if (place != null) Ico(
                        LucidePaths.Plus, c.onPrimary, Bar.plus / 2, stroke = 2.5f,
                        modifier = Modifier.graphicsLayer {
                            val p = spotPlus(geo)
                            alpha = p
                            scaleX = lerpF(0.5f, 1f, p)
                            scaleY = scaleX
                            rotationZ = 90f * (1f - p)
                        },
                    )
                }
                // 1: the content.
                CompositionLocalProvider(LocalAddLines provides addLines) {
                    CardContent(
                        geo = geo,
                        isNew = isNew,
                        looks = looks,
                        selectTitle = req.selectTitle && !looks,
                        listName = listName,
                        sectionName = sectionName,
                        inInbox = inInbox,
                        listGlyph = listGlyph,
                        listColor = listColor,
                        title = titleNow,
                        onTitle = { title = it },
                        // A new task's notes start empty, as the web's draft's.
                        body = if (isNew) notes.shown ?: "" else notes.shown,
                        bodyComing = bodyComing,
                        onBody = {
                            notes.typed(it)
                            bodyBlank = it.isBlank()
                        },
                        onWriting = { notes.writing = it },
                        notesRevision = notes.revision,
                        // (A description written: ✓ adds it as an unnamed task, the mic gives way.)
                        voice = if (bodyBlank && !draftNow().filled) voice else voice?.takeIf { it.listening },
                        isNote = task?.kind == "note" || (isNew && req.note),
                        notesCore = notesCore,
                        onNotesSettle = { notesSettled[0] = it },
                        links = cardLinks,
                        facts = if (isNew) facts else facts.copy(unread = facts.unread || hadUnread),
                        onRestore = onRestore?.let { r -> task?.let { { r(it) } } },
                        done = task?.done == true,
                        rowRide = rowOrigin != null,
                        row = geo.back ?: rowOrigin?.rect,
                        rowLines = task?.let { rowLines(it.id) } ?: if (place != null) 1 else 2,
                        titleDx = titleDx,
                        boxDx = boxDx,
                        connection = connection,
                        dragState = dragState,
                        onDragStopped = { v -> geo.release(v / 1000f, { close() }, { flingOff(it) }) },
                        onCheck = {
                            // The caller waits 420 ms after the close, then checks the row off.
                            if (task != null && geo.beside) {
                                haptics.tick()
                                ticked = !task.done
                                if (!task.done) onCheckOff(task.id) else onUncheck(task.id)
                            } else if (task != null) closeWith { if (!task.done) onCheckOff(task.id) else onUncheck(task.id) }
                        },
                        onSave = { close(add = true) },
                        onSaveAgain = { addAgain() },
                        chains = isNew && onAddAgain != null,
                        dates = dates,
                        onWhen = onWhen,
                        onTags = onTags,
                        onAssignee = onAssignee,
                        onPriorityChip = if (!canPriority) null else ({ priorityOpen = true }),
                        keep = keep,
                        onPlace = if (pageOfMove == null) null else ({ moveOpen = true }),
                        onMore = if (task == null && draftMenu.isEmpty()) null else ({ moreOpen = true }),
                        subtasks = if (isNew) emptyList() else subtasks,
                        subtaskProgress = subtaskProgress,
                        onSubtaskCheck = onSubtaskCheck,
                        // Through the close, so its title and notes are saved first (the web's edit.flush()).
                        onOpenSubtask = { sub -> close { onOpenSubtask(sub) } },
                        onOpenParent = { openThroughClose.value(it) },
                        checklist = if (isNew) draftChecklist(draftMode, draftOpen, draftDone) else checklist,
                        attachButton = attachButton,
                        quick = quick,
                        onQuick = { e -> if (e.closesCard) closeWith(leaving = e.destructive) { e.onClick() } else e.onClick() },
                        attachments = attachments,
                        onChecklist = { tap ->
                            if (task == null) {
                                // A new task's: kept on the card until it's added (the web's draft).
                                when (tap) {
                                    is ChecklistTap.Mode -> scope.launch {
                                        keptFields.switchChecklist(tap.on, { notesSettled[0]?.invoke() }, onDraftChecklist)
                                    }
                                    is ChecklistTap.Add -> draftOpen += DraftLine("d${draftCount++}", tap.text.trim())
                                    is ChecklistTap.Tick -> {
                                        val (from, to) = if (tap.done) draftOpen to draftDone else draftDone to draftOpen
                                        val i = from.indexOfFirst { it.id == tap.line }
                                        if (i >= 0) to += from.removeAt(i).copy(done = tap.done)
                                    }
                                    is ChecklistTap.Edit -> for (lines in listOf(draftOpen, draftDone)) {
                                        val i = lines.indexOfFirst { it.id == tap.line }
                                        if (i >= 0) lines[i] = lines[i].copy(text = tap.text.replace('\n', ' '))
                                    }
                                    is ChecklistTap.Move -> {
                                        val i = draftOpen.indexOfFirst { it.id == tap.line }
                                        if (i >= 0) draftOpen.add(tap.to.coerceIn(0, draftOpen.size - 1), draftOpen.removeAt(i))
                                    }
                                    // A draft's line goes without a toast: nothing was saved yet.
                                    is ChecklistTap.Delete -> {
                                        draftOpen.removeAll { it.id == tap.line }
                                        draftDone.removeAll { it.id == tap.line }
                                    }
                                }
                            } else {
                                if (tap is ChecklistTap.Mode) {
                                    // The notes as typed travel with the toggle, so the split or the join starts
                                    // from them (the web's edit.flush()), and the core's answer is shown, even
                                    // when it's a text this card wrote before (the web's edit.wrote()).
                                    // Not before the editor has answered what was just typed: later, that
                                    // would be saved over the core's answer.
                                    scope.launch {
                                        notesSettled[0]?.invoke()
                                        val md = notes.handOver()
                                        onChecklist(task, tap.copy(body = md, was = notes.from))
                                    }
                                } else {
                                    onChecklist(task, tap)
                                }
                            }
                        },
                        comments = if (isNew) null else comments,
                        asked = asked,
                        onRestart = kept?.takeIf { it.restoredAs != null }?.let { k ->
                            {
                                // (What's typed in a line and not added goes too: the line would add it as it leaves.)
                                addLines.add()
                                k.startEmpty()
                            }
                        },
                    )
                }
                // 2: beside the list, its ×.
                if (beside) Box(Modifier.size(PANEL_CLOSE).tap(label = closeLabel, onClick = { close() }).testTag("card-close"), Alignment.Center) {
                    Ico(LucidePaths.X, c.mutedForeground, 20.dp)
                }
            },
        ) { ms, cons ->
            val w = cons.maxWidth.toFloat()
            val h = cons.maxHeight.toFloat()
            geo.screenH = h
            val imeB = ime.getBottom(this).toFloat()
            val st = statusInsets.getTop(this).toFloat()
            geo.ime = imeB
            if (beside && room != null) {
                val left = room.left.roundToInt()
                val at = (st + PANEL_TOP.toPx()).roundToInt()
                val foot = max(max(PANEL_BOTTOM.toPx(), navInsets.getBottom(this).toFloat()), if (imeB > 0f) imeB + PANEL_TOP.toPx() else 0f)
                val size = Constraints.fixed((room.right.roundToInt() - left).coerceAtLeast(1), (h - foot).roundToInt().minus(at).coerceAtLeast(1))
                geo.innerW = size.maxWidth
                geo.cardTop = at.toFloat()
                geo.radius = PANEL_RADIUS.toPx()
                geo.middle = TransformOrigin((left + size.maxWidth / 2f) / w, (at + size.maxHeight / 2f) / h)
                val island = ms[0].measure(size)
                val inside = ms[1].measure(size)
                val x = ms[2].measure(Constraints())
                val round = RoundedCornerShape(PANEL_RADIUS)
                return@Layout layout(cons.maxWidth, cons.maxHeight) {
                    val comes: androidx.compose.ui.graphics.GraphicsLayerScope.() -> Unit = {
                        translationX = PANEL_SLIDE.toPx() * (1f - geo.slide)
                        alpha = geo.slide
                    }
                    island.placeWithLayer(left, at, layerBlock = comes)
                    inside.placeWithLayer(left, at) {
                        comes()
                        clip = true
                        shape = round
                    }
                    val inset = PANEL_CLOSE_EDGE.roundToPx()
                    x.placeWithLayer(left + size.maxWidth - x.width - inset, at + inset, layerBlock = comes)
                }
            }
            val areaW = if (room != null) room.right - room.left else w
            val colW = room?.column ?: w
            val bottomLimit = cardBottomLimit(h, max(imeB, geo.heldIme), px)
            val minTop = st + 6f * px
            val cw = (areaW - 2 * edge).roundToInt()
            geo.innerW = cw
            val maxCard = max(1f, min(0.6f * h, bottomLimit - minTop)).roundToInt()
            val m = geo.m
            val ride = geo.ride

            val measured = if (m <= 0f) ms[1].measure(Constraints(minWidth = cw, maxWidth = cw, maxHeight = maxCard)) else null
            // (Full screen it isn't measured: turned there, it goes back to no higher than this window lets it be.)
            geo.restH = measured?.height?.toFloat() ?: min(geo.restH, maxCard.toFloat())
            val restH = geo.restH
            if (geo.firstH == 0f) geo.firstH = restH

            val desiredTop = when (val o = req.origin) {
                // The card's title line sits on the row's: the row's title centre is 22 below its
                // top, the card's [titleMid] below its own.
                is CardOrigin.Row -> o.rect.top + 22f * px - titleMid
                is CardOrigin.Plus, is CardOrigin.Spot -> min(h - (barTop.value + 12f) * px, bottomLimit) - restH
                CardOrigin.None -> (h - restH) / 2.5f
            }
            val top = desiredTop.coerceIn(minTop, max(minTop, bottomLimit - restH))
            geo.cardTop = top
            place?.cover = top
            val fullBottom = if (imeB > 0f) h - imeB else h
            // Full screen: the title 10 lower than on the card (FloatTaskCard's 22 top padding to 12).
            val contentTop = if (m > 0f) lerpF(top, st + 10f * px, m) else top
            // Growing to full screen the content (and its band) goes out to the screen's sides; its
            // insides keep the card's width and place (CardContent pads them, `sides`).
            val contentW = (areaW + (colW - areaW) * m - 2 * edge * (1f - m)).roundToInt()
            val contentX = areaLeft.roundToInt() + half(areaW.roundToInt() - cw) - half(contentW - cw)
            val cardRect = Rect(areaLeft + edge, top, areaLeft + areaW - edge, top + restH)
            val colX = room?.start ?: 0f
            val fullRect = Rect(colX, 0f, colX + colW, fullBottom)
            // The content ends where the card's box ends at every step of the growth, so the band
            // (the content's last row) stays on the card's bottom edge both ways (dZMelzwY); the
            // body above it takes the rest. Lerping the content's height on its own left the band
            // floating mid-card while the title's top moves faster than the box's.
            val content = measured ?: ms[1].measure(
                Constraints.fixed(contentW, contentHeight(cardRect, fullRect, contentTop, m).roundToInt().coerceAtLeast(1)),
            )
            val origin: Rect? = if (intoRow && req.origin is CardOrigin.Plus) geo.back else when (val o = req.origin) {
                is CardOrigin.Row -> geo.back ?: o.rect
                is CardOrigin.Plus -> Rect(o.center, plusR)
                is CardOrigin.Spot -> lerpRect(lerpRect(o.place.from, o.place.rect() ?: o.place.home, geo.dropped), o.place.home, geo.turned)
                CardOrigin.None -> null
            }
            // The ride and the growth to full screen add up, so either goes on when the other is cut short.
            val ridden = if (origin != null) lerpRect(origin, cardRect, ride) else cardRect
            val box = if (m > 0f) lerpRect(ridden, fullRect, m) else ridden
            geo.middle = TransformOrigin(box.center.x / w, (box.center.y + geo.ty) / h)
            val rideRadius = when {
                place != null -> lerpF(lerpF(lerpF(plusR, EnsydoTokens.radius.row.toPx(), geo.dropped), plusR, geo.turned), 18f * px, ride)
                intoRow -> lerpF(8f * px, 18f * px, ride)
                req.origin is CardOrigin.Plus -> lerpF(plusR, 18f * px, ride)
                else -> 18f * px
            }
            // Full screen, its corners come back as it shrinks under the back gesture.
            geo.radius = if (m > 0f) max(rideRadius * (1f - m), 18f * px * min(1f, peek.value * 4f) * m) else rideRadius
            val rise = if (req.origin == CardOrigin.None) 12f * px * (1f - ride) else 0f
            val ty = geo.ty + rise
            val rideDy = when {
                place != null && origin != null -> {
                    // On its row's line, and out of the + (or into it) as the +'s card is.
                    val line = origin.top + lerpF(plusR, 22f * px, geo.dropped)
                    lerpF((line - (top + titleMid)) * (1f - ride), (ridden.bottom - cardRect.bottom) * (1f - m), geo.turned)
                }
                rowOrigin != null -> (((geo.back ?: rowOrigin.rect).top + 22f * px) - (top + titleMid)) * (1f - ride)
                // Out of the + (and back) the content's last row, the band, stays on the window's bottom edge.
                req.origin is CardOrigin.Plus -> (ridden.bottom - cardRect.bottom) * (1f - m)
                else -> 0f
            }
            val surface = ms[0].measure(
                Constraints.fixed(box.width.roundToInt().coerceAtLeast(1), box.height.roundToInt().coerceAtLeast(1)),
            )
            val radius = geo.radius
            val fade = geo.alpha * when {
                place != null -> 1f - spotPlus(geo)
                req.origin == CardOrigin.None -> ride
                // The other half of the +'s face, which fades as the content comes.
                req.origin is CardOrigin.Plus && !intoRow -> 1f - plusFace(ride)
                else -> 1f
            }
            layout(cons.maxWidth, cons.maxHeight) {
                surface.placeWithLayer(box.left.roundToInt(), (box.top + ty).roundToInt()) {
                    alpha = if (req.origin == CardOrigin.None) ride else 1f
                }
                content.placeWithLayer(contentX, (contentTop + ty).roundToInt()) {
                    val rideDx = if (place != null && origin != null) (origin.left - place.rowsFrom - SPOT_X * px) * geo.rowed else 0f
                    translationX = rideDx
                    translationY = rideDy
                    clip = true
                    shape = RectShape(
                        Rect(box.left - contentX - rideDx, box.top - contentTop - rideDy, box.right - contentX - rideDx, box.bottom - contentTop - rideDy),
                        radius,
                    )
                    alpha = fade
                }
            }
        }
        place?.after?.let { FlyingTitle(it, place, from = { Offset(areaLeft + edge + TITLE_X * px, geo.cardTop + TITLE_TOP * px) }) }
    }
}

/** The title just added with Shift+Enter on its way from the card ([from]) into its row in the list, as [next]'s place opens below it. */
// @feature:tasks.add-again
@Composable
private fun FlyingTitle(added: PlusPlace, next: PlusPlace, from: () -> Offset) {
    if (!added.flying) return
    Txt(
        added.title,
        Type.rowTitle,
        LocalColors.current.foreground,
        Modifier
            .clearAndSetSemantics { }
            .layout { measurable, cons ->
                val to = added.rect()
                val p = measurable.measure(Constraints(maxWidth = ((to?.width ?: cons.maxWidth.toFloat()) - 46f * density).roundToInt().coerceAtLeast(1)))
                layout(0, 0) {
                    val end = to?.let { Offset(it.left + 38f * density, it.top + (it.height - p.height) / 2f) } ?: from()
                    val at = lerp(from(), end, next.step)
                    p.place(at.x.roundToInt(), at.y.roundToInt())
                }
            },
    )
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun CardContent(
    geo: CardGeo,
    isNew: Boolean,
    /** Only to read ([TaskCardOverlay]'s `looks`). */
    looks: Boolean = false,
    selectTitle: Boolean = false,
    listName: String,
    sectionName: String?,
    inInbox: Boolean,
    listGlyph: ListGlyph?,
    listColor: String?,
    /** Reads the title: only [TitleField] composes on it, at every letter. */
    title: () -> String,
    onTitle: (String) -> Unit,
    body: String?,
    bodyComing: Boolean,
    onBody: (String) -> Unit,
    isNote: Boolean,
    notesCore: NotesCore,
    onNotesSettle: (suspend () -> Unit) -> Unit,
    onWriting: (Boolean) -> Unit,
    notesRevision: Int,
    links: NoteLinkContext,
    facts: CardFacts,
    onRestore: (() -> Unit)?,
    done: Boolean,
    rowRide: Boolean,
    /** The row it rides from or back to, while there is one. */
    row: Rect?,
    rowLines: Int,
    titleDx: Float,
    boxDx: Float,
    onSaveAgain: () -> Unit = {},
    /** Another can follow this new one ([onSaveAgain]): there's a button for it. */
    chains: Boolean = false,
    voice: VoiceInput? = null,
    connection: NestedScrollConnection,
    dragState: androidx.compose.foundation.gestures.DraggableState,
    onDragStopped: (Float) -> Unit,
    onCheck: () -> Unit,
    onSave: () -> Unit,
    dates: WhenModel?,
    onWhen: (WhenPage) -> Unit,
    onTags: (() -> Unit)?,
    onAssignee: (() -> Unit)?,
    /** The priority chip: the priority picker. */
    onPriorityChip: (() -> Unit)?,
    /** A new task's quick add marks. */
    keep: QuickKeep?,
    /** The band's place: Move to; null: it only says where the task is. */
    onPlace: (() -> Unit)?,
    /** ⋯: the task's menu (null on a new task's card). */
    onMore: (() -> Unit)?,
    subtasks: List<Task>,
    subtaskProgress: Progress?,
    onSubtaskCheck: (Task, Boolean) -> Unit,
    onOpenSubtask: (Task) -> Unit,
    onOpenParent: (String) -> Unit,
    checklist: CardChecklist,
    onChecklist: (ChecklistTap) -> Unit,
    attachButton: (@Composable () -> Unit)?,
    attachments: (@Composable (Modifier) -> Unit)?,
    comments: (@Composable (Modifier) -> Unit)?,
    /** What ⋯ asks of the card itself. */
    asked: CardAsked = remember { CardAsked() },
    /** A new task restored from the one given up last time, untouched: its chip starts empty instead. */
    onRestart: (() -> Unit)? = null,
    quick: CardQuick = CardQuick(emptyList(), emptyList()),
    onQuick: (CardMenuEntry) -> Unit = {},
) {
    val c = LocalColors.current
    val scroll = rememberScrollState()
    val focus = remember { FocusRequester() }
    LaunchedEffect(isNew) {
        // (The keyboard comes with the card, not while the + still turns into its row.)
        if (geo.dropped < 0.5f) snapshotFlow { geo.dropped }.first { it >= 0.5f }
        if (isNew || selectTitle) focus.requestFocus()
    }
    // The band's toggle turned the checklist on: its add field takes the focus (the keyboard opens).
    var focusChecklist by remember { mutableStateOf(false) }
    var writes by remember { mutableStateOf(false) }
    // Tab in the title: the description's end (the web's `focus('end')`).
    var notesEnd by remember { mutableIntStateOf(0) }
    var notesDrawn by remember { mutableStateOf(false) }
    val focusManager = LocalFocusManager.current
    val addLines = LocalAddLines.current
    val bodyAlpha = Modifier.graphicsLayer { alpha = geo.body }
    val moreLabel = stringResource(R.string.more)
    val saveLabel = stringResource(R.string.action_save)
    val looksLabel = stringResource(R.string.list_look_only)
    val closeLabel = stringResource(R.string.close_card)
    val noteLabel = stringResource(R.string.note)
    val checkLabel = stringResource(if (looks) (if (done) R.string.look_row_done else R.string.look_row_open) else if (done) R.string.mark_not_done else R.string.mark_done)
    val noNotes by rememberUpdatedState(body == null && !bodyComing)
    val jump = remember(scroll) { CommentsJump(at = { scroll.value }, shown = { notesDrawn || looks || noNotes }) }
    val chips = !facts.isEmpty || onRestart != null
    val density = LocalDensity.current
    val sticky = remember(scroll, density) { CardScroll(scroll, density) }
    // A low card (a phone on its side) has no room for them over the band: they'd lie on the notes, so they come after them.
    // (Not moved under the finger, nor as it closes: both close the keyboard.)
    val held by remember(geo) { derivedStateOf { geo.phase == CardPhase.Drag || geo.phase == CardPhase.Closing } }
    val footChips = chips && !lowCard(held)
    val chipRow = @Composable { place: Modifier ->
        // Its When chip opens the picker, as the band's date buttons do before a date is set.
        CardChips(
            facts,
            bodyAlpha.then(place),
            onWhen = dates?.let { { onWhen(WhenPage.Main) } },
            onTags = onTags,
            onAssignee = onAssignee,
            onPriority = onPriorityChip,
            onComments = comments?.let { { jump.asked++ } },
            onRestart = onRestart,
        )
    }
    val intoView = remember(sticky, density, footChips) { CardIntoView(sticky, density, footChips) }
    // Only the card's own scroller's: what scrolls inside it (a table in the notes) keeps the usual one.
    val usual = LocalBringIntoViewSpec.current
    val full by remember(geo) { derivedStateOf { geo.m > 0f } }
    val untitled by remember(title) { derivedStateOf { title().isBlank() } }
    Column(
        Modifier
            .fillMaxWidth()
            .onFocusChanged { writes = it.hasFocus }
            // @feature:attachments.add
            .cardPaste()
            .pointerInput(geo) {
                awaitPointerEventScope {
                    while (true) geo.finger = awaitPointerEvent(PointerEventPass.Initial).changes.any { it.pressed }
                }
            }
            .nestedScroll(connection),
    ) {
        // The grip (and the top 60 dp generally) always moves the card.
        Box(
            Modifier
                .fillMaxWidth()
                .height(GRIP_H.dp)
                .draggable(dragState, Orientation.Vertical, enabled = !geo.beside, onDragStopped = { v -> onDragStopped(v) })
                // (The whole strip: the pill alone lies under the title's touch area, where TalkBack doesn't see it.)
                .then(if (geo.beside) Modifier else Modifier.gripActions(stringResource(R.string.sheet_grip), full) { if (it) geo.toFull() else geo.toCard() })
                .testTag("card-grip"),
            contentAlignment = Alignment.Center,
        ) {
            // A row has no grip: it comes as the card leaves the row, and goes before it lands.
            Box(Modifier.graphicsLayer { alpha = if (rowRide) offRow(geo) else 1f }) {
                if (!geo.beside) Grip(width = 36.dp, color = c.mutedForeground.copy(alpha = 0.35f))
            }
        }
        facts.parent?.let { parent ->
            ParentLine(
                parent.title,
                { onOpenParent(parent.id) },
                Modifier
                    .draggable(dragState, Orientation.Vertical, onDragStopped = { v -> onDragStopped(v) })
                    .graphicsLayer { alpha = geo.body * if (rowRide) offRow(geo) else 1f }
                    .sides(geo)
                    .padding(end = if (geo.beside) CLOSE_ROOM else 0.dp),
            )
        }
        // (One in the trash has no row to ride from or to: the title's place under this isn't in `titleMid`.)
        if (facts.trashed) TrashNote(
            isNote,
            onRestore,
            Modifier
                .draggable(dragState, Orientation.Vertical, onDragStopped = { v -> onDragStopped(v) })
                .graphicsLayer { alpha = geo.body * if (rowRide) offRow(geo) else 1f }
                .sides(geo)
                .padding(end = if (geo.beside) CLOSE_ROOM else 0.dp),
        )
        CompositionLocalProvider(LocalBringIntoViewSpec provides intoView) {
            Column(
                Modifier
                    // Full screen: the body takes what the band leaves. As a card: the card is as tall
                    // as its content, up to a cap, so a long note scrolls.
                    // The band is measured first, so a long note never squeezes it.
                    .weight(1f, fill = full)
                    .then(if (full) Modifier else Modifier.heightIn(max = 360.dp))
                    .reachUnder(footChips)
                    .footFade(sticky, footChips)
                    .verticalScroll(scroll)
                    .sides(geo)
                    .padding(start = 12.dp, end = 16.dp),
            ) {
                CompositionLocalProvider(LocalBringIntoViewSpec provides usual) {
                    // FloatTaskCard at phone width: the box 12 in and 17.8 down, the title 10 after it.
                    Row(
                        Modifier
                            .stuckTitle(sticky, c.taskCard, start = 12.dp, end = 16.dp, ride = { geo.ride }, alpha = { geo.body * geo.alpha }, write = { focus.requestFocus() })
                            .onFocusChanged { sticky.writing = it.hasFocus }
                            .padding(top = (TITLE_TOP - GRIP_H).dp, end = if (geo.beside) CLOSE_ROOM else 0.dp),
                        verticalAlignment = Alignment.Top,
                    ) {
                        Box(
                            Modifier
                                .width((TITLE_X - BOX_X).dp)
                                // The title line's height, so the note is 16 below a one-line title.
                                .height(TITLE_LINE.dp + lineGrowth(Type.cardTitle))
                                // A note has its mark there, and nothing to tick.
                                .then(
                                    if (isNote) {
                                        Modifier.testTag("card-note").semantics { contentDescription = noteLabel }
                                    } else if (looks) {
                                        // @feature:share.look-only
                                        Modifier.testTag("card-check").semantics { contentDescription = checkLabel }
                                    } else {
                                        Modifier.tap(role = Role.Checkbox, onClick = onCheck)
                                            .testTag("card-check")
                                            .semantics {
                                                contentDescription = checkLabel
                                                toggleableState = ToggleableState(done)
                                            }
                                    },
                                )
                                .padding(top = ((BOX_TOP - TITLE_TOP).dp + lineGrowth(Type.cardTitle) / 2).coerceAtLeast(0.dp)),
                            contentAlignment = Alignment.TopStart,
                        ) {
                            val ride = Modifier.graphicsLayer {
                                if (looks) alpha = LOOKED_ALPHA
                                if (rowRide) {
                                    val k = geo.rowed
                                    translationX = boxDx * k
                                    val s = lerpF(1f, 19f / 20f, k)
                                    scaleX = s
                                    scaleY = s
                                    transformOrigin = TransformOrigin(0f, 0f)
                                }
                            }
                            if (isNote) NoteMark(facts.priority, ride, size = 20.dp) else TaskBox(filled = done, priority = facts.priority, size = 20.dp, modifier = ride)
                        }
                        val titleMod = Modifier
                            .weight(1f)
                            .graphicsLayer {
                                if (rowRide) {
                                    val k = geo.rowed
                                    translationX = titleDx * k
                                    val s = lerpF(1f, 16f / 16.5f, k)
                                    scaleX = s
                                    scaleY = s
                                    transformOrigin = TransformOrigin(0f, 0f)
                                }
                            }
                        // A new task's title, or an existing one's to edit (kept when the card closes), its
                        // links pieces in it (TitleField).
                        TitleField(
                            text = title,
                            onTitle = onTitle,
                            notesCore = notesCore,
                            links = links,
                            done = done,
                            isNew = isNew,
                            looks = looks,
                            selectTitle = selectTitle,
                            isNote = isNote,
                            focus = focus,
                            onSave = onSave,
                            onSaveAgain = onSaveAgain,
                            onTab = if (body != null) { { notesEnd++ } } else null,
                            modifier = titleMod,
                            keep = keep,
                            geo = geo,
                            row = row,
                            rowMaxLines = rowLines,
                            onLayout = {
                                sticky.firstLine = if (it.lineCount > 1) with(density) { (TITLE_TOP - GRIP_H).dp.toPx() } + it.getLineBottom(0) else null
                                sticky.rtl = it.getParagraphDirection(0) == ResolvedTextDirection.Rtl
                            },
                        )
                    }
                    // The notes, under the title (a new task's too: added with it).
                    if (looks) {
                        if (!body.isNullOrBlank()) NotesView(body, notesCore, bodyAlpha.padding(start = 2.dp, top = 16.dp).testTag("card-notes-shown"), links)
                    } else if (body != null) {
                        NotesEditor(
                            markdown = body,
                            onChange = onBody,
                            onSettle = onNotesSettle,
                            onWriting = onWriting,
                            revision = notesRevision,
                            focusEnd = notesEnd,
                            onDrawn = { notesDrawn = true },
                            core = notesCore,
                            links = links,
                            // Notes write their own; a task's notes are its description (the web's words for each).
                            placeholder = stringResource(
                                when {
                                    isNote -> R.string.note_placeholder
                                    checklist.on -> R.string.checklist_note_placeholder
                                    else -> R.string.description_placeholder
                                },
                            ),
                            // Under the box, 2 in from it (the web's note at 14 in the card), 16 below the title.
                            modifier = bodyAlpha.padding(start = 2.dp, top = 16.dp).finishKey(onSave),
                        )
                    }
                    // What's under the notes comes with them, not before: it would jump down as they come.
                    Column(Modifier.shownWhen { notesDrawn || (looks && body != null) || (body == null && !bodyComing) }) {
                        if (chips && !footChips) chipRow(Modifier.padding(top = 11.5.dp))
                        // Its checklist, 16 under the notes (the web's heading's mt-4).
                        CardChecklistSection(
                            checklist,
                            onChecklist,
                            bodyAlpha.padding(start = 2.dp, top = 16.dp),
                            looks = looks,
                            focusAdd = focusChecklist,
                            onFocused = {
                                focusChecklist = false
                                // The first one ever: what a checklist is, once.
                                // @feature:onboarding.tips
                                Tips.explain(Tips.EXPLAIN_CHECKLIST, asked.taskId)
                            },
                        )
                        // Its subtasks, 16 under the notes (the web's mt-4).
                        CardSubtasks(subtasks, subtaskProgress, listName, onSubtaskCheck.takeUnless { looks }, onOpenSubtask, bodyAlpha.padding(top = 16.dp), asked.subtaskAdd)
                        // The steps a model suggests for it, drafts until they're kept.
                        if (asked.subtaskAdd != null) LocalKeepStep.current?.let { keep -> StepDrafts(asked.taskId, Ask.drafts[asked.taskId], { keep(asked.taskId, it) }, bodyAlpha.padding(top = 16.dp)) }
                        // Its files, 16 under the subtasks (the web's TaskAttachments after them).
                        attachments?.invoke(bodyAlpha.padding(top = 16.dp))
                        // Its comments, 24 under the rest (the web's mt-6).
                        comments?.let { CompositionLocalProvider(LocalCommentsJump provides jump, LocalNoteLinks provides links) { it(bodyAlpha.padding(start = 2.dp, top = 24.dp)) } }
                    }
                    // (The web's chips sit 11.5 under the note.)
                    Spacer(Modifier.height(if (!footChips) 14.dp else 11.5.dp + CARD_REACH))
                }
            }
        }
        // The chips: in the footer over the band, so they stay on it when the card grows.
        if (footChips) chipRow(Modifier.sides(geo).padding(start = 12.dp, end = 4.dp, bottom = 10.dp))
        // The band (TaskDetailFooter): 60 tall in its own shade out to the card's edges, the
        // place chip and ✓ 11 from the right; full screen, its shade goes under the navigation bar.
        val navBottom = WindowInsets.navigationBars
        val imeBottom = WindowInsets.ime
        Row(
            bodyAlpha
                .testTag("card-band")
                .fillMaxWidth()
                .background(c.band)
                .draggable(dragState, Orientation.Vertical, onDragStopped = { v -> onDragStopped(v) })
                // Only what the keyboard doesn't cover already (the card ends above it).
                .growBottom { (navBottom.getBottom(this) - imeBottom.getBottom(this)).coerceAtLeast(0) * if (geo.beside) 0f else geo.m }
                .sides(geo)
                .height(60.dp)
                .padding(start = 13.dp, end = 11.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            // (✓ and what's beside it are measured first: only the place's name gives way.)
            Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
                // The place: a tap opens Move to (the web's `detail-place`).
                Box(Modifier.weight(1f)) {
                    // @feature:tasks.move
                    Row(
                        if (onPlace != null) {
                            Modifier
                                .clip(RoundedCornerShape(EnsydoTokens.radius.tile))
                                .clickable(onClickLabel = stringResource(R.string.move_to)) { onPlace() }
                                .testTag("card-place")
                        } else {
                            Modifier
                        },
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Box(Modifier.size(32.dp).background(c.tile, RoundedCornerShape(EnsydoTokens.radius.tile)), contentAlignment = Alignment.Center) {
                            // In the list's colour, else the text's; the Inbox's always the text's.
                            ListMark(inbox = inInbox, color = listColor, glyph = listGlyph, size = 18.dp, mono = c.foreground.takeIf { inInbox })
                        }
                        Spacer(Modifier.width(10.dp))
                        Column(Modifier.weight(1f, fill = false).padding(end = 8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                Txt(listName, Type.row, c.foreground, Modifier.weight(1f, fill = false))
                                // It opens Move to (a new task's place doesn't).
                                if (onPlace != null) Ico(LucidePaths.ChevronDown, c.foreground.copy(alpha = 0.6f), 14.dp, modifier = Modifier.testTag("card-place-more"))
                                // @feature:share.look-only
                                if (looks) Ico(LucidePaths.Eye, c.mutedForeground, 14.dp, modifier = Modifier.semantics { contentDescription = looksLabel }.testTag("card-look-only"))
                            }
                            if (sectionName != null) {
                                Txt(sectionName.ifBlank { stringResource(R.string.untitled) }, Type.micro, c.mutedForeground, Modifier.testTag("card-section"))
                            }
                        }
                    }
                }
                // @feature:tasks.detail-actions
                // The actions chosen for the band (Settings › Appearance), in the web's order.
                val shown = bandActions(chains)
                if (dates != null) {
                    WhenButtons(dates, onWhen, due = "due" in shown, deadline = "deadline" in shown)
                } else if (chains) {
                    // (The core's word is still to come: they're there already, so nothing moves as it comes.)
                    WhenButtonsComing(due = "due" in shown, deadline = "deadline" in shown)
                }
                val toggleChecklist = { on: Boolean ->
                    // The line being typed is added first, before the mode changes (the web's order).
                    addLines?.add()
                    // The title has the focus meanwhile, and keeps it once the lines are gone: with nothing
                    // focused, the keyboard would close and open again (9hSUMEKu).
                    if (writes) focus.requestFocus() else focusManager.clearFocus()
                    focusChecklist = on
                    onChecklist(ChecklistTap.Mode(on))
                }
                LaunchedEffect(asked.checklist) { if (asked.checklist > 0) toggleChecklist(!checklist.on) }
                LaunchedEffect(asked.comment) { if (asked.comment > 0) jump.asked++ }
                CardQuickButtons(quick.before, onQuick)
                if (checklist.allowed && !looks && "checklist" in shown) ChecklistToggle(checklist.on, toggleChecklist)
                CompositionLocalProvider(LocalCardAttachShown provides ("attach" in shown)) { attachButton?.invoke() }
                CardQuickButtons(quick.after, onQuick)
                if (onMore != null) {
                    // ⋯, everything else that can be done to it: the last action before ✓ (the web's 40 wide, a 22 icon).
                    Box(
                        Modifier
                            .size(width = 40.dp, height = 44.dp)
                            .tap(onClick = onMore)
                            .testTag("detail-more")
                            .guideAnchor(Guide.MORE)
                            .semantics { contentDescription = moreLabel },
                        contentAlignment = Alignment.Center,
                    ) {
                        Ico(LucidePaths.Ellipsis, c.mutedForeground, 22.dp)
                    }
                }
            }
            // The buttons side by side, ✓ a little apart from them (the web's `data-quick-actions`).
            Spacer(Modifier.width(8.dp))
            if (chains) AgainButton(enabled = !untitled, onSaveAgain)
            if (voice != null && isNew && (voice.listening || untitled)) {
                VoiceButton(voice, title, onTitle)
            } else if (looks) {
                // Nothing to save: it only closes (beside the list the card has its ×).
                if (!geo.beside) PressBox(
                    onClick = onSave,
                    modifier = Modifier
                        .size(42.dp)
                        .testTag("card-looked")
                        .semantics { contentDescription = closeLabel },
                    shape = CircleShape,
                    fill = c.tile,
                    pressed = Ok.mix(c.foreground, c.tile, 0.08f),
                ) {
                    Ico(LucidePaths.X, c.foreground, 22.dp)
                }
            } else PressBox(
                onClick = onSave,
                modifier = Modifier
                    .size(42.dp)
                    .testTag("new-task-save")
                    .semantics { contentDescription = saveLabel },
                shape = CircleShape,
                fill = c.primary,
                pressed = Ok.mix(Color.Black, c.primary, 0.12f),
            ) {
                Ico(LucidePaths.Check, c.onPrimary, 24.dp, modifier = Modifier.offset(y = 1.5.dp))
            }
        }
    }
}

/** Hands on each new title as it's typed, in a composition of its own. */
@Composable
private fun OnTitle(title: () -> String, then: (String) -> Unit) {
    val now = title()
    SideEffect { then(now) }
}

/** Add and start another, left of ✓ (or the mic): what Shift+Enter does, by touch ([AddAgain]); nothing to add yet: faint. */
// @feature:tasks.add-again
@Composable
private fun AgainButton(enabled: Boolean, onClick: () -> Unit) {
    val c = LocalColors.current
    val label = stringResource(R.string.add_again)
    PressBox(
        onClick = onClick,
        modifier = Modifier
            .size(42.dp)
            .graphicsLayer { alpha = if (enabled) 1f else 0.38f }
            .testTag("new-task-again")
            .semantics { contentDescription = label },
        shape = CircleShape,
        fill = c.again,
        pressed = Ok.mix(c.primary, c.again, 0.12f),
        enabled = enabled,
    ) {
        Ico(LucidePaths.Plus, c.primaryText, 24.dp)
    }
    Spacer(Modifier.width(8.dp))
}

/** What ⋯ asks of the card itself, counted: its checklist's toggle, its comment field, its Move to. */
@Stable
/** [subtaskAdd]: the card's "Add a subtask", which ⋯ → Subtask opens (AddSubtask.kt); none: not offered. */
private class CardAsked(val subtaskAdd: SubtaskAdd? = null, val taskId: String = "") {
    var checklist by mutableIntStateOf(0)
    var comment by mutableIntStateOf(0)
}

/** How lit the card is [k] (0 to 1) of the way back to its row (FloatTaskCard's `glowIn`: from 30 % on). */
internal fun rowGlow(k: Float): Float = Ease.InOut.transform(((k - 0.3f) / 0.7f).coerceIn(0f, 1f))

/** How much of the +'s face shows on the window growing out of it. */
private fun plusFace(ride: Float): Float = (1f - ride * 2.5f).coerceIn(0f, 1f)

/** How much of the + the card is: while the + turns into its place in the list, and on its way back into the +. */
private fun spotPlus(geo: CardGeo): Float = plusFace(geo.ride) * max(1f - geo.dropped, geo.turned)

/** How much of the row's own line breaks shows on the title as it rides: all at the row, none from half way on. */
internal fun rowBreaks(ride: Float): Float = 1f - ((ride - 0.2f) / 0.25f).coerceIn(0f, 1f)

/**
 * The lowest the card's bottom edge may be: 14 dp over the window's, and 8 over the keyboard once that
 * reaches it. The lower of the two at every step, so a card waits where it is for the keyboard to push
 * it up (it used to drop to the bottom on the keyboard's first pixel).
 */
internal fun cardBottomLimit(h: Float, ime: Float, px: Float): Float = min(h - 14f * px, h - ime - 8f * px)

/** The content's height while the card grows ([m] 0 → 1): from its top down to the growing box's bottom edge. */
internal fun contentHeight(card: Rect, full: Rect, contentTop: Float, m: Float): Float =
    lerpRect(card, full, m).bottom - contentTop

/** How much shows of what a row hasn't: it comes as the card leaves the row, and goes before it lands. */
private fun offRow(geo: CardGeo): Float = ((geo.ride - 0.2f) / 0.4f).coerceIn(0f, 1f)

/** [ParentLine]'s height: as tall as its text at the phone's text size. */
@Composable
private fun parentHeight(): Dp = PARENT_H.dp + lineGrowth(Type.xs)

/** The task a subtask is under, above its title and from where the title starts (`TaskDetail.svelte`'s `parent-task`): a tap opens it. */
// @feature:tasks.subtasks
@Composable
private fun ParentLine(title: String, onOpen: () -> Unit, modifier: Modifier) {
    val c = LocalColors.current
    Row(
        modifier.fillMaxWidth().height(parentHeight()).padding(start = TITLE_X.dp, end = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(
            Modifier.tap(label = stringResource(R.string.open_parent), onClick = onOpen).fillMaxHeight().testTag("parent-task"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Ico(LucidePaths.CornerLeftUp, c.mutedForeground, 14.dp)
            Txt(title.ifBlank { stringResource(R.string.untitled) }, Type.xs, c.mutedForeground)
        }
    }
}

/** Above the title of one in the trash: that it's there, and the way back ([onRestore]; null: none) (`TaskDetail.svelte`'s `trash-banner`). */
// @feature:history.trash-note
@Composable
private fun TrashNote(isNote: Boolean, onRestore: (() -> Unit)?, modifier: Modifier) {
    val c = LocalColors.current
    Row(
        modifier
            .fillMaxWidth()
            .padding(start = 12.dp, end = 12.dp, bottom = 8.dp)
            .background(c.fillQuiet, RoundedCornerShape(EnsydoTokens.radius.control))
            .heightIn(min = ControlsTouch.control)
            .padding(start = 12.dp, end = 4.dp)
            .testTag("trash-note"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Ico(LucidePaths.Trash2, c.mutedForeground, 16.dp)
        val words = @Composable { Txt(stringResource(if (isNote) R.string.note_in_trash else R.string.task_in_trash), Type.body, c.mutedForeground, Modifier.padding(vertical = 6.dp), maxLines = 3) }
        if (onRestore == null) {
            Box(Modifier.weight(1f)) { words() }
        } else {
            WordsAndEnd(gap = 8.dp, words = words) {
                TextButton(onRestore, Modifier.testTag("trash-restore"), contentPadding = PaddingValues(horizontal = 10.dp)) {
                    Ico(LucidePaths.Undo2, c.foreground, 16.dp)
                    Spacer(Modifier.width(6.dp))
                    Txt(stringResource(R.string.restore), Type.bodyMedium, c.foreground)
                }
            }
        }
    }
}

/** The left one of two sides that share [px]. */
private fun half(px: Int): Int = (px + 1) / 2

/**
 * Growing to full screen, pads both sides so what's inside keeps the card's width ([CardGeo.innerW]) and stays put.
 * To the pixel: one more (half of an odd rest, as 12 dp are 31.5 px on many phones) and a line that just fits wraps differently (7TLYPFDU).
 */
private fun Modifier.sides(geo: CardGeo) = layout { measurable, cons ->
    val pads = if (cons.hasBoundedWidth) (cons.maxWidth - geo.innerW).coerceAtLeast(0) else 0
    val p = measurable.measure(cons.offset(horizontal = -pads))
    layout(p.width + pads, p.height) { p.place(half(pads), 0) }
}

/** Takes no room and isn't placed until [shown] (read at layout: a change just before it holds in the same frame). */
private fun Modifier.shownWhen(shown: () -> Boolean) = layout { measurable, cons ->
    val p = measurable.measure(cons)
    if (shown()) layout(p.width, p.height) { p.place(0, 0) } else layout(p.width, 0) {}
}

/** Adds [extra] px below (read at layout, so an animation doesn't recompose). */
private fun Modifier.growBottom(extra: androidx.compose.ui.unit.Density.() -> Float) = layout { measurable, cons ->
    val add = extra().roundToInt().coerceAtLeast(0)
    val p = measurable.measure(cons.offset(vertical = -add))
    layout(p.width, p.height + add) { p.place(0, 0) }
}

/**
 * The card's title, edited with its links as pieces, as the web's `RichTitle.svelte` (FasfJFiE): a
 * link shows its words (a link to a task its chip) wherever the caret is, Backspace takes it whole,
 * and a tap on it shows its menu (open, copy, edit, remove: [NoteLinkMenu], as in the notes). The
 * core finds the links ([NotesCore.titleLinks]) and rewrites one ([NotesCore.replaceTitleLink]),
 * off the main thread; until it answers, the links move with what's typed ([editTitle]).
 */
// @feature:tasks.title
@Composable
private fun TitleField(
    text: () -> String,
    onTitle: (String) -> Unit,
    notesCore: NotesCore,
    links: NoteLinkContext,
    done: Boolean,
    isNew: Boolean,
    looks: Boolean,
    selectTitle: Boolean,
    isNote: Boolean,
    focus: FocusRequester,
    onSave: () -> Unit,
    /** Shift+Enter in a new task's title (AddAgain.kt). */
    onSaveAgain: () -> Unit,
    /** Tab: on to the description; null: there's none. */
    onTab: (() -> Unit)?,
    modifier: Modifier,
    keep: QuickKeep? = null,
    geo: CardGeo,
    row: Rect?,
    rowMaxLines: Int,
    /** As it's laid out: its first line is where it's cut, stuck at the card's top. */
    onLayout: (TextLayoutResult) -> Unit,
) {
    val c = LocalColors.current
    val scope = rememberCoroutineScope()
    val title = text()
    // @feature:tasks.quick-add-parsing
    // Quick add's marks, read off the main thread as the title changes; shown only while they're of the text on screen.
    var read by remember { mutableStateOf(QuickRead("", emptyList(), emptyList())) }
    val kept = keep?.kept?.toList().orEmpty()
    if (keep != null) {
        LaunchedEffect(title, kept, keep.by) {
            read = QuickRead(title, kept, if (title.isBlank()) emptyList() else keep.read(title, kept))
        }
    }
    // Only the reading of the text and the kept words on screen: a mark just tapped goes at once.
    // (Derived: a reading that finds nothing, as most do, composes nothing.)
    val marks by remember(text, keep) {
        derivedStateOf { read.marks.takeIf { it.isNotEmpty() && read.text == text() && read.kept == keep?.kept?.toList().orEmpty() } ?: emptyList() }
    }
    val marked = remember(marks, c) { MarkTransformation(marks, c.primary, c.destructive) }
    var pieces by remember { mutableStateOf(emptyList<NoteLink>()) }
    LaunchedEffect(title, notesCore) {
        // A title with none of `[`, `:` or `.` has no link (the core's `title_links` says so first
        // too): most titles, as they're typed, never reach the core.
        pieces = if (title.none { it == '[' || it == ':' || it == '.' }) {
            emptyList()
        } else {
            withContext(Dispatchers.Default) { NotesModel.parseTitleLinks(notesCore.titleLinks(title)) }
        }
    }
    val chips = remember(pieces, links, c) { ChipTransformation(pieces, links, c, null) }
    val markedChips = remember(marked, chips) { MarkedChips(marked, chips) }
    var layout by remember { mutableStateOf<TextLayoutResult?>(null) }
    val markFinder = rememberUpdatedState { p: Offset -> if (pieces.isEmpty()) markAt(layout, p, marks) else markAt(layout, p, marks, chips::originalChar) }
    val finder = rememberUpdatedState { p: Offset -> linkAt(layout, p, pieces, chips::originalChar) }
    var tapped by remember { mutableStateOf<LinkTap?>(null) }
    fun rewrite(link: NoteLink, text: String, href: String?) {
        val at = title
        scope.launch {
            val next = withContext(Dispatchers.Default) { notesCore.replaceTitleLink(at, link.from, link.to, text, href) }
            onTitle(next)
        }
    }
    // A title of more than a line breaks at other words in its row (another width and size, and the
    // row cuts it short): riding, it cross-fades with a copy laid out as the row's (the web's `wrapTwin`).
    val riding by remember(geo) { derivedStateOf { geo.ride < 1f } }
    val twin = row != null && riding && pieces.isEmpty() && title.isNotBlank()
    var rowLines by remember { mutableIntStateOf(1) }
    fun breaks() = if (twin && (rowLines > 1 || (layout?.lineCount ?: 1) > 1)) rowBreaks(1f - geo.rowed) else 0f
    Box(modifier) {
        if (twin && row != null) {
            BasicText(
                title,
                style = Type.rowTitle.copy(color = if (done) c.mutedForeground else c.foreground),
                maxLines = if (rowMaxLines <= 0) Int.MAX_VALUE else rowMaxLines,
                overflow = TextOverflow.Ellipsis,
                onTextLayout = { rowLines = it.lineCount },
                modifier = Modifier
                    // In the row's type and as wide as its title, so it cuts the same letters; it takes no room.
                    .layout { measurable, _ ->
                        val wide = (row.width - 46f * geo.density).roundToInt().coerceAtLeast(1)
                        val p = measurable.measure(Constraints(maxWidth = wide))
                        layout(0, 0) { p.place(0, 0) }
                    }
                    .graphicsLayer {
                        alpha = breaks()
                        // The title's own scale takes it back to the row's size at the row.
                        scaleX = 16.5f / 16f
                        scaleY = 16.5f / 16f
                        transformOrigin = TransformOrigin(0f, 0f)
                    }
                    .clearAndSetSemantics { testTag = "card-title-row" },
            )
        }
        // (With its cursor: Alt+Enter keeps the mark there. A title changed elsewhere: at its end.)
        var field by remember { mutableStateOf(TextFieldValue(title, TextRange(if (selectTitle) 0 else title.length, title.length))) }
        val value = if (field.text == title) field else TextFieldValue(title, TextRange(title.length))
        val transformation = when {
            pieces.isNotEmpty() -> if (marks.isEmpty()) chips else markedChips
            marks.isNotEmpty() -> marked
            else -> VisualTransformation.None
        }
        BasicTextField(
            value = value,
            readOnly = looks,
            onValueChange = { typed ->
                val (next, moved) = editTitle(title, oneLine(title, typed.text), pieces)
                pieces = moved
                field = typed.copy(text = next)
                onTitle(next)
            },
            textStyle = Type.cardTitle.copy(color = if (done) c.mutedForeground else c.foreground),
            cursorBrush = SolidColor(c.primary),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { onSave() }),
            visualTransformation = transformation,
            onTextLayout = {
                layout = it
                onLayout(it)
            },
            modifier = Modifier
                .fillMaxWidth()
                .graphicsLayer { alpha = 1f - breaks() }
                .linkTaps(finder) { link, at ->
                    val bottom = layout?.let { it.getLineBottom(it.getLineForVerticalPosition(at.y)) } ?: at.y
                    tapped = LinkTap(link, link.text.orEmpty(), IntOffset(at.x.roundToInt(), bottom.roundToInt()))
                }
                // @feature:tasks.quick-add-keep-text
                // A tap on a mark keeps its words as text (the web's `unmark`); the keyboard stays up.
                .linkTaps(markFinder) { m, _ -> keep?.keepAsText(title.substring(m.start, m.end)) }
                .focusRequester(focus)
                // A hardware keyboard's Enter saves as the keyboard's Done does; Shift+Enter in a new task's adds it and the next.
                // Alt+Enter keeps the mark at the cursor as text.
                .enterKeys(isNew, onSave, onSaveAgain, onTab, markAtCursor(marks, value.selection.min)?.let { m -> { keep?.keepAsText(title.substring(m.start, m.end)) } })
                // (Tab without a description, and Shift+Tab: on to the next, never a tab in the title.)
                .tabLeaves()
                .testTag(if (isNew) "new-task-input" else "card-title")
                .guideAnchor(if (isNew) Guide.TITLE else null)
                .caretInSight(value, transformation) { layout },
            decorationBox = { inner ->
                Box {
                    if (title.isEmpty()) Txt(stringResource(if (isNote) R.string.new_note else R.string.new_task), Type.cardTitle, c.mutedForeground)
                    inner()
                }
            },
        )
        tapped?.let { tap ->
            NoteLinkMenu(
                tap,
                onOpen = { links.open(tap.link) },
                onSave = if (looks) null else { text, href -> rewrite(tap.link, text, href) },
                onRemove = if (looks) null else { { rewrite(tap.link, tap.text, null) } },
                onDismiss = { tapped = null },
            )
        }
    }
}

/** A break in pasted text with the space around it. */
private val TITLE_BREAK = Regex("\\s*\\n\\s*")

/**
 * What's [typed] over the title [old] as one line: a break pasted is one space (`RichTitle.svelte`'s
 * paste). Pasted before other words each of its characters is a space instead: the field keeps the
 * cursor by its count, so it stays right after what was pasted.
 */
internal fun oneLine(old: String, typed: String): String = when {
    typed.none { it == '\n' || it == '\r' } -> typed
    typed.startsWith(old) -> typed.replace(TITLE_BREAK, " ")
    else -> typed.replace('\n', ' ').replace('\r', ' ')
}

/** A new task's checklist as its card shows it: its open lines, then its ticked ones. */
private fun draftChecklist(on: Boolean, open: List<DraftLine>, done: List<DraftLine>): CardChecklist {
    fun rows(lines: List<DraftLine>) = lines.map { CheckLine(it.id, it.text, it.done) }
    val total = open.size + done.size
    return CardChecklist(
        open = rows(open),
        done = rows(done),
        on = on,
        progress = if (total == 0) null else Progress(done.size, total),
        allowed = true,
    )
}
