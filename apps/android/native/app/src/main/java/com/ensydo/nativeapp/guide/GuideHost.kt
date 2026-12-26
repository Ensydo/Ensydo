package com.ensydo.nativeapp.guide

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.ClipOp
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.toSize
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.ui.Button
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.tokens.Radii
import kotlin.math.roundToInt
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.withContext
import org.json.JSONObject

/** What it points at has to keep still this long first (the web's `SETTLE`). */
private const val SETTLE_MS = 450L

/** Between one step's bubble and the next's (`BEAT_GAP`), and after the task was ticked off (`AFTER_TICK`), so its tick is seen. */
private const val GAP_MS = 700L
private const val AFTER_TICK_MS = 1400L

/** A press on what the bubble points at that led nowhere: it's back after this (`PRESSED`). */
private const val PRESSED_MS = 1200L

/** Typing that rests this long has paused (`PAUSE`). */
private const val PAUSE_MS = 600L

/** What the step points at gone this long: say where it is (`AWAY`), then the words alone (`LOST`). */
private const val AWAY_MS = 1200L
private const val LOST_MS = 6000L

/** Before a first task from elsewhere stops the guide: one just added here moves it on first. */
private const val ELSEWHERE_MS = 2000L

/** Follows the core's guide screen: the task it's about, and what the data says happened. */
@Composable
private fun rememberGuideTask(screens: ScreenSource, ready: Boolean): GuideTask? {
    val state = Guide.state
    val loaded = Guide.loaded
    var task by remember { mutableStateOf<GuideTask?>(null) }
    LaunchedEffect(screens, state?.json, loaded, ready) {
        if (!loaded) return@LaunchedEffect
        val key = JSONObject().put("screen", "guide").apply { if (state != null) put("state", JSONObject(state.json)) }.put("ready", ready).toString()
        val changes = MutableStateFlow(0L)
        val watch = screens.watch(key) { changes.value++ }
        try {
            changes.collectLatest {
                val model = withContext(Dispatchers.Default) { screens.read(key)?.let { GuideScreen.parse(JSONObject(it)) } } ?: return@collectLatest
                task = model.task
                when {
                    model.begin -> Guide.begin()
                    model.over && state != null -> Guide.load()
                    model.next != null && state != null -> {
                        if (model.next.optString("type") == "elsewhere") delay(ELSEWHERE_MS)
                        Guide.data(model.next)
                    }
                }
            }
        } finally {
            watch.close()
        }
    }
    return task?.takeIf { it.id == state?.taskId }
}

/** The new task's text as the guide talks about it: what its date is ([kindOf], the core's quick add), and typing's pauses. */
@Composable
private fun rememberDraft(kindOf: suspend (String) -> GuideDraft.Typed): GuideDraft? {
    val kinds by rememberUpdatedState(kindOf)
    var kind by remember { mutableStateOf(GuideDraft.Typed.Undated) }
    var settled by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) {
        snapshotFlow { Guide.draft }.collectLatest { text ->
            if (text.isNullOrBlank()) {
                settled = null
                return@collectLatest
            }
            kind = kinds(text)
            if (text != Guide.given) delay(PAUSE_MS)
            settled = text
        }
    }
    // (What the bubble goes by, not the text: a key that changes none of it composes nothing.)
    val draft by remember { derivedStateOf { Guide.draft?.let { GuideDraft(it.isBlank(), kind, paused = it == settled) } } }
    return draft
}

/**
 * The guide's bubble (the web's GuideBubble.svelte), over the whole app: at what the step asks
 * for, once it's in sight and still, gone as soon as it's done. [facts] says what's on screen;
 * [ready]: this device has the account's data. [barTop]: above the bar and its +, where a row can
 * be seen. Got it, Not yet and Skip are the core's; [onShow] opens the task's list,
 * [onCloseBrowse] ends the look at Browse.
 */
