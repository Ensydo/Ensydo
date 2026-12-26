package com.ensydo.nativeapp.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animate
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull

/** How far over the card the placeholder stays (dp). */
private const val OVER_CARD = 10f

/** How near its gap a new task's row counts as in it (dp). */
private const val NEAR_DP = 12f

/** How long an added task may take to be known, and then to show as a row, before its place closes without one. */
private const val KNOWN_WAIT_MS = 2000L
private const val ROW_WAIT_MS = 500L

/**
 * The place in the list a new task's card stands for, + let go there (d8W6HFBl): the + turned into
 * its row ([from] where it was let go), the card grew out of it, and the gap stays open with a row
 * that shows what's typed, until the task's own row takes its place or the card goes back into the
 * + ([home]). Only drawn, like the gap ([PlusRoom]): no row of the list is measured for it.
 */
// @feature:tasks.add-drag-plus
@Stable
class PlusPlace internal constructor(private val ui: Chrome, val drop: PlusDrop, internal val from: Rect, internal val home: Rect) {
    internal val spot get() = drop.spot

    /** What the card has: its title as typed, and whether it adds a note. */
    internal var title by mutableStateOf("")
    internal var note by mutableStateOf(drop.note)

    /** The row in the gap shows; not while the + turns into it, which the card draws. */
    internal var face by mutableStateOf(false)

    /** Its gap is kept open. */
    internal var open by mutableStateOf(true)
        private set

    /** The card is on its way out: the bar comes back under it. */
    internal var leaving by mutableStateOf(false)
        private set

    /** The card is gone, or stands on the row: its own row may be shown. */
    internal var landed by mutableStateOf(false)

    /** How much of the task's own row has taken over (0 to 1). */
    internal var given by mutableFloatStateOf(0f)

    /** Its title is still on its way from the card (Shift+Enter): the row shows without it. */
    internal var flying by mutableStateOf(false)

    /** The place before it, whose title drops into its row as this one opens (Shift+Enter). */
    internal var after: PlusPlace? = null

    /** Its row's ground, as drawn on the page. */
    internal var lit by mutableStateOf(Color.Unspecified)

    /** Where its gap was last seen in the list (px); the core's row may take the spot's own away. */
    internal var at = Float.NaN

    /** The card's top (px in the root), and how much of the way to it the list goes (0 to 1). */
    internal var cover by mutableFloatStateOf(Float.POSITIVE_INFINITY)
    internal var raised: () -> Float = { 0f }

    /** The next one's (Shift+Enter): the list goes on from where the one before had it ([carried]) as [step] runs to 1. */
    internal var carried = 0f
    internal var step by mutableFloatStateOf(1f)

    /** Its task's add ([com.ensydo.nativeapp.AddEnds.latest]), once it's on its way. */
    private var mine: Long? = null
    private var known: String? = null

    /** The rows there were as its task was added: another in its gap is that task's ([came]). */
    private var had: Set<String>? = null
    private var guess by mutableStateOf<String?>(null)

    /** Rows that came in elsewhere meanwhile: on screen already, so they stay as they are. */
    private val others = HashSet<String>()

    /** Its task's row came into its gap; else it came in elsewhere (null: not there yet). */
    internal var inGap: Boolean? = null

    /** The task added here, once the core has said so. */
    internal fun told(): String? = known ?: mine?.let(ui.adds::idOf)

    /** The same, or by its row, which may be in the list before the core's word. */
    internal fun id(): String? = told() ?: guess

    /** The row [id] was laid out at [r] (the root's px) while its task's was awaited: in its gap, it's that one. */
    internal fun came(id: String, r: Rect) {
        if (awaits(id)) if (isNear(r)) guess = id else others += id
    }

    /** The row [id] may be its task's, not told yet: not shown before it's known which it is. */
    private fun mayBe(id: String): Boolean {
        if (!awaits(id)) return false
        // (Read, for where it's laid out.)
        ui.plus.moves
        return id !in others
    }

    /** Its task's row, until it takes over; and one that [mayBe] it. */
    internal fun hides(id: String): Boolean = if (id() == id) given == 0f && !stands(id) else mayBe(id)

    /** Its task's row [id] was seen elsewhere before the core's word: no room opens for it. */
    internal fun stands(id: String): Boolean = id in others

    private fun awaits(id: String) = had?.contains(id) == false && id() == null && !over()

    /** [r] is where its gap was. */
    internal fun isNear(r: Rect): Boolean = abs(r.top - (ui.plusRoom?.top ?: return false) - at) <= NEAR_DP * ui.plus.px

