package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import com.ensydo.nativeapp.screens.invitations.InvitationRows
import com.ensydo.nativeapp.ui.lucide.ArrowUpDown
import com.ensydo.nativeapp.ui.lucide.List
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.core.BrowseArea
import com.ensydo.nativeapp.core.BrowsePlace
import com.ensydo.nativeapp.core.BrowseTiles
import com.ensydo.nativeapp.core.ListProgress
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.view.viewHead
import com.ensydo.nativeapp.ui.lucide.Archive
import com.ensydo.nativeapp.ui.lucide.CircleCheck
import com.ensydo.nativeapp.ui.lucide.FilePen
import com.ensydo.nativeapp.ui.lucide.Repeat
import com.ensydo.nativeapp.ui.lucide.CalendarCheck
import com.ensydo.nativeapp.ui.lucide.CalendarDays
import com.ensydo.nativeapp.ui.lucide.CalendarRange
import com.ensydo.nativeapp.ui.lucide.Layers
import com.ensydo.nativeapp.ui.lucide.ListFilter
import com.ensydo.nativeapp.ui.lucide.Plus
import com.ensydo.nativeapp.ui.lucide.Trash2

/**
 * What Browse's rows draw with ([BrowseCard]'s arguments), and which list is open: the list page
 * shows the open list, the Inbox or the one picked here.
 */
class BrowseRowsScope(
    val state: UiState,
    val ui: Chrome,
    val place: Place,
    val calendar: Boolean,
    /** The Reminders tool shows. */
    val reminders: Boolean,
    val bin: Route.History?,
    val openArea: String?,
    val view: Route.View?,
    val onOpenInbox: () -> Unit,
    val onOpenList: (String) -> Unit,
    val onOpenCalendar: () -> Unit,
    val onOpenReminders: () -> Unit,
    val onOpenBin: (Route.History) -> Unit,
    val onOpenArea: (String) -> Unit,
    val onOpenPlace: (Place) -> Unit,
    val onOpenView: (Route.View) -> Unit,
    /** The areas' ⋯ (an area's heading opens its menu); null: no menus. */
    val areas: AreaMenus? = null,
    /** The saved filter whose page shows (none of the lists is current then). */
    val openFilter: String? = null,
    val onOpenFilter: (String) -> Unit = {},
    /** How far each list is, for its pie; null: no pies. */
    val progress: ListProgress? = null,
    /** What the Routines and Calendar tiles say; null until the core has it. */
    val tiles: BrowseTiles? = null,
    /** The favourite places, which holding a list, an area or a saved filter adds to; null: none. */
    val favourites: BrowseFavourites? = null,
    /** This device kept drafts: History's Drafts shows as a row. */
    val drafts: Boolean = false,
) {
    val browse = state.browse
    val open = if (place == Place.Inbox && !calendar && !reminders && bin == null && openArea == null && view == null && openFilter == null) state.spaceId else null
    val routinesOpen = place == Place.Routines && !calendar && !reminders && bin == null && openArea == null && view == null
    val inboxOpen = open != null && (open == state.inboxId || open == state.session?.userId)
}

/** Some of Browse's rows. */
typealias BrowseRows = @Composable BrowseRowsScope.() -> Unit

/**
 * Browse's rows in its head, under search: the tools, as the desktop sidebar has them under
 * its search (Routines, then the calendar). The Reminders tool is the head's bell.
 * In the new navigation the two are tiles ([tilesRow]).
 */
internal val browseHeadRows: List<BrowseRows> by lazy { listOf(routinesRow, calendarRow) }

/** Browse's rows on the sheet, top to bottom: each feature's rows are one item, defined below; an account's many lists are one each. */
internal fun LazyListScope.browseRows(rows: BrowseRowsScope) {
    for ((n, few) in fewRows.withIndex()) item("few:$n") { rows.few() }
    areaRows(rows)
    item("tools") { rows.toolRows() }
}

/** What stands over the lists. */
private val fewRows: List<BrowseRows> by lazy { listOf({ InvitationRows() }, inboxRow, smartRows, viewRows, filterRows) }

/** Routines. */
private val routinesRow: BrowseRows = {
    val c = LocalColors.current
    // @feature:habits.page
    BrowseRow(
        ui,
        "tool:routines",
        stringResource(R.string.view_habits),
        { mono -> GlyphMark(ListGlyph.Lucide(LucidePaths.Repeat), mono ?: c.foreground) },
        0,
        routinesOpen,
        tag = "browse-routines",
    ) { onOpenPlace(Place.Routines) }
}

/** The calendar. */
private val calendarRow: BrowseRows = {
    val c = LocalColors.current
    // The calendar, as the desktop sidebar has it among the tools.
    // @feature:calendar.views
    BrowseRow(
        ui,
        "tool:calendar",
        stringResource(R.string.tool_calendar),
        { mono -> GlyphMark(ListGlyph.Lucide(LucidePaths.CalendarDays), mono ?: c.foreground) },
        0,
        calendar,
        tag = "browse-calendar",
        onClick = onOpenCalendar,
    )
}

