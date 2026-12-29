package com.ensydo.nativeapp.ui

import androidx.compose.foundation.gestures.ScrollableState
import androidx.compose.foundation.gestures.ScrollableDefaults
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.rememberSplineBasedDecay
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalAccessibilityManager
import androidx.compose.ui.platform.testTag
import com.ensydo.nativeapp.guide.Guide
import com.ensydo.nativeapp.guide.guideAnchor
import com.ensydo.nativeapp.tips.Tips
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.core.BrowseTiles
import com.ensydo.nativeapp.core.ListProgress
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.settings.LocalSynced
import com.ensydo.nativeapp.ui.lucide.Bell
import com.ensydo.nativeapp.ui.lucide.ChevronDown
import com.ensydo.nativeapp.ui.lucide.Search
import com.ensydo.nativeapp.ui.lucide.Settings
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.math.roundToInt

/**
 * Browse, a bottom sheet from the screen's bottom edge (the bar's Browse opens it): opens at half
 * height ([browseHalf]), a swipe up takes it tall, then the lists scroll; a swipe down shrinks it back and closes
 * it. The desktop sidebar's order, its parts set apart by space alone (no lines, no tints): the
 * account's name ▾ and the Reminders bell, search; Routines and the calendar; the Inbox, Today and
 * Upcoming; the lists (areas as small headings) with their icon and colour (ListMark) and open
 * count. The current place is filled.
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
    /** The head's cog. */
    onOpenSettings: () -> Unit = {},
    /** The Archive or the Trash shows (none of the lists is current then). */
    bin: Route.History? = null,
    onOpenBin: (Route.History) -> Unit = {},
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
    /** How far each list is, for its pie; null: no pies (Settings › Sidebar). */
    progress: ListProgress? = null,
    /** What the Routines and Calendar tiles say (the new navigation's; else they're rows). */
    tiles: BrowseTiles? = null,
    /** This device kept drafts (History's Drafts row). */
    drafts: Boolean = false,
    /** The areas' ⋯ (an area's heading opens its menu); null: no menus. */
    areas: AreaMenus? = null,
    /** The user's favourite places, a row above the lists (the new navigation's); null: none. */
    favourites: BrowseFavourites? = null,
    /** In a column of its own, always there: no sheet to drag, and as high as it's given room. */
    column: Boolean = false,
    /** The search field: search lifts over the screen. */
    onOpenSearch: () -> Unit = {},
) {
    val c = LocalColors.current
    val scroll = rememberLazyListState()
    val drag = rememberDraggableState { d -> cards.dragBy(d) }
    // The favourites' Add, or one held and "Change" picked: the places to pick from stand in for the lists.
    var picked by remember { mutableStateOf<FavouritePage?>(null) }
    val page = picked.takeIf { favourites != null }
    val pickScroll = rememberScrollState()
    val starScroll = rememberLazyListState()
    val lists: ScrollableState = when (page) {
        null -> scroll
        FavouritePage.Stars -> starScroll
        is FavouritePage.Change -> pickScroll
    }
    val decay = rememberSplineBasedDecay<Float>()
    val fling = ScrollableDefaults.flingBehavior()
    // The card moves first (growing to tall, or shrinking when the list is at its top), then the
    // list scrolls. A flick up goes on into the list with the speed it has left (MGk4MvrT); one
    // down settles the card.
    val connection = remember(cards, decay, lists) {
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
                // (Tall, with the lists scrolled: they go on, either way.)
                if (available.y > 0f && cards.tall && lists.canScrollBackward) return Velocity.Zero
                if (available.y < 0f) return available.copy(y = available.y - cards.throwUp(available.y, decay))
                cards.release(available.y / 1000f)
                return available
            }
        }
    }

    Column(
        (if (column) Modifier.fillMaxSize() else Modifier.fillMaxWidth())
            .layout { m, cons ->
                if (column) return@layout m.measure(cons).let { layout(it.width, it.height) { it.place(0, 0) } }
                val h = cards.browseH.roundToInt().coerceAtLeast(0)
                val p = m.measure(cons.copy(minHeight = h, maxHeight = h))
                layout(p.width, h) { p.place(0, 0) }
            }
            .testTag("browse"),
    ) {
        // Remembered, so the rows' lambdas stay the same until what they use changes.
        val rows = remember(state, ui, place, calendar, reminders, bin, openArea, view, onOpenInbox, onOpenList, onOpenCalendar, onOpenReminders, onOpenBin, onOpenArea, onOpenPlace, onOpenView, areas, openFilter, onOpenFilter, progress, tiles, favourites, drafts) {
            BrowseRowsScope(state, ui, place, calendar, reminders, bin, openArea, view, onOpenInbox, onOpenList, onOpenCalendar, onOpenReminders, onOpenBin, onOpenArea, onOpenPlace, onOpenView, areas, openFilter, onOpenFilter, progress, tiles, favourites, drafts)
        }
        // The head: the sheet's grip, the account and the bell, search, the tools. It drags the
        // sheet; a gap sets each part apart.
        Column(
            Modifier
                .fillMaxWidth()
                .draggable(drag, Orientation.Vertical, enabled = !column, onDragStopped = { v ->
                    if (v >= 0f) return@draggable cards.release(v / 1000f)
                    val left = cards.throwUp(v, decay)
                    if (left < 0f) lists.scroll { with(fling) { performFling(-left) } }
                })
                .padding(start = 10.dp, end = 10.dp, bottom = 6.dp)
                .testTag("browse-head"),
        ) {
            val tall by remember(cards) { derivedStateOf { cards.tall } }
            if (!column) Box(
                Modifier.fillMaxWidth().height(EnsydoTokens.size.sheetHandle)
                    .gripActions(stringResource(R.string.sheet_grip), tall) { cards.stand(it) }.testTag("browse-grip"),
                contentAlignment = Alignment.Center,
            ) { Grip() }
            BrowseHead(
                state,
                reminders = reminders,
                onAccount = {
                    // The account sheet, over Browse closed (as New list opens).
                    ui.barCard = null
                    ui.sheet = SheetKind.Account
                },
                onReminders = onOpenReminders,
                onSettings = onOpenSettings,
            )
            BrowseSearch(onOpenSearch)
            Spacer(Modifier.height(if (LocalBarShape.current.five) 8.dp else 14.dp))
            if (LocalBarShape.current.five) rows.tilesRow() else for (row in browseHeadRows) rows.row()
        }
        LaunchedEffect(page) {
            pickScroll.scrollTo(0)
            starScroll.scrollToItem(0)
        }
        if (page != null) BackHandler { picked = null }
        // A page comes in from the right, the lists back from the left.
        val motion = LocalMotion.current
        val first = remember { booleanArrayOf(true) }
        val turn = remember(page) { Animatable(if (first[0]) 1f else 0f) }
        LaunchedEffect(turn) {
            first[0] = false
            turn.animateTo(1f, motion.tween(EnsydoTokens.duration.close, easing = Ease.Out))
        }
        val from = if (page != null) 24.dp else (-24).dp
        val bar = WindowInsets.navigationBars.only(WindowInsetsSides.Bottom).asPaddingValues().calculateBottomPadding()
        val around = PaddingValues(start = 10.dp, end = 10.dp, top = 8.dp, bottom = 8.dp + bar)
        val box = Modifier.fillMaxWidth().then(if (column) Modifier else Modifier.nestedScroll(connection)).edgeScroll(ui.picks, lists).graphicsLayer {
            alpha = turn.value
            translationX = from.toPx() * (1f - turn.value)
        }
        if (page != null && favourites != null) {
            Box(Modifier.weight(1f)) {
                val full = remember { SnackbarHostState() }
                val says = rememberCoroutineScope()
                LaunchedEffect(favourites.full) { if (!favourites.full) full.currentSnackbarData?.dismiss() }
                when (page) {
                    is FavouritePage.Change -> Column(box.verticalScroll(pickScroll).padding(around)) {
                        FavouritePicker(favourites, ui, page.was) { picked = null }
                    }
                    FavouritePage.Stars -> {
                        val most = stringResource(R.string.favourites_most)
                        val patience = LocalAccessibilityManager.current
                        val toggle = rememberStarToggle(favourites) {
                            // (Tapped again it's said again, not queued.)
                            full.currentSnackbarData?.dismiss()
                            val ms = patience?.calculateRecommendedTimeoutMillis(FULL_SHOWS, containsIcons = false, containsText = true, containsControls = false) ?: FULL_SHOWS
                            says.launch { withTimeoutOrNull(ms) { full.showSnackbar(most) } }
                        }
                        val places = remember(favourites.choices) { favourites.choices.filter { it.favourite && it.choice != null } }
                        LazyColumn(box.testTag("favourite-places"), starScroll, around) { favouriteStars(favourites, places, toggle) { picked = null } }
                    }
                }
                MessageHost(full, Modifier.align(Alignment.BottomCenter).padding(start = 16.dp, end = 16.dp, bottom = 16.dp + bar), {}) {
                    MessagePill(it.visuals.message, it::dismiss, Modifier.testTag("favourites-most"))
                }
            }
        } else {
            // Lazy: with 100 lists, their rows all at once made the sheet's first frame twice as long (OvkL21nz).
            LazyColumn(Modifier.weight(1f).then(box).testTag("browse-rows"), scroll, around) {
                if (favourites != null) item("favourites") { FavouritesRow(favourites, { picked = FavouritePage.Stars }) { picked = FavouritePage.Change(it) } }
                browseRows(rows)
            }
        }
    }
}