// @feature:onboarding.guide
@Composable
fun GuideHost(
    screens: ScreenSource,
    ready: Boolean,
    facts: GuideFacts,
    barTop: Dp,
    kindOf: suspend (String) -> GuideDraft.Typed,
    onShow: (GuideTask) -> Unit,
    onCloseBrowse: () -> Unit,
) {
    val task = rememberGuideTask(screens, ready)
    val state = Guide.state
    val draft = rememberDraft(kindOf)
    var window by remember { mutableStateOf<Rect?>(null) }
    Box(Modifier.fillMaxSize().onGloballyPositioned { window = it.boundsInRoot() }) {
        val all = window
        if (state == null || all == null) return@Box
        val density = LocalDensity.current
        val room = guideRoom(all)
        val sees = room.copy(top = all.top)
        val rowsEnd = all.bottom - with(density) { barTop.toPx() }
        val inSight = (KEYS + listOfNotNull(task?.let { Guide.slot(it.place) })).filterTo(HashSet()) { key ->
            val r = Guide.at(key) ?: return@filterTo false
            r.left >= sees.left && r.right <= sees.right && r.top >= sees.top && r.bottom <= if (key == Guide.ROW || key == Guide.CHECK) minOf(rowsEnd, sees.bottom) else sees.bottom
        }
        val now = facts.copy(welcomed = Guide.welcomed, task = task, draft = draft, inSight = inSight)
        // Out of sight, counted from when it could first have been seen.
        val lost = guideBubble(state, now) == null && !now.covered
        var missing by remember { mutableStateOf(Missing.No) }
        LaunchedEffect(state.json, now.card, now.browse, now.covered, now.list, lost) {
            missing = Missing.No
            if (!lost) return@LaunchedEffect
            delay(AWAY_MS)
            missing = Missing.Away
            delay(LOST_MS - AWAY_MS)
            missing = Missing.Lost
        }
        val want = guideBubble(state, now.copy(missing = missing))
        Shows(state, want)
        val shown = Guide.shown
        if (shown != null) {
            Bubble(shown, task, draft, state.beat, room, onShow = { task?.let(onShow) }, onCloseBrowse)
        }
    }
}

private val KEYS = listOf(Guide.PLUS, Guide.TITLE, Guide.WHEN, Guide.MORE, Guide.ROW, Guide.CHECK, Guide.BROWSE, Guide.ROUTINES, Guide.CALENDAR, Guide.slot("habits"), Guide.slot("calendar"))

/** Puts [want] up once what it points at keeps still, a moment after the step before; its words then change with it. */
@Composable
private fun Shows(state: GuideState, want: GuideBubble?) {
    val wanted by rememberUpdatedState(want)
    // The step whose bubble was up last.
    var last by remember { mutableStateOf<Beat?>(null) }
    val beat = state.beat
    LaunchedEffect(want?.key, Guide.pressed) {
        val key = want?.key
        val pressed = Guide.pressed
        if (key == null) {
            Guide.show(null)
            return@LaunchedEffect
        }
        if (pressed != null) {
            if (pressed == key) {
                Guide.show(null)
                delay(PRESSED_MS)
            }
            Guide.pressed = null
            return@LaunchedEffect
        }
        if (Guide.shown?.family == want.family) return@LaunchedEffect Guide.show(wanted)
        Guide.show(null)
        if (last != null && last != beat) delay(if (beat == Beat.Routines) AFTER_TICK_MS else GAP_MS)
        while (true) {
            val at = Guide.at(want.anchor)
            delay(SETTLE_MS)
            if (Guide.at(want.anchor) == at) break
        }
        last = beat
        Guide.show(wanted)
    }
    // The same bubble with other words (a date typed): at once.
    LaunchedEffect(want) { if (want != null && Guide.shown?.key == want.key) Guide.show(want) }
}

/** The page dimmed around what the bubble points at, until the first touch; it takes no touches itself. */
@Composable
fun GuideDim() {
    val b = Guide.shown?.takeIf { it.dims && Guide.undimmed != it.key } ?: return
    val at = Guide.at(b.anchor) ?: return
    val scrim = LocalColors.current.sheetScrim
    val density = LocalDensity.current
    val out = with(density) { 6.dp.toPx() }
    val round = with(density) { (Radii.radiusControl + 6.dp).toPx() }
    var origin by remember { mutableStateOf(Offset.Zero) }
    Canvas(Modifier.fillMaxSize().onGloballyPositioned { origin = it.boundsInRoot().topLeft }.testTag("guide-dim")) {
        val hole = Path().apply { addRoundRect(RoundRect(at.translate(-origin.x, -origin.y).inflate(out), CornerRadius(minOf(round, at.height / 2f + out)))) }
        clipPath(hole, ClipOp.Difference) { drawRect(scrim) }
    }
}