/** The Inbox. */
private val inboxRow: BrowseRows = {
    BrowseRow(
        ui,
        "place:inbox",
        stringResource(R.string.list_inbox),
        { mono -> ListMark(inbox = true, color = null, mono = mono) },
        browse?.inbox?.late ?: 0,
        inboxOpen,
        today = browse?.inbox?.today ?: 0,
    ) {
        onOpenInbox()
    }
}

/** Today and Upcoming. */
private val smartRows: BrowseRows = {
    val c = LocalColors.current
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
}

/** Anytime, Someday and Assigned to me. */
private val viewRows: BrowseRows = {
    val c = LocalColors.current
    // @feature:views.anytime
    // @feature:views.someday
    // Kept out of Browse while it's not settled what to do with them (the web's HIDDEN_VIEWS,
    // K1QQfQmn); each shows while it's the view shown (opened by its link).
    // @feature:views.assigned-to-me
    // Assigned to me also while the core offers it (something is assigned to me), with its late count.
    val notesOn = LocalNotesView.current
    for (kind in Route.ViewKind.entries) {
        val offered = browse?.smart?.firstOrNull { it.view == kind.key }
        // @feature:notes.view
        // @feature:settings.notes-view (Notes while Settings' switch is on, as the web's nav.svelte.ts)
        if (view?.kind != kind && offered == null && !(kind == Route.ViewKind.Notes && notesOn)) continue
        val head = viewHead(kind)
        BrowseRow(
            ui,
            "place:${kind.key}",
            head.title,
            { mono -> GlyphMark(ListGlyph.Lucide(head.icon), mono ?: c.mutedForeground) },
            offered?.late ?: 0,
            view?.kind == kind,
            tag = "place:${kind.key}",
        ) { onOpenView(Route.View(kind)) }
    }
}

/** The saved filters under their heading, as the web's sidebar has them (a page each, with its description). */
private val filterRows: BrowseRows = {
    val c = LocalColors.current
    val filters = browse?.filters.orEmpty()
    // @feature:notes.list-description
    if (filters.isNotEmpty()) {
        Txt(stringResource(R.string.view_filters), Type.label, c.mutedForeground, Modifier.padding(start = 14.dp, top = 14.dp, bottom = 4.dp))
        for (f in filters) {
            FavouriteHold(favourites, "filter:${f.id}") { hold ->
                BrowseRow(
                    ui,
                    "filter:${f.id}",
                    f.name.ifEmpty { stringResource(R.string.untitled) },
                    { mono -> GlyphMark(f.icon ?: ListGlyph.Lucide(LucidePaths.ListFilter), mono ?: c.mutedForeground) },
                    0,
                    openFilter == f.id,
                    tag = "filter:${f.id}",
                    onHold = hold,
                ) { onOpenFilter(f.id) }
            }
        }
    }
}

/** The lists, under their areas' headings. */
private fun LazyListScope.areaRows(rows: BrowseRowsScope) {
    val browse = rows.browse ?: return
    // A gap between the views and the lists (no line: Browse's parts are set apart by space).
    item("lists") { Spacer(Modifier.height(6.dp)) }
    browse.areas.forEachIndexed { n, area ->
        // An area of the user's shows with no lists yet (a new one), for its ⋯.
        if (area.lists.isEmpty() && (area.id == null || !browse.headings)) return@forEachIndexed
        val key = area.id ?: "group:$n"
        item("area:$key", "area") {
            if (browse.headings) rows.areaRow(area) else Spacer(Modifier.height(8.dp))
        }
        items(area.lists, { "list:$key:${it.id}" }, { "list" }) { rows.listRow(it) }
    }
}

/** An area's heading. */
@Composable
private fun BrowseRowsScope.areaRow(area: BrowseArea) {
    val c = LocalColors.current
    val heading = area.name?.ifEmpty { stringResource(R.string.untitled) }
        ?: stringResource(if (area.shared) R.string.area_shared_with_you else R.string.area_default)
    val id = area.id
    if (id != null) {
        // An area's heading opens its page (its lists' tasks), its ⋯ its menu;
        // "Shared with you" and the unnamed "Personal" have neither.
        // @feature:areas.page
        // @feature:areas.manage
        FavouriteHold(favourites, id) { hold ->
            AreaHeading(
                heading,
                id,
                current = id == openArea,
                onOpen = { onOpenArea(id) },
                onMenu = areas?.let { menus ->
                    {
                        ui.barCard = null
                        menus.open = id
                    }
                },
                icon = area.icon,
                color = area.color,
                legacy = area.legacy,
                onHold = hold,
            )
        }
    } else if (area.shared) {
        SharedWithYouHeading(heading)
    } else {
        Txt(heading, Type.rowSemibold, c.foreground, Modifier.padding(start = BrowseEdge.START, top = 14.dp, bottom = 4.dp))
    }
}