    /** Its add ended; without an [id], nothing was added. */
    internal fun over(): Boolean = mine?.let(ui.adds::over) == true

    /** Its task's row on screen; null: not there (yet). */
    internal fun row(): Rect? = id()?.let { ui.rowBounds[it] }

    /** Its row in the root (px), as far as the list is raised for it; null: its spot isn't on screen. */
    internal fun rect(): Rect? = bare()?.let { it.translate(0f, -ui.plusLift()) }

    private fun bare(): Rect? = ui.plusRoom?.rect(ui, this)

    /** How far the list is drawn higher (px), so that the row stays in sight over the card and the keyboard. */
    internal fun lift(bare: Rect? = bare()): Float {
        val own = if (bare == null) 0f else max(0f, bare.bottom + OVER_CARD * ui.plus.px - cover) * raised()
        return if (step < 1f) lerpF(carried, own, step) else own
    }

    /** The add just sent is its task's. */
    internal fun sent() {
        mine = ui.adds.latest
    }

    /** Its task is being added: its row takes the place once it's there ([PlaceGives]). */
    internal fun add() {
        leaving = true
        landed = false
        lands()
    }

    /** The same with the card staying open for the next one (Shift+Enter): its add was just sent. */
    internal fun addNext() {
        sent()
        landed = true
        lands()
    }

    private fun lands() {
        face = true
        if (had == null) had = ui.rowBounds.keys.toSet()
        ui.landing = this
        if (ui.place === this) ui.place = null
    }

    /** Nothing is added: the gap closes. */
    internal fun cancel() {
        open = false
        leaving = true
        if (ui.landing !== this) return
        // (Not sent after all: its row goes with the gap.)
        ui.landing = null
        ui.place = this
    }

    /** The gap closes onto the task's row, or onto nothing. */
    internal fun close() {
        open = false
    }

    internal val width get() = ui.plus.width

    /** The card is through: the + [grows] in its corner, or is just there again, where the card went. */
    internal fun back(grows: Boolean) {
        ui.plusGrows = grows
    }

    /** The card is gone from the screen, however it went. */
    internal fun gone() {
        // (The card went at once, not back to its place: the list sinks back without it.)
        if ((ui.place ?: ui.landing) === this) ui.sinking = ui.plusLift()
        raised = { 0f }
        landed = true
        leaving = true
        after?.flying = false
        if (ui.place === this) ui.place = null
    }

    /** The place right below the task [id] added here, for the next one (Shift+Enter). */
    internal fun next(id: String): PlusPlace {
        known = id
        val now = lift()
        val beside = Beside(id, before = false, group = (spot as? PlusSpot.Next)?.beside?.group)
        return PlusPlace(ui, PlusDrop(PlusSpot.Next(beside), notes = drop.notes, tasks = drop.tasks), home, home).also {
            it.face = true
            it.cover = cover
            it.raised = { 1f }
            it.carried = now
            it.step = 0f
            it.after = this
            flying = true
        }
    }
}

/** How far the page's list is drawn higher for the place a card stands for (px). */
internal fun Chrome.plusLift(): Float = max((place ?: landing)?.lift() ?: 0f, sinking)

/** The + is in the card (or its place): the button isn't drawn. */
internal val Chrome.plusAway: Boolean get() = card?.origin is CardOrigin.Spot

/** The card on screen, but for one already on its way out to its place in the list: the bar comes back under that one. */
internal val Chrome.cardStands: Boolean get() = card != null && (card?.origin as? CardOrigin.Spot)?.place?.leaving != true

/** The place of the task being added ([Chrome.landing]) goes over to its own row: the gap closes onto it, it takes over lit, and the light fades. */
@Composable
internal fun PlaceGives(ui: Chrome, room: PlusRoom) {
    val motion = LocalMotion.current
    val place = ui.landing
    LaunchedEffect(ui, room, place) {
        if (place == null) return@LaunchedEffect
        try {
            // (Its card still open, that one waits for the add as well, and closes when it gives up.)
            // (And its row stays under the place's until the next card's title has somewhere to go.)
            withTimeoutOrNull(if (place.leaving) KNOWN_WAIT_MS else ADD_AGAIN_WAIT_MS) { while ((if (place.leaving) place.id() else place.told()) == null && !place.over()) withFrameNanos {} }
            val shown = place.id() != null && withTimeoutOrNull(ROW_WAIT_MS) {
                while (place.row() == null) withFrameNanos {}
                true
            } == true
            // (On the card's way there or after it: what follows waits for both.)
            place.close()
            snapshotFlow { room.shareAt(place) == 0f && place.landed }.first { it }
            val id = place.id()
            if (!shown || id == null) return@LaunchedEffect
            val now = System.nanoTime()
            ui.flashLit = now
            ui.flash = id to now
            // (Lit before it's seen.)
            repeat(2) { withFrameNanos {} }
            animate(0f, 1f, animationSpec = motion.tween(EnsydoTokens.duration.fade)) { t, _ -> place.given = t }
        } finally {
            if (ui.landing === place) ui.landing = null
        }
    }
}

