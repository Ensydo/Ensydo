package com.ensydo.spike.ui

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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import com.ensydo.spike.Place
import com.ensydo.spike.UiState
import kotlin.math.roundToInt

/**
 * Browse, the card the pill grows into (MobileBrowse): opens at half height, a swipe up takes it
 * tall, then the lists scroll; a swipe down shrinks it back and closes it. Head: the account,
 * notifications, archive, settings; then Today, Upcoming, Inbox and the lists (areas as small
 * headings) with icon, colour and open count; the current place is filled.
 */
@Composable
fun BrowseCard(
    state: UiState,
    ui: Chrome,
    cards: BarCardState,
    onOpen: (Place) -> Unit,
    onAccount: () -> Unit,
    onNewList: () -> Unit,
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
            BrowseHead(state, onAccount)
        }
        Column(
            Modifier
                .weight(1f)
                .fillMaxWidth()
                .nestedScroll(connection)
                .verticalScroll(scroll)
                .padding(bottom = 6.dp),
        ) {
            val place = state.place
            BrowseRow(ui, "place:today", "Today", LucidePaths.CalendarCheck, c.sky, state.todayCount, place == Place.Today) {
                onOpen(Place.Today)
            }
            BrowseRow(ui, "place:upcoming", "Upcoming", LucidePaths.CalendarRange, c.red500, 0, place == Place.Upcoming) {
                onOpen(Place.Upcoming)
            }
            state.inbox?.let { inbox ->
                BrowseRow(ui, "place:inbox", "Inbox", LucidePaths.Inbox, c.info, inbox.openCount.toInt(), place == Place.Inbox) {
                    onOpen(Place.Inbox)
                }
            }
            Spacer(Modifier.height(8.dp))
            val lists = state.lists.filter { !it.inbox && !it.isArea }
            val areas = state.lists.filter { it.isArea }
            lists.filter { l -> l.parent == null || areas.none { it.id == l.parent } }.forEach { l ->
                BrowseRow(
                    ui, "list:${l.id}", l.name, LucidePaths.List,
                    if (l.color == null) c.foreground else c.tint(l.color!!),
                    l.openCount.toInt(), place == Place.Lst(l.id),
                ) { onOpen(Place.Lst(l.id)) }
            }
            areas.forEach { a ->
                Row(
                    Modifier.padding(start = 14.dp, top = 14.dp, bottom = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Ico(LucidePaths.Layers, if (a.color == null) c.mutedForeground else c.tint(a.color!!), 14.dp)
                    Spacer(Modifier.width(6.dp))
                    Txt(a.name, Type.label, c.mutedForeground)
                }
                lists.filter { it.parent == a.id }.forEach { l ->
                    BrowseRow(
                        ui, "list:${l.id}", l.name, LucidePaths.List,
                        if (l.color == null) c.foreground else c.tint(l.color!!),
                        l.openCount.toInt(), place == Place.Lst(l.id),
                    ) { onOpen(Place.Lst(l.id)) }
                }
            }
            Spacer(Modifier.height(8.dp))
            BrowseRow(ui, "add:list", "New list", LucidePaths.Plus, c.mutedForeground, 0, false, quiet = true) { onNewList() }
        }
    }
}

@Composable
private fun BrowseHead(state: UiState, onAccount: () -> Unit) {
    val c = LocalColors.current
    val email = state.account?.email ?: ""
    Row(
        Modifier.fillMaxWidth().height(48.dp).padding(start = 4.dp, end = 0.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(
            Modifier
                .clip(RoundedCornerShape(14.dp))
                .tap(onClick = onAccount)
                .padding(horizontal = 6.dp, vertical = 6.dp),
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
            Spacer(Modifier.width(4.dp))
            Ico(LucidePaths.ChevronDown, c.mutedForeground, 14.dp)
        }
        Spacer(Modifier.weight(1f))
        HeadIcon(LucidePaths.Bell, "Notifications") {}
        HeadIcon(LucidePaths.Archive, "Archive") {}
        HeadIcon(LucidePaths.Settings, "Settings", onAccount)
    }
}

@Composable
private fun HeadIcon(icon: List<String>, label: String, onClick: () -> Unit) {
    val c = LocalColors.current
    PressBox(onClick = onClick, modifier = Modifier.size(40.dp).testTag("browse-$label"), shape = RoundedCornerShape(12.dp)) {
        Ico(icon, c.foreground.copy(alpha = 0.8f), 20.dp)
    }
}

/** One Browse row: 44 dp, radius 14; filled when current; inverted while a sliding finger is on it. */
@Composable
private fun BrowseRow(
    ui: Chrome,
    key: String,
    name: String,
    icon: List<String>,
    tint: Color,
    count: Int,
    current: Boolean,
    quiet: Boolean = false,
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
        modifier = Modifier.fillMaxWidth().height(44.dp).pickable(ui.picks, key),
        shape = RoundedCornerShape(14.dp),
        fill = fill,
        pressed = if (lit) c.foreground else c.accent,
        contentAlignment = Alignment.CenterStart,
    ) {
        Row(Modifier.padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Ico(icon, if (lit) c.background else tint, 20.dp)
            Spacer(Modifier.width(12.dp))
            Txt(name, if (current) Type.rowMedium else Type.row, ink, Modifier.weight(1f))
            if (count > 0) Txt(count.toString(), Type.body, ink.copy(alpha = 0.6f))
        }
    }
}
