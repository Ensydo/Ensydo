package com.ensydo.nativeapp.guide

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.Dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.settings.LocalSynced
import com.ensydo.nativeapp.tips.Tips
import com.ensydo.nativeapp.ui.Button
import com.ensydo.nativeapp.ui.TextButton
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.withContext
import org.json.JSONException
import org.json.JSONObject

/** Offers are looked for this long after the start, or after another list came up (the web's first look). */
private const val FIRST_MS = 5000L

/** An offer waits for a screen nobody touched this long (`CALM_MS`). */
private const val CALM_MS = 2500L

/** Something over the page this long puts the offer away; what it points at gone, sooner. */
private const val COVERED_MS = 3000L
private const val GONE_MS = 500L

/** What the guide offers in the first week, as the core names them (crates/ensydo-core/src/screens/offers.rs `OfferId`). */
enum class OfferKind(val id: String, internal val anchor: String) {
    Calendar("calendar", Guide.BROWSE), Routine("routine", Guide.ROW), Board("board", Guide.VIEW), Lists("lists", Guide.BROWSE);

    /** Its key among the tips seen. */
    val tip: String get() = "offer-$id"
}

/** The offer due (the core's `Offer`); [taskId]: the task to make a routine. */
@Immutable
data class Offer(val kind: OfferKind, val taskId: String? = null)

/** What the core's offers screen says: whether one may still come ([left]), and the one due. */
@Immutable
data class OffersScreen(val left: Boolean, val offer: Offer?) {
    companion object {
        /** Null: another screen's (still loading). An offer this version doesn't know: none. */
        fun parse(json: JSONObject): OffersScreen? = try {
            if (json.optString("screen") != "offers") {
                null
            } else {
                OffersScreen(
                    json.optBoolean("left"),
                    json.optJSONObject("offer")?.let { o ->
                        OfferKind.entries.firstOrNull { it.id == o.getString("id") }?.let { Offer(it, o.optString("taskId").ifEmpty { null }) }
                    },
                )
            }
        } catch (e: JSONException) {
            null
        }
    }
}

/**
 * The guide's offers in the first week (the web's `guide.svelte.ts` `offer`): the core says which
 * is due and whether a bubble may show now ([Tips.allowed]: one a day, tips and offers together);
 * [OfferHost] shows it on a calm screen. Answered, it never comes again; put away by a touch
 * elsewhere, it may another day.
 */
object Offers {
    /** The one due, waiting for a calm screen. */
    internal var due by mutableStateOf<Offer?>(null)

    /** The one on screen. */
    var current by mutableStateOf<Offer?>(null)
        private set

    /** Touches while one waits: each starts the wait again. */
    internal var touches by mutableIntStateOf(0)
        private set

    internal var bubble: Rect? = null

    internal fun show(o: Offer) {
        current = o
        Tips.event("shown", o.kind.tip)
    }

    /** Taken, or No thanks. */
    fun answered() {
        val o = current ?: return
        current = null
        due = null
        Tips.event("learned", o.kind.tip)
    }

    /** Put away without an answer. */
    fun dismissed() {
        current = null
    }

    /** A touch at [at] (root), before what's under it: anywhere but the bubble and what it points at puts it away. */
    internal fun touched(at: Offset) {
        val o = current
        if (o == null) {
            if (due != null) touches++
            return
        }
        if (bubble?.contains(at) != true && Guide.at(o.kind.anchor)?.contains(at) != true) dismissed()
    }

    /** Whether what [key] marks (a row's with its task's [id]) is wanted now. */
    internal fun watching(key: String, id: String?): Boolean {
        val o = current ?: due ?: return false
        return key == o.kind.anchor && (id == null || id == o.taskId)
    }

    internal fun clear() {
        due = null
        current = null
        bubble = null
    }
}

