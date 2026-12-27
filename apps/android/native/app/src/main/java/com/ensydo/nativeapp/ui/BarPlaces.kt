package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.nav.Nav
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.nav.listRoute
import com.ensydo.nativeapp.screens.bar.BarChoice
import com.ensydo.nativeapp.screens.bar.BarModel
import com.ensydo.nativeapp.screens.bar.BarRow
import com.ensydo.nativeapp.screens.bar.ChoiceKind
import com.ensydo.nativeapp.screens.view.viewHead
import com.ensydo.nativeapp.ui.lucide.CalendarCheck
import com.ensydo.nativeapp.ui.lucide.CalendarDays
import com.ensydo.nativeapp.ui.lucide.CalendarRange
import com.ensydo.nativeapp.ui.lucide.Inbox
import com.ensydo.nativeapp.ui.lucide.List
import com.ensydo.nativeapp.ui.lucide.Repeat
import com.ensydo.nativeapp.ui.lucide.Rows3
import com.ensydo.nativeapp.ui.lucide.Search

/** What a saved filter's place starts with, before its id (the core's, as the web's). */
private const val FILTER = "filter:"

/**
 * The route a bar place opens (feature `views.phone-bar`); null for Search (its card) and for
 * what the app can't open yet. Today's place tapped again on Today is the bar's (Upcoming).
 */
fun barRoute(choice: BarChoice): Route? = when (choice.kind) {
    ChoiceKind.Inbox -> Route.Inbox
    ChoiceKind.View -> when (choice.value) {
        "today" -> Route.Today
        "upcoming" -> Route.Upcoming
        else -> Route.ViewKind.entries.firstOrNull { it.key == choice.value }?.let(Route::View)
    }
    ChoiceKind.Tool -> when (choice.value) {
        "habits" -> Route.Routines
        "calendar" -> Route.Calendar
        else -> null
    }
    ChoiceKind.List -> Route.List(choice.value)
    ChoiceKind.Area -> Route.Area(choice.value)
    // @feature:views.saved-filters
    ChoiceKind.Filter -> Route.Filter(choice.value.removePrefix(FILTER))
    ChoiceKind.Search, ChoiceKind.Section -> null
}

/**
 * The place value [view] (the one on screen, [shown]) shows, as the bar's places name it: a list's
 * or an area's id, a view's, a tool's, `filter:<id>`; [inboxId] is the Inbox list's (its page is the Inbox's).
 */
fun shownPlace(view: Route, inboxId: String?): String? = when (view) {
    Route.Inbox -> "inbox"
    Route.Today -> "today"
    Route.Upcoming -> "upcoming"
    Route.Routines -> "habits"
    Route.Calendar -> "calendar"
    is Route.View -> view.kind.key
    is Route.List -> if (view.id == inboxId) "inbox" else view.id
    is Route.Area -> view.id
    is Route.Filter -> FILTER + view.id
    else -> null
}

/**
 * The place [view] shows as the recent places keep it (the web's `rememberList`: lists with the
 * Inbox, smart views, saved filters; not a tool or an area), else null.
 */
fun recentPlace(view: Route, inboxId: String?): String? = when (view) {
    Route.Inbox, Route.Today, Route.Upcoming, is Route.View, is Route.List, is Route.Filter -> shownPlace(view, inboxId)
    else -> null
}

/** Opens a view picked in the bar, Browse or search: on top, so back returns to the view before. */
// @feature:views.phone-bar
fun Nav.pick(to: Route, inboxId: String?) = go(if (to is Route.List) listRoute(to.id, inboxId) else to)

/**
 * The places as the bar draws them: Today's shows Upcoming while [cycled] (Today's place tapped
 * again on Today took the app there), as the web's slot does. A tap still goes by the stored place.
 */
fun drawnPlaces(places: List<BarChoice>, cycled: Boolean): List<BarChoice> =
    if (!cycled) places else places.map { if (it.kind == ChoiceKind.View && it.value == "today") BarChoice("upcoming", ChoiceKind.View) else it }

/** Whether place [choice] is [value] (the Inbox by `inbox` or by its list's id). */
fun BarChoice.isPlace(value: String?): Boolean = value != null && (this.value == value || kind == ChoiceKind.Inbox && value == "inbox")

/** A place's name: the app's word for a view or a tool, a list's, area's or filter's own. */
@Composable
fun placeLabel(choice: BarChoice): String = when (choice.kind) {
    ChoiceKind.Inbox -> stringResource(R.string.list_inbox)
    ChoiceKind.Search -> stringResource(R.string.view_search)
    ChoiceKind.View -> when (choice.value) {
        "today" -> stringResource(R.string.view_today)
        "upcoming" -> stringResource(R.string.view_upcoming)
        else -> Route.ViewKind.entries.firstOrNull { it.key == choice.value }?.let { viewHead(it).title } ?: choice.value
    }
    ChoiceKind.Tool -> when (choice.value) {
        "habits" -> stringResource(R.string.view_habits)
        "calendar" -> stringResource(R.string.tool_calendar)
        else -> choice.value
    }
    ChoiceKind.List, ChoiceKind.Area, ChoiceKind.Filter -> choice.name?.ifEmpty { null } ?: stringResource(R.string.untitled)
    ChoiceKind.Section -> choice.name?.ifEmpty { stringResource(R.string.untitled) } ?: stringResource(R.string.view_completed)
}