/** How long the stars say that five is the most (ms). */
private const val FULL_SHOWS = 4000L

/** The account's picture and name ▾ (its sheet), then the bell (the Reminders tool) and the cog (Settings) at the end. */
@Composable
private fun BrowseHead(state: UiState, reminders: Boolean, onAccount: () -> Unit, onReminders: () -> Unit, onSettings: () -> Unit) {
    val c = LocalColors.current
    val email = state.session?.email ?: ""
    Row(Modifier.fillMaxWidth().height(48.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.weight(1f)) {
            PressBox(
                // @feature:account.menu
                onClick = onAccount,
                enabled = state.session != null,
                modifier = Modifier.height(40.dp).testTag("account-open"),
                shape = RoundedCornerShape(EnsydoTokens.radius.control),
                contentAlignment = Alignment.CenterStart,
            ) {
                Row(Modifier.padding(start = 6.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    val me = state.browse?.me?.takeUnless { state.session?.local == true }
                    Box(
                        Modifier.size(28.dp).then(if (me == null) Modifier.background(c.primary, CircleShape) else Modifier),
                        contentAlignment = Alignment.Center,
                    ) {
                        // The profile's circle, as others see it (the web's AccountAvatar); its letter before one is here.
                        if (me != null) PersonAvatar(me, 28.dp, Type.label) else Txt(email.take(1).uppercase().ifEmpty { "?" }, Type.label, c.onPrimary)
                        // A reply to the user's feedback, not seen yet, or a newer version of the app (the web's dot on the avatar).
                        // @feature:feedback.thread
                        // @feature:platform.update
                        val unread = state.feedbackThreads.unread
                        if (unread || state.update != null) {
                            val news = stringResource(if (unread) R.string.feedback_new_reply else R.string.update_app)
                            Box(
                                Modifier.align(Alignment.TopEnd).offset(3.dp, (-3).dp).size(12.dp).background(c.sidebar, CircleShape).padding(2.dp)
                                    .background(c.primary, CircleShape).testTag(if (unread) "account-reply" else "account-update").semantics { contentDescription = news },
                            )
                        }
                    }
                    Spacer(Modifier.width(10.dp))
                    val name = if (state.session?.local == true) stringResource(R.string.local_this_device) else email.substringBefore("@").ifEmpty { stringResource(R.string.browse_signed_out) }
                    Txt(name, Type.rowSemibold, c.foreground, Modifier.weight(1f, fill = false))
                    Spacer(Modifier.width(4.dp))
                    Ico(LucidePaths.ChevronDown, c.mutedForeground, 16.dp)
                }
            }
        }
        // The Reminders tool, as the desktop sidebar's head has its bell.
        // @feature:reminders.page
        HeadButton(LucidePaths.Bell, stringResource(R.string.tool_updates), "browse-reminders", onReminders, open = reminders)
        // (Settings covers Browse with a page of its own, so its button is never the open one.)
        HeadButton(LucidePaths.Settings, stringResource(R.string.settings_title), "browse-settings", onSettings)
    }
}

/** A button at the end of Browse's head; [open]: what it opens shows (null: it's never marked). */
@Composable
private fun HeadButton(icon: List<String>, label: String, tag: String, onClick: () -> Unit, open: Boolean? = null) {
    val c = LocalColors.current
    PressBox(
        onClick = onClick,
        modifier = Modifier.size(40.dp).testTag(tag).semantics {
            contentDescription = label
            if (open != null) selected = open
        },
        shape = RoundedCornerShape(EnsydoTokens.radius.control),
        fill = if (open == true) c.sidebarAccent else Color.Transparent,
    ) {
        Ico(icon, if (open == true) c.foreground else c.mutedForeground, 18.dp)
    }
}

/** Search as a field, as the desktop sidebar's: a tap lifts search over the screen. */
@Composable
private fun BrowseSearch(onOpen: () -> Unit) {
    val c = LocalColors.current
    // @feature:search.search
    PressBox(
        onClick = onOpen,
        modifier = Modifier.fillMaxWidth().height(40.dp).testTag("browse-search"),
        shape = RoundedCornerShape(EnsydoTokens.radius.control),
        fill = if (LocalBarShape.current.five) c.tileFill else c.muted,
        contentAlignment = Alignment.CenterStart,
    ) {
        Row(Modifier.padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Ico(LucidePaths.Search, c.mutedForeground, 17.dp)
            Spacer(Modifier.width(10.dp))
            Txt(stringResource(R.string.view_search), Type.row, c.mutedForeground)
        }
    }
}

/** Where a row of Browse starts its icon ([START]), how wide that is ([MARK]) and its [GAP] to the name. */
internal object BrowseEdge {
    val START = 12.dp
    val MARK = 20.dp
    val GAP = 12.dp

    /** From an icon's start to its name's: a list steps in this far, so its icon starts under its area's name. */
    val STEP = MARK + GAP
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
    /** At the row's end, after its numbers (a list's pie), in the lit row's ink ([mono]). */
    end: (@Composable (mono: Color?) -> Unit)? = null,
    /** What holding it does (its menu: [FavouriteHold]). */
    onHold: (() -> Unit)? = null,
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
        // Tapped open, then a row tapped: the slow way of the bar's slide (tips).
        onClick = {
            Tips.slow("bar-slide")
            onClick()
        },
        modifier = Modifier.fillMaxWidth().height(44.dp).pickable(ui.picks, key).then(if (tag != null) Modifier.testTag(tag) else Modifier).guideAnchor(tag?.takeIf { it == Guide.ROUTINES || it == Guide.CALENDAR }).semantics { selected = current },
        shape = RoundedCornerShape(EnsydoTokens.radius.item),
        fill = fill,
        pressed = if (lit) c.foreground else c.accent,
        contentAlignment = Alignment.CenterStart,
        onHold = onHold,
        holdLabel = if (onHold != null) stringResource(R.string.favourite_hold) else null,
    ) {
        Row(Modifier.padding(start = BrowseEdge.START + indent, end = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            mark(if (lit) c.background else null)
            Spacer(Modifier.width(BrowseEdge.GAP))
            Txt(name, if (current) Type.rowMedium else Type.row, ink, Modifier.weight(1f))
            // The web's DueCount: the missed ones in red, then Today's in grey; none when
            // Settings › Sidebar turned the counts off (the synced showCounts).
            // @feature:settings.sidebar-counts
            val counts = LocalSynced.current.showCounts
            if (counts && count > 0) Txt(count.toString(), Type.countLate, if (lit) ink else c.destructive, Modifier.testTag("browse-count"))
            if (counts && count > 0 && today > 0) Spacer(Modifier.width(6.dp))
            if (counts && today > 0) Txt(today.toString(), Type.count, ink.copy(alpha = 0.6f), Modifier.testTag("browse-count-today"))
            if (end != null) {
                Spacer(Modifier.width(10.dp))
                end(if (lit) c.background else null)
            }
        }
    }
}