/** Follows the core's offers screen for the [list] shown (none: another page) into [Offers.due], until none is left. */
@Composable
private fun FollowOffers(screens: ScreenSource, ready: Boolean, list: String?, board: Boolean) {
    val synced = LocalSynced.current
    val on = ready && Guide.loaded && !Guide.running && synced.tips
    // (Asked again once the guide was gone through again, or the tips were set to show again.)
    var left by remember(on, synced.tipsSeen) { mutableStateOf(true) }
    LaunchedEffect(screens, on, left, list, board) {
        Offers.due = null
        if (!on || !left) return@LaunchedEffect
        delay(FIRST_MS)
        val key = JSONObject().put("screen", "offers").apply { if (list != null) put("list", list) }.put("board", board).toString()
        val changes = MutableStateFlow(0L)
        val watch = screens.watch(key) { changes.value++ }
        try {
            changes.mapNotNull { withContext(Dispatchers.Default) { screens.read(key)?.let { OffersScreen.parse(JSONObject(it)) } } }
                .onEach { Offers.due = it.offer }
                .first { !it.left }
        } finally {
            watch.close()
        }
        left = false
    }
}

/**
 * The offers' bubble, in the guide's look, over the whole app. [busy]: something else is over the
 * page. [list]: the list shown, [board]: as a board (read here, so only this draws again as they change). [barTop]: above the bar, where a row can be seen.
 */
// @feature:onboarding.guide
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun OfferHost(
    screens: ScreenSource,
    ready: Boolean,
    busy: Boolean,
    list: () -> String?,
    board: () -> Boolean,
    barTop: Dp,
    onCalendar: () -> Unit,
    onRoutine: (String) -> Unit,
    onBoard: () -> Unit,
) {
    FollowOffers(screens, ready, list(), board())
    var window by remember { mutableStateOf<Rect?>(null) }
    Box(Modifier.fillMaxSize().onGloballyPositioned { window = it.boundsInRoot() }) {
        val all = window ?: return@Box
        val room = guideRoom(all)
        val rowsEnd = all.bottom - with(LocalDensity.current) { barTop.toPx() }
        // What the offer points at is wholly in sight: a row above the bar.
        val there by remember(room, rowsEnd) {
            derivedStateOf {
                val o = Offers.current ?: Offers.due
                val r = Guide.at(o?.kind?.anchor)
                r != null && r.left >= room.left && r.right <= room.right && r.top >= room.top && r.bottom <= if (o?.kind == OfferKind.Routine) rowsEnd else room.bottom
            }
        }
        val shown = Offers.current
        val waits = Offers.due.takeIf { shown == null && there && !busy && Tips.allowed && Tips.current == null }
        LaunchedEffect(waits, Offers.touches) {
            if (waits == null) return@LaunchedEffect
            delay(CALM_MS)
            Offers.show(waits)
        }
        LaunchedEffect(shown, there, busy) {
            if (shown == null || there && !busy) return@LaunchedEffect
            delay(if (busy) COVERED_MS else GONE_MS)
            Offers.dismissed()
        }
        if (shown == null || busy || !there) return@Box
        AccentBubble(Guide.at(shown.kind.anchor), below = false, offerText(shown.kind), room, "offer", { Offers.bubble = it }) {
            FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End, verticalArrangement = Arrangement.Center) {
                val only = shown.kind == OfferKind.Calendar || shown.kind == OfferKind.Lists
                TextButton(onClick = Offers::answered, modifier = Modifier.testTag("offer-no").align(Alignment.CenterVertically), colors = quietOnAccent()) {
                    Text(stringResource(if (only) R.string.tip_got_it else R.string.offer_no))
                }
                val go = when (shown.kind) {
                    OfferKind.Calendar -> R.string.offer_calendar_go
                    OfferKind.Routine -> R.string.offer_routine_go
                    OfferKind.Board -> R.string.offer_board_go
                    OfferKind.Lists -> null
                }
                if (go != null) {
                    Button(
                        onClick = {
                            Offers.answered()
                            when (shown.kind) {
                                OfferKind.Calendar -> onCalendar()
                                OfferKind.Routine -> shown.taskId?.let(onRoutine)
                                OfferKind.Board -> onBoard()
                                OfferKind.Lists -> {}
                            }
                        },
                        modifier = Modifier.testTag("offer-go"),
                        colors = invertedOnAccent(),
                    ) { Text(stringResource(go)) }
                }
            }
        }
    }
}

@Composable
private fun offerText(kind: OfferKind): String = stringResource(
    when (kind) {
        OfferKind.Calendar -> R.string.offer_calendar
        OfferKind.Routine -> R.string.offer_routine
        OfferKind.Board -> R.string.offer_board
        OfferKind.Lists -> R.string.offer_lists
    },
)
