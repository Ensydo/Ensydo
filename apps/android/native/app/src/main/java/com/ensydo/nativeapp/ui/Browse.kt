package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.settings.LocalSynced
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import kotlin.math.roundToInt

/**
 * Browse, the card the pill grows into (MobileBrowse): opens at half height, a swipe up takes it
 * tall, then the lists scroll; a swipe down shrinks it back and closes it. Head: the account,
 * notifications, archive, settings; then the Inbox, Today, Upcoming, Anytime, Someday and the lists (areas as small
 * headings) with their icon and colour (ListMark) and open count; the current place is filled.
 */
@Composable
fun BrowseCard(
    state: UiState,
    ui: Chrome,
    cards: BarCardState,
    place: Place,
    onOpenInbox: () -> Unit,
    onOpenList: (String) -> Unit,
    /** The calendar shows (none of the lists is current then). */
    calendar: Boolean = false,
    onOpenCalendar: () -> Unit = {},
    /** The Reminders tool shows (none of the lists is current then). */
    reminders: Boolean = false,
    onOpenReminders: () -> Unit = {},
    /** The Archive or the Trash shows (none of the lists is current then). */
    bin: Route.Bin? = null,
    onOpenBin: (Route.Bin) -> Unit = {},
    /** The area whose page shows (none of the lists is current then). */
    openArea: String? = null,
    /** Opens an area's page (its heading's tap). */
    onOpenArea: (String) -> Unit = {},
    /** Anytime or Someday shows (none of the lists is current then). */
    view: Route.View? = null,
    onOpenPlace: (Place) -> Unit = {},
    onOpenView: (Route.View) -> Unit = {},
) {
    val c = LocalColors.current
    val scroll = rememberScrollState()
    val drag = rememberDraggableState { d -> cards.dragBy(d) }
    // The card moves first (growing to tall, or shrinking when the list is at its top), then the
    // list scrolls; a fling after a card move settles the card instead of flinging the list.
    val connection = remember(cards) {
        object : NestedScrollConnection {
            var moved = false
            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                if (source != NestedScrollSource.UserInput || available.y >= 0f) return Offset.Zero
                val used = cards.dragBy(available.y)
                if (used != 0f) moved = true
                return Offset(0f, used)
            }

            override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
                if (source != NestedScrollSource.UserInput || available.y <= 0f) return Offset.Zero
                val used = cards.dragBy(available.y)
                if (used != 0f) moved = true
                return Offset(0f, used)
            }

            override suspend fun onPreFling(available: Velocity): Velocity {
                if (!moved) return Velocity.Zero
                moved = false
                cards.release(available.y / 1000f)
                return available
            }
        }
    }

    Column(
        Modifier
            .fillMaxWidth()
            .layout { m, cons ->
                val h = cards.browseH.roundToInt().coerceAtLeast(0)
                val p = m.measure(cons.copy(minHeight = h, maxHeight = h))
                layout(p.width, h) { p.place(0, 0) }
            }
            .testTag("browse"),
    ) {
        Column(
            Modifier
                .fillMaxWidth()
                .draggable(drag, Orientation.Vertical, onDragStopped = { v -> cards.release(v / 1000f) }),
        ) {
            Box(Modifier.fillMaxWidth().height(14.dp), contentAlignment = Alignment.Center) {
                Grip(width = 36.dp, color = c.mutedForeground.copy(alpha = 0.35f))
            }
            BrowseHead(state) {
                // The account sheet, over Browse closed (as New list opens).
                ui.barCard = null
                ui.sheet = SheetKind.Account
            }
        }
        Column(
            Modifier
                .weight(1f)
                .fillMaxWidth()
                .nestedScroll(connection)
                .verticalScroll(scroll)
                .padding(bottom = 6.dp),
        ) {
            // Remembered, so the rows' lambdas stay the same until what they use changes.
            val rows = remember(state, ui, place, calendar, reminders, bin, openArea, view, onOpenInbox, onOpenList, onOpenCalendar, onOpenReminders, onOpenBin, onOpenArea, onOpenPlace, onOpenView) {
                BrowseRowsScope(state, ui, place, calendar, reminders, bin, openArea, view, onOpenInbox, onOpenList, onOpenCalendar, onOpenReminders, onOpenBin, onOpenArea, onOpenPlace, onOpenView)
            }
            for (row in browseRows) rows.row()
        }
    }
}