/** Where the bubble goes in [window]: [below] or above [anchor], whichever is asked and has room; clear of the undo [toast]. */
internal data class GuidePlace(val left: Float, val top: Float, val arrow: Float?, val under: Boolean)

internal fun placeGuide(anchor: Rect?, w: Float, h: Float, window: Rect, margin: Float, gap: Float, below: Boolean, toast: Rect?): GuidePlace {
    val maxLeft = (window.right - w - margin).coerceAtLeast(window.left + margin)
    fun clear(p: GuidePlace): GuidePlace =
        if (toast != null && p.left < toast.right && p.left + w > toast.left && p.top < toast.bottom && p.top + h > toast.top) {
            p.copy(top = toast.top - gap - h, arrow = null)
        } else {
            p
        }
    if (anchor == null) return clear(GuidePlace(((window.left + window.right - w) / 2f).coerceIn(window.left + margin, maxLeft), window.top + window.height * 0.7f - h / 2f, null, false))
    val left = (anchor.center.x - w / 2f).coerceIn(window.left + margin, maxLeft)
    val fitsUnder = anchor.bottom + gap + h + margin <= window.bottom
    val fitsOver = anchor.top - gap - h >= window.top + margin
    val under = if (below) fitsUnder || !fitsOver else !fitsOver
    // Never past the window: its buttons are at its end (large letters, the keyboard open).
    val top = (if (under) anchor.bottom + gap else anchor.top - gap - h).coerceAtMost((window.bottom - margin - h).coerceAtLeast(window.top + margin)).coerceAtLeast(window.top + margin)
    return clear(GuidePlace(left, top, (anchor.center.x - left).coerceIn(12f, (w - 12f).coerceAtLeast(12f)), under))
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Bubble(b: GuideBubble, task: GuideTask?, draft: GuideDraft?, beat: Beat, window: Rect, onShow: () -> Unit, onCloseBrowse: () -> Unit) {
    val c = LocalColors.current
    val at = Guide.at(b.anchor)
    // What it points at just went: nothing, until the next look says what now.
    if (b.anchor != null && at == null) return
    val inverted = invertedOnAccent()
    AccentBubble(at, b.below, guideText(b, task, draft), window, "guide", { Guide.bubble = it }) {
        if (b.dates) {
            FlowRow(Modifier.padding(horizontal = 4.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                for ((i, w) in listOf(R.string.guide_try_1, R.string.guide_try_2, R.string.guide_try_3).withIndex()) {
                    val word = stringResource(w)
                    Button(onClick = { Guide.give(Guide.draft.orEmpty().trimEnd() + " " + word) }, modifier = Modifier.testTag("guide-try-$i"), colors = inverted) { Text(word) }
                }
            }
        }
        val progress = @Composable { m: Modifier -> Txt(stringResource(R.string.start_progress, beat.ordinal + 1, Beat.entries.size), Type.xs, c.onPrimary.copy(alpha = 0.75f), Modifier.padding(start = 8.dp).then(m).testTag("guide-progress")) }
        val buttons = @Composable {
            TextButton(
                onClick = {
                    Guide.skip()
                    onCloseBrowse()
                },
                modifier = Modifier.testTag("guide-skip"),
                colors = quietOnAccent(),
            ) { Text(stringResource(R.string.guide_skip)) }
            if (b.button != GuideButton.None) {
                Button(
                    onClick = {
                        if (b.button == GuideButton.Show) {
                            onShow()
                        } else {
                            Guide.ok()
                            if (beat == Beat.Calendar) onCloseBrowse()
                        }
                    },
                    modifier = Modifier.testTag("guide-ok"),
                    colors = inverted,
                ) {
                    Text(
                        stringResource(
                            when (b.button) {
                                GuideButton.NotYet -> R.string.guide_finish_later
                                GuideButton.Show -> R.string.guide_show
                                else -> R.string.tip_got_it
                            },
                        ),
                    )
                }
            }
        }
        if (LocalDensity.current.fontScale > 1f) {
            progress(Modifier)
            FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) { buttons() }
        } else {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                progress(Modifier.weight(1f))
                buttons()
            }
        }
    }
}

/** Where a bubble has room in the app's bounds [all]: below the status bar (counted as room, it put the first row's bubble over the bar and the title, VGdZPQAR) and above the keyboard. */
@Composable
internal fun guideRoom(all: Rect): Rect {
    val density = LocalDensity.current
    return Rect(all.left, maxOf(all.top, WindowInsets.statusBars.getTop(density).toFloat()), all.right, all.bottom - WindowInsets.ime.getBottom(density))
}