/** A place's icon: the app's for a view or a tool, the core's for a list, an area or a filter. */
@Composable
fun placeGlyph(choice: BarChoice): ListGlyph = when (choice.kind) {
    ChoiceKind.Inbox -> ListGlyph.Lucide(LucidePaths.Inbox)
    ChoiceKind.Search -> ListGlyph.Lucide(LucidePaths.Search)
    ChoiceKind.View -> ListGlyph.Lucide(
        when (choice.value) {
            "today" -> LucidePaths.CalendarCheck
            "upcoming" -> LucidePaths.CalendarRange
            else -> Route.ViewKind.entries.firstOrNull { it.key == choice.value }?.let { viewHead(it).icon } ?: LucidePaths.List
        },
    )
    ChoiceKind.Tool -> ListGlyph.Lucide(if (choice.value == "calendar") LucidePaths.CalendarDays else LucidePaths.Repeat)
    ChoiceKind.List, ChoiceKind.Filter -> choice.icon ?: ListGlyph.Lucide(LucidePaths.List)
    ChoiceKind.Area -> choice.icon ?: ListGlyph.Lucide(LucidePaths.List)
    ChoiceKind.Section -> ListGlyph.Lucide(LucidePaths.Rows3)
}

/** A place's mark in the picker, as Browse draws its rows (the smart views' and saved filters' icons grey). */
@Composable
internal fun PlaceMark(choice: BarChoice, mono: Color?) {
    val c = LocalColors.current
    when (choice.kind) {
        ChoiceKind.Inbox -> ListMark(inbox = true, color = null, mono = mono)
        ChoiceKind.List -> ListMark(false, choice.color, choice.icon, mono = mono)
        ChoiceKind.View, ChoiceKind.Filter -> GlyphMark(placeGlyph(choice), mono ?: c.mutedForeground)
        else -> GlyphMark(placeGlyph(choice), mono ?: c.foreground)
    }
}

/**
 * The place picker (MobileNavMenu's `slot` card): a bar place held, every place it can open in
 * the core's order ([PlaceRows]); [now] (what the place opens) lit. Browse's rows, so a finger
 * slid up from the held place picks one ([PickRegistry], `slot-pick:<value>`); a tap does too.
 */
// @feature:views.phone-bar
@Composable
fun PlacePicker(model: BarModel, ui: Chrome, now: BarChoice?, onPick: (String) -> Unit) {
    val c = LocalColors.current
    val scroll = rememberScrollState()
    val most = (LocalConfiguration.current.screenHeightDp * 0.5f).dp
    Column(Modifier.fillMaxWidth().testTag("place-picker")) {
        Txt(stringResource(R.string.nav_slot_opens), Type.label, c.mutedForeground, Modifier.padding(start = 14.dp, top = 10.dp, bottom = 6.dp))
        Column(Modifier.fillMaxWidth().heightIn(max = most).edgeScroll(ui.picks, scroll).verticalScroll(scroll).padding(bottom = 6.dp)) {
            PlaceRows(model.choices, ui, now, onPick)
        }
    }
}

/** Places to pick from as Browse's rows ([PlaceRows]); [now] is lit. */
@Composable
internal fun PlaceRows(rows: List<BarRow>, ui: Chrome, now: BarChoice?, onPick: (String) -> Unit) = PlaceRows(rows) { choice, indent ->
    BrowseRow(
        ui,
        "slot-pick:${choice.value}",
        placeLabel(choice),
        { mono -> PlaceMark(choice, mono) },
        0,
        current = now != null && now.isPlace(choice.value),
        indent = indent,
        tag = "slot-pick:${choice.value}",
    ) { onPick(choice.value) }
}

/** Places, each drawn by [place], in the core's groups (a gap between them): areas that aren't places as headings, lists a step in under their area. */
@Composable
internal fun PlaceRows(rows: List<BarRow>, place: @Composable (BarChoice, indent: Dp) -> Unit) {
    val c = LocalColors.current
    rows.forEachIndexed { n, row ->
        if (row.apart(rows.getOrNull(n - 1))) Spacer(Modifier.height(PART))
        val choice = row.choice
        val heading = row.heading
        if (choice != null) {
            place(choice, row.indent)
        } else if (heading != null) {
            val name = heading.name?.ifEmpty { stringResource(R.string.untitled) }
                ?: stringResource(if (heading.shared) R.string.area_shared_with_you else R.string.area_default)
            Txt(name, Type.label, c.mutedForeground, Modifier.padding(start = 14.dp, top = 10.dp, bottom = 4.dp))
        }
    }
}

/** Between two groups of places. */
internal val PART = 12.dp

/** Whether it starts another group than the row [before] it. */
internal fun BarRow.apart(before: BarRow?): Boolean = before != null && group != before.group

/** How far it steps in: a list under its area. */
internal val BarRow.indent: Dp get() = if (depth > 0) 16.dp else 0.dp