/** A list. */
@Composable
private fun BrowseRowsScope.listRow(list: BrowsePlace) {
    val c = LocalColors.current
    // @feature:settings.sidebar-counts
    val percent = progress?.lists?.get(list.id)
    FavouriteHold(favourites, list.id) { hold ->
        BrowseRow(
            ui,
            "list:${list.id}",
            list.name,
            { mono -> ListMark(false, list.color, list.icon, mono = mono) },
            list.late,
            open == list.id,
            today = list.today,
            tag = "list:${list.id}",
            onHold = hold,
            // Its icon starts where its area's name does.
            indent = if (browse?.headings == true) BrowseEdge.STEP else 0.dp,
            end = percent?.let { p -> { mono -> ListPie(p, mono ?: list.color?.let(c::tint) ?: c.mutedForeground) } },
        ) {
            onOpenList(list.id)
        }
    }
}

/** New ▾ (list, area) with Arrange, the Archive and the Trash. */
private val toolRows: BrowseRows = {
    val c = LocalColors.current
    // New ▾ (a list, an area or a saved filter, the web's New menu) and Arrange beside it, as the web's
    // phone Browse ends its lists with them.
    // @feature:lists.create
    // @feature:areas.manage
    // @feature:views.phone-arrange
    if (browse != null) {
        Spacer(Modifier.height(8.dp))
        var newOpen by remember { mutableStateOf(false) }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f)) {
                BrowseRow(
                    ui,
                    "tool:new",
                    stringResource(R.string.sidebar_new),
                    { mono -> GlyphMark(ListGlyph.Lucide(LucidePaths.Plus), mono ?: c.mutedForeground) },
                    0,
                    false,
                    tag = "browse-new",
                ) { newOpen = true }
                DropdownMenu(newOpen, { newOpen = false }) {
                    // The web's order: Area, List, Filter (zmhqYSSn).
                    for ((label, icon, sheet) in listOf(
                        Triple(R.string.new_menu_area, LucidePaths.Layers, SheetKind.NewArea),
                        Triple(R.string.new_menu_list, LucidePaths.List, SheetKind.NewList),
                    )) {
                        DropdownMenuItem(
                            text = { Text(stringResource(label)) },
                            leadingIcon = { Ico(icon, c.mutedForeground, 18.dp) },
                            onClick = {
                                newOpen = false
                                ui.barCard = null
                                ui.sheet = sheet
                            },
                            modifier = Modifier.testTag(if (sheet == SheetKind.NewList) "new-list" else "new-area"),
                        )
                    }
                    // @feature:views.saved-filters
                    DropdownMenuItem(
                        text = { Text(stringResource(R.string.new_menu_filter)) },
                        leadingIcon = { Ico(LucidePaths.ListFilter, c.mutedForeground, 18.dp) },
                        onClick = {
                            newOpen = false
                            ui.barCard = null
                            ui.openFilterEditor(null)
                        },
                        modifier = Modifier.testTag("new-filter"),
                    )
                }
            }
            val arrange = stringResource(R.string.places_arrange)
            IconButton(
                onClick = {
                    ui.barCard = null
                    ui.sheet = SheetKind.Arrange
                },
                modifier = Modifier.testTag("browse-arrange").semantics { contentDescription = arrange },
            ) {
                Ico(LucidePaths.ArrowUpDown, c.mutedForeground, 18.dp)
            }
        }
        // Set apart from New, which belongs to the lists above (MGk4MvrT).
        Spacer(Modifier.height(14.dp))
        // The Archive and the Trash, as the web's tools and nav menu have them.
        // @feature:lists.archive
        // @feature:lists.delete
        // @feature:history.completed
        // @feature:history.drafts (once this device kept some, as the web's tab)
        for (route in listOfNotNull(Route.Drafts.takeIf { drafts }, Route.Completed, Route.Archive, Route.Trash)) {
            val (key, name, icon) = when (route) {
                Route.Drafts -> Triple("tool:drafts", R.string.drafts_tab, LucidePaths.FilePen)
                Route.Completed -> Triple("tool:completed", R.string.view_completed, LucidePaths.CircleCheck)
                Route.Trash -> Triple("tool:trash", R.string.view_trash, LucidePaths.Trash2)
                else -> Triple("tool:archive", R.string.view_archive, LucidePaths.Archive)
            }
            BrowseRow(
                ui,
                key,
                stringResource(name),
                { mono -> GlyphMark(ListGlyph.Lucide(icon), mono ?: c.mutedForeground) },
                0,
                bin == route,
                quiet = true,
            ) { onOpenBin(route) }
        }
    }
}