/** A bubble's quiet button, on the accent. */
@Composable
internal fun quietOnAccent() = ButtonDefaults.textButtonColors(contentColor = LocalColors.current.onPrimary.copy(alpha = 0.85f))

/** A bubble's main button, the accent the other way round. */
@Composable
internal fun invertedOnAccent() = ButtonDefaults.buttonColors(containerColor = LocalColors.current.onPrimary, contentColor = LocalColors.current.primary)

/** The guide's and the offers' bubble: [text] in the accent, pointing [at] what it's about (null: low in the middle), with its buttons in [content]. [onPlaced]: where it is (root). */
@Composable
internal fun AccentBubble(at: Rect?, below: Boolean, text: String, window: Rect, tag: String, onPlaced: (Rect) -> Unit, content: @Composable () -> Unit) {
    val c = LocalColors.current
    val density = LocalDensity.current
    var measured by remember { mutableStateOf<Size?>(null) }
    val margin = with(density) { 12.dp.toPx() }
    val gap = with(density) { 10.dp.toPx() }
    val half = with(density) { 6.dp.toPx() }
    val placed = measured?.let { s -> placeGuide(at, s.width, s.height, window, margin, gap, below, Guide.toast) }
    if (placed?.arrow != null) {
        val y = if (placed.under) placed.top - half else placed.top + measured!!.height - half
        Box(
            Modifier
                .offset { IntOffset((placed.left + placed.arrow - half).roundToInt(), y.roundToInt()) }
                .size(12.dp)
                .rotate(45f)
                .background(c.primary, RoundedCornerShape(2.dp)),
        )
    }
    Column(
        Modifier
            .offset { placed?.let { IntOffset(it.left.roundToInt(), it.top.roundToInt()) } ?: IntOffset(0, -100_000) }
            .widthIn(max = 272.dp)
            .heightIn(max = with(density) { (window.height - 2 * margin).coerceAtLeast(0f).toDp() })
            .onGloballyPositioned {
                measured = it.size.toSize()
                onPlaced(it.boundsInRoot())
            }
            .background(c.primary, RoundedCornerShape(Radii.radiusXl))
            .testTag(tag)
            .semantics { liveRegion = LiveRegionMode.Polite }
            .verticalScroll(rememberScrollState())
            .padding(6.dp),
    ) {
        Txt(text, Type.row, c.onPrimary, Modifier.padding(horizontal = 8.dp, vertical = 6.dp).testTag("$tag-text"), maxLines = Int.MAX_VALUE)
        content()
    }
}

@Composable
internal fun guideText(b: GuideBubble, task: GuideTask?, draft: GuideDraft?): String {
    val typed = when (draft?.kind?.takeIf { !draft.blank }) {
        null -> stringResource(R.string.guide_add_typing)
        GuideDraft.Typed.Undated -> stringResource(R.string.guide_typed_undated)
        GuideDraft.Typed.Dated -> stringResource(R.string.guide_typed_dated)
        GuideDraft.Typed.Repeats -> stringResource(R.string.guide_typed_repeats)
    }
    val list = task?.let { it.listName ?: stringResource(R.string.list_inbox) }.orEmpty().ifEmpty { stringResource(R.string.untitled) }
    return when (b.text) {
        GuideText.Welcome -> stringResource(R.string.guide_welcome)
        GuideText.Add -> stringResource(R.string.guide_add)
        GuideText.Typing -> typed
        GuideText.Save -> typed + " " + stringResource(R.string.guide_save_beside)
        GuideText.OpenIt -> stringResource(R.string.guide_open)
        GuideText.When -> stringResource(R.string.guide_when)
        GuideText.WhenUndated -> stringResource(R.string.guide_when_undated)
        GuideText.More -> stringResource(R.string.guide_more)
        GuideText.Finish -> stringResource(R.string.guide_finish)
        GuideText.FinishRepeat -> stringResource(R.string.guide_finish_repeat)
        GuideText.Routines -> stringResource(R.string.guide_routines)
        GuideText.Calendar -> stringResource(R.string.guide_calendar)
        GuideText.Browse -> stringResource(R.string.guide_browse)
        GuideText.Where -> stringResource(R.string.guide_where_tap, list)
        GuideText.Lost -> stringResource(R.string.guide_lost, list)
    }
}
