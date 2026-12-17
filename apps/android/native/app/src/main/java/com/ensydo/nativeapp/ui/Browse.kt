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
import androidx.compose.ui.res.stringResource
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
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.settings.LocalSynced
import com.ensydo.nativeapp.screens.view.viewHead
import com.ensydo.nativeapp.ui.lucide.Archive
import com.ensydo.nativeapp.ui.lucide.CalendarCheck
import com.ensydo.nativeapp.ui.lucide.CalendarDays
import com.ensydo.nativeapp.ui.lucide.CalendarRange
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.lucide.ListFilter
import com.ensydo.nativeapp.ui.lucide.Plus
import com.ensydo.nativeapp.ui.lucide.Trash2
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
    /** The saved filter whose page shows (none of the lists is current then). */
    openFilter: String? = null,
    onOpenFilter: (String) -> Unit = {},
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
            val browse = state.browse
            // The list page shows the open list: the Inbox, or the one picked here.
            val open = if (place == Place.Inbox && !calendar && bin == null && openArea == null && view == null && openFilter == null) state.spaceId else null
            val inboxOpen = open != null && (open == state.inboxId || open == state.session?.userId)
            // The calendar, as the web's phone has it among Browse's tools.
            // @feature:calendar.views
            BrowseRow(
                ui,
                "tool:calendar",
                stringResource(R.string.tool_calendar),
                { mono -> GlyphMark(ListGlyph.Lucide(LucidePaths.CalendarDays), mono ?: c.foreground) },
                0,
                calendar,
                onClick = onOpenCalendar,
            )
            BrowseRow(
                ui,
                "place:inbox",
                "Inbox",
                { mono -> ListMark(inbox = true, color = null, mono = mono) },
                browse?.inbox?.late ?: 0,
                inboxOpen,
                today = browse?.inbox?.today ?: 0,
            ) {
                onOpenInbox()
            }
            // The smart views under the Inbox, as the web's sidebar block: Today and Upcoming with
            // the core's numbers, then Anytime and Someday; their icons grey, as the web's Browse
            // has them (SidebarColumn's `grey`: only the drawer colours them).
            // @feature:views.sidebar
            for (smart in browse?.smart.orEmpty()) {
                val p = when (smart.view) {
                    "today" -> Place.Today
                    "upcoming" -> Place.Upcoming
                    else -> null
                } ?: continue
                val today = p == Place.Today
                BrowseRow(
                    ui,
                    "place:${smart.view}",
                    stringResource(if (today) R.string.view_today else R.string.view_upcoming),
                    { mono -> GlyphMark(ListGlyph.Lucide(if (today) LucidePaths.CalendarCheck else LucidePaths.CalendarRange), mono ?: c.mutedForeground) },
                    smart.late,
                    place == p,
                    today = smart.today,
                ) { onOpenPlace(p) }
            }
            // @feature:views.anytime
            // @feature:views.someday
            for (kind in Route.ViewKind.entries) {
                val head = viewHead(kind)
                BrowseRow(
                    ui,
                    "place:${kind.key}",
                    head.title,
                    { mono -> GlyphMark(ListGlyph.Lucide(head.icon), mono ?: c.mutedForeground) },
                    0,
                    view?.kind == kind,
                ) { onOpenView(Route.View(kind)) }
            }
            // The saved filters, as the web's sidebar lists them (a page each, with its description).
            // @feature:notes.list-description
            for (f in browse?.filters.orEmpty()) {
                BrowseRow(
                    ui,
                    "filter:${f.id}",
                    f.name.ifEmpty { stringResource(R.string.untitled) },
                    { mono -> GlyphMark(ListGlyph.Lucide(LucidePaths.ListFilter), mono ?: c.mutedForeground) },
                    0,
                    openFilter == f.id,
                ) { onOpenFilter(f.id) }
            }
            for (area in browse?.areas.orEmpty()) {
                if (area.lists.isEmpty()) continue
                if (browse?.headings == true) {
                    val heading = area.name?.ifEmpty { "Untitled" } ?: if (area.shared) "Shared with you" else "Personal"
                    val id = area.id
                    if (id != null) {
                        // An area's heading opens its page (its lists' tasks); "Shared with you"
                        // and the unnamed "Personal" have none.
                        // @feature:areas.page
                        AreaHeading(heading, current = id == openArea, tag = "area:$id") { onOpenArea(id) }
                    } else {
                        Txt(heading, Type.label, c.mutedForeground, Modifier.padding(start = 14.dp, top = 14.dp, bottom = 4.dp))
                    }
                } else {
                    Spacer(Modifier.height(8.dp))
                }
                for (list in area.lists) {
                    BrowseRow(ui, "list:${list.id}", list.name, { mono -> ListMark(false, list.color, list.icon, mono = mono) }, list.late, open == list.id, today = list.today) {
                        onOpenList(list.id)
                    }
                }
            }
            // New list, as the web's sidebar ends with it.
            // @feature:lists.create
            if (browse != null) {
                Spacer(Modifier.height(8.dp))
                BrowseRow(
                    ui,
                    "tool:new-list",
                    stringResource(R.string.new_list),
                    { mono -> GlyphMark(ListGlyph.Lucide(LucidePaths.Plus), mono ?: c.mutedForeground) },
                    0,
                    false,
                ) {
                    ui.barCard = null
                    ui.sheet = SheetKind.NewList
                }
                // The Archive and the Trash, as the web's tools and nav menu have them.
                // @feature:lists.archive
                // @feature:lists.delete
                for (route in listOf(Route.Archive, Route.Trash)) {
                    val trash = route == Route.Trash
                    val icon = if (trash) LucidePaths.Trash2 else LucidePaths.Archive
                    BrowseRow(
                        ui,
                        if (trash) "tool:trash" else "tool:archive",
                        stringResource(if (trash) R.string.view_trash else R.string.view_archive),
                        { mono -> GlyphMark(ListGlyph.Lucide(icon), mono ?: c.mutedForeground) },
                        0,
                        bin == route,
                        quiet = true,
                    ) { onOpenBin(route) }
                }
            }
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
private fun AreaHeading(name: String, current: Boolean, tag: String, onClick: () -> Unit) {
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
        modifier = Modifier.fillMaxWidth().height(44.dp).pickable(ui.picks, key).testTag(tag ?: key).semantics { selected = current },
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