/** The rows that stand in for a new task: the open card's, and the one whose task is on its way into the list. */
// @feature:tasks.add-drag-plus
@Composable
internal fun PlaceRows(ui: Chrome, room: PlusRoom) {
    for (p in listOfNotNull(ui.place, ui.landing)) key(p) { PlaceRow(ui, room, p) }
}

@Composable
private fun PlaceRow(ui: Chrome, room: PlusRoom, place: PlusPlace) {
    val c = LocalColors.current
    val lit = c.plusLit.compositeOver(c.background)
    SideEffect { place.lit = lit }
    // What was under the finger goes as the + comes.
    val was = remember { Animatable(if (place.face) 0f else 1f) }
    val out = LocalMotion.current.tween<Float>(EnsydoTokens.duration.fade)
    LaunchedEffect(Unit) { was.animateTo(0f, out) }
    Box(
        Modifier
            .layout { measurable, cons ->
                val r = place.rect()?.translate(-room.left, -room.top)
                val p = measurable.measure(Constraints.fixed((r?.width ?: 0f).roundToInt(), (r?.height ?: 0f).roundToInt()))
                layout(cons.maxWidth, 0) { if (r != null) p.place(r.left.roundToInt(), r.top.roundToInt()) }
            }
            // (Nothing for TalkBack: the task's own row says it once it's there.)
            .clearAndSetSemantics { testTag = "plus-place" },
    ) {
        if (was.value > 0f) PlusKinds(place.drop, Modifier.fillMaxSize().graphicsLayer { alpha = was.value * room.shareAt(place) })
        Row(
            Modifier
                .fillMaxSize()
                .graphicsLayer { alpha = if (!place.face) 0f else if (place.row() != null) 1f else closing(room.shareAt(place)) }
                .graphicsLayer { alpha = 1f - place.given }
                .background(lit, RoundedCornerShape(EnsydoTokens.radius.row))
                .padding(horizontal = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.width(30.dp)) { if (place.note) NoteMark(priority = 0) else TaskBox(filled = false, priority = 0) }
            val blank = place.title.isBlank()
            val none = stringResource(if (place.note) R.string.new_note else R.string.new_task)
            Txt(
                if (blank) none else place.title,
                Type.rowTitle,
                if (blank) c.mutedForeground else c.foreground,
                Modifier.graphicsLayer { alpha = if (place.flying) 0f else 1f },
            )
        }
    }
}

/** How clearly the row in a gap shows that closes onto nothing, [share] of it open: gone before the rows below are over it. */
private fun closing(share: Float) = (2f * share - 1f).coerceIn(0f, 1f)

/** What + would add at [drop]: New task's and New note's spots side by side, the one under the finger lit. */
@Composable
internal fun PlusKinds(drop: PlusDrop, modifier: Modifier) {
    val c = LocalColors.current
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        val kinds = listOfNotNull(false.takeIf { drop.tasks || !drop.notes }, true.takeIf { drop.notes })
        for (isNote in kinds) {
            val lit = drop.note == isNote
            val ink = if (lit) c.foreground else c.mutedForeground
            Row(
                Modifier
                    .weight(if (kinds.size == 1) 1f else if (isNote) 1f - TASK_SHARE else TASK_SHARE)
                    .fillMaxHeight()
                    .background(if (lit) c.plusLit else c.fillQuiet, RoundedCornerShape(EnsydoTokens.radius.row))
                    .padding(horizontal = 8.dp)
                    .semantics { selected = lit }
                    .testTag(if (isNote) "add-drop-note" else "add-drop-task"),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.width(30.dp)) {
                    if (isNote) NoteMark(priority = 0) else TaskBox(filled = false, priority = 0)
                }
                Txt(stringResource(if (isNote) R.string.add_kind_note else R.string.new_task), Type.rowTitle, ink)
            }
        }
    }
}