@Composable
private fun BrowseHead(state: UiState, onAccount: () -> Unit) {
    val c = LocalColors.current
    val email = state.session?.email ?: ""
    Row(
        // @feature:account.menu
        Modifier.fillMaxWidth().height(48.dp).tap(enabled = state.session != null, onClick = onAccount)
            .padding(start = 10.dp, end = 10.dp).testTag("account-open"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier.size(28.dp).background(c.primary, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Txt(email.take(1).uppercase().ifEmpty { "?" }, Type.label, c.onPrimary)
        }
        Spacer(Modifier.width(10.dp))
        Txt(email.substringBefore("@").ifEmpty { "Not signed in" }, Type.rowSemibold, c.foreground, Modifier.weight(1f, fill = false))
    }
}

/**
 * An area's heading in Browse: small, as the others, over its lists; a tap opens the area's page,
 * which the chevron says. Filled while that page shows.
 */
@Composable
internal fun AreaHeading(name: String, current: Boolean, tag: String, onClick: () -> Unit) {
    val c = LocalColors.current
    PressBox(
        onClick = onClick,
        modifier = Modifier.fillMaxWidth().padding(top = 6.dp).height(36.dp).testTag(tag),
        shape = RoundedCornerShape(EnsydoTokens.radius.item),
        fill = if (current) c.sidebarAccent else Color.Transparent,
        contentAlignment = Alignment.CenterStart,
    ) {
        Row(Modifier.padding(start = 14.dp, end = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Txt(name, Type.label, if (current) c.foreground else c.mutedForeground, Modifier.weight(1f, fill = false))
            Spacer(Modifier.width(4.dp))
            Ico(LucidePaths.ChevronRight, c.subtleForeground, 14.dp)
        }
    }
}

/**
 * One Browse row: 44 dp, radius 14; filled when current; inverted while a sliding finger is on it.
 * Its numbers are the web's DueCount: the missed ones ([count], red), then Today's ([today], grey).
 */
@Composable
internal fun BrowseRow(
    ui: Chrome,
    key: String,
    name: String,
    mark: @Composable (mono: Color?) -> Unit,
    count: Int,
    current: Boolean,
    quiet: Boolean = false,
    /** Today's number, after the missed one ([count]); grey, as the web's DueCount. */
    today: Int = 0,
    /** A step in (a list under its area, in the place picker). */
    indent: Dp = 0.dp,
    tag: String? = null,
    onClick: () -> Unit,
) {
    val c = LocalColors.current
    val lit = ui.picks.lit == key
    val fill = when {
        lit -> c.foreground
        current -> c.sidebarAccent
        else -> Color.Transparent
    }
    val ink = if (lit) c.background else if (quiet) c.mutedForeground else c.foreground
    PressBox(
        onClick = onClick,
        modifier = Modifier.fillMaxWidth().height(44.dp).pickable(ui.picks, key).then(if (tag != null) Modifier.testTag(tag) else Modifier),
        shape = RoundedCornerShape(EnsydoTokens.radius.item),
        fill = fill,
        pressed = if (lit) c.foreground else c.accent,
        contentAlignment = Alignment.CenterStart,
    ) {
        Row(Modifier.padding(start = 12.dp + indent, end = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            mark(if (lit) c.background else null)
            Spacer(Modifier.width(12.dp))
            Txt(name, if (current) Type.rowMedium else Type.row, ink, Modifier.weight(1f))
            // The web's DueCount: the missed ones in red, then Today's in grey; none when
            // Settings › Sidebar turned the counts off (the synced showCounts).
            // @feature:settings.sidebar-counts
            val counts = LocalSynced.current.showCounts
            if (counts && count > 0) Txt(count.toString(), Type.countLate, if (lit) ink else c.destructive, Modifier.testTag("browse-count"))
            if (counts && count > 0 && today > 0) Spacer(Modifier.width(6.dp))
            if (counts && today > 0) Txt(today.toString(), Type.count, ink.copy(alpha = 0.6f), Modifier.testTag("browse-count-today"))
        }
    }
}
