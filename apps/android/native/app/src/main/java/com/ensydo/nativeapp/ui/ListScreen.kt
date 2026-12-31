package com.ensydo.nativeapp.ui

import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.ui.semantics.heading
import com.ensydo.nativeapp.plan.LocalPlanBanners
import com.ensydo.nativeapp.plan.PlanBanners
import com.ensydo.nativeapp.screens.invitations.InvitationBanner
import com.ensydo.nativeapp.screens.invitations.LocalInvitations
import com.ensydo.nativeapp.screens.share.JoiningBanners
import com.ensydo.nativeapp.screens.share.LocalShareRequests
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.history.LocalLookedNotice
import com.ensydo.nativeapp.screens.history.LookedBanner
import com.ensydo.nativeapp.screens.board.isPhone
import com.ensydo.nativeapp.screens.board.jumpSpot
import com.ensydo.nativeapp.screens.list.JumpMenu
import com.ensydo.nativeapp.screens.list.PageJump
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.layout.layout
import androidx.compose.runtime.Immutable
import androidx.compose.foundation.interaction.collectIsDraggedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.traversalIndex
import androidx.compose.ui.semantics.text
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.ui.lucide.CalendarCheck
import com.ensydo.nativeapp.ui.lucide.CalendarRange
import com.ensydo.nativeapp.ui.lucide.Inbox
import com.ensydo.nativeapp.ui.lucide.List
import com.ensydo.nativeapp.ui.lucide.Repeat
import com.ensydo.nativeapp.backup.LocalRestoreSyncOffer
import com.ensydo.nativeapp.backup.RestoreSyncOffer

/** Title, mark and colour of the page a place shows; a list with an emoji for its icon has [emoji]. */
data class PageHead(
    val title: String,
    val icon: List<String>,
    val color: Color,
    val emoji: String? = null,
    /** What a built-in view is, one line under its title (the web's PageHeader `view-subtitle`). */
    val subtitle: String? = null,
    /** What tapping its [subtitle] opens, which then has a chevron; null: only words. */
    val onSubtitle: SubtitleTap? = null,
    /** A list with a live read-only link: the link mark after its title, in this colour (the web's PageHeader `list-link-mark`); null: none. */
    val linkMark: Color? = null,
    /** An area's page: its icon is on a square of its colour, as in the list tree. */
    val area: AreaTone? = null,
)

/** A tap on a page's subtitle; [label]: what it opens, for TalkBack. */
@Immutable
data class SubtitleTap(val label: String, val onClick: () -> Unit)

/** An area's stored colour, null for one without. */
@Immutable
data class AreaTone(val color: String?)

/** A list's page head (an [area]'s): its name, and its icon in its colour as Browse and the web draw them (ListIcon). */
@Composable
fun listHead(name: String, glyph: ListGlyph?, color: String?, area: Boolean = false): PageHead {
    val c = LocalColors.current
    val tint = if (color == null) c.foreground else c.tint(color)
    return when (val g = glyph ?: ListGlyph.Lucide(LucidePaths.List)) {
        is ListGlyph.Lucide -> PageHead(name, g.paths, tint)
        is ListGlyph.Named -> PageHead(name, lucidePaths(g.name), tint)
        is ListGlyph.Emoji -> PageHead(name, LucidePaths.List, tint, g.emoji)
    }.let { if (area) it.copy(area = AreaTone(color)) else it }
}

@Composable
fun pageHead(state: UiState, place: Place): PageHead {
    val c = LocalColors.current
    return when (place) {
        // The Inbox (or, before the core named it, the account's space that stands for it), else
        // the open list, named as Browse names it.
        Place.Inbox -> if (state.spaceId == null || state.spaceId == state.inboxId || state.spaceId == state.session?.userId) {
            PageHead(stringResource(R.string.list_inbox), LucidePaths.Inbox, c.info)
        } else {
            val list = state.browse?.place(state.spaceId)
            listHead(list?.name ?: "List", list?.icon, list?.color)
        }
        Place.Today -> PageHead(stringResource(R.string.view_today), LucidePaths.CalendarCheck, c.amber500)
        Place.Upcoming -> PageHead(stringResource(R.string.view_upcoming), LucidePaths.CalendarRange, c.red500)
        Place.Routines -> PageHead(stringResource(R.string.view_habits), LucidePaths.Repeat, c.foreground)
    }
}

/** A list page (the Inbox, a list): its rows in the core's order, in a [Page]. */
@Composable
fun ListScreen(
    state: UiState,
    ui: Chrome,
    listState: LazyListState,
    place: Place,
    onSignIn: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Page(pageHead(state, place), ui, listState, modifier, more = false) {
        if (state.phase != Phase.Ready) {
            item(key = "signed-out") { SignedOut(onSignIn) }
        } else {
            // A signed-in list is the core's list screen (screens/list): this page only frames the rest.
            item(key = "not-yet") { NotYet() }
        }
    }
}

/**
 * The room under a page's last row, or a board's column's last card: scrolled to the end it stands clear
 * above the bar and its +, and above the jump button where that's over the + ([jumpAbove]).
 */
@Composable
internal fun endRoom(jumpAbove: Boolean): Dp =
    (if (jumpAbove) 216.dp else 180.dp) + barGrown() + WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()

/**
 * A page: its header, which stays (ui/SunkHeader.kt), over [content] (44 dp task rows with no lines), which
 * scrolls under it. Every top-level screen is one.
 */
@Composable
fun Page(
    head: PageHead,
    ui: Chrome,
    listState: LazyListState,
    modifier: Modifier = Modifier,
    /** The list's View button (beside ⋮), when the page has View options. */
    onView: (() -> Unit)? = null,
    /** A menu the View button opens, anchored to it (a `DropdownMenu` its caller keeps open). */
    viewMenu: (@Composable () -> Unit)? = null,
    /** Drawn over the rows, under the header (Upcoming's drop line). */
    overlay: @Composable BoxScope.() -> Unit = {},
    /**
     * Drawn under the title, in the header's item (the page filter's field, while it's open), so
     * the rows' indices stay put.
     */
    underHead: (@Composable () -> Unit)? = null,
    /** The page's filter chips, in the header while the list is at its top. */
    filters: (@Composable () -> Unit)? = null,
    /** The page's description, under the title and its subtitle. */
    about: (@Composable () -> Unit)? = null,
    /**
     * ⋮ ([HeaderMenuLayer]): false on a page with nothing for it (Settings, Activity, the Bin…),
     * as Sync now is the account sheet's (sN06fpU9).
     */
    more: Boolean = true,
    /** The section titles that stay under the header ([rememberStuckHead]); null: they scroll away. */
    stuck: StuckHead? = null,
    /** The round button by the bar's + (`views.jump-menu`, [jumpSpot]), on phones, and where it goes; null: none. */
    jump: PageJump? = null,
    /** The room under the content; null: the list's, for its last row to scroll above the bar. (A board's columns keep their own: 0.) */
    bottom: Dp? = null,
    /** Its rows stand as far from the screen's edges as set ([listMargin]); false: not a list (a board, Settings). */
    margin: Boolean = true,
    /** It takes all of a wide window's column (a board), instead of standing in its middle. */
    wide: Boolean = bottom != null,
    content: LazyListScope.() -> Unit,
) {
    val density = LocalDensity.current
    val status = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    // The last row ends above the jump button there too.
    val jumpAbove = jump != null && isPhone() && devOn(DevSwitches.JumpAbovePlus)

    // (In a wide window the rows stand in the middle of their column; a board's columns take all of it.)
    val columns = LocalColumns.current
    val sides = remember(columns, wide) { if (wide) PageSides() else PageSides(columns.side, columns.headSide) }
    val side = (if (margin) listMargin() else 0.dp) + sides.list
    SideEffect { ui.headSide = sides.head }
    FingerScrolls(listState) { ui.listDragging = it }
    // The bar's place tapped again: back to the top (a place with more to it has its own).
    if (LocalTapAgain.current == null) BackToTop(rememberPlaceAgain(ui), listState)
    val tones = rememberSunkTones(head)
    // A new device's first sync: it stands in for the rows, and there's nothing to filter.
    val first = LocalFirstSync.current
    val bar = filters.takeIf { first == null }
    val onMore = { ui.headerMenu = HeaderMenu.More }.takeIf { more }
    val buttons = pageButtons(onView, viewMenu, onMore)
    // What the page is, under a title that stays: that header's ground makes room for it.
    val aboutPlace = remember(listState) { AboutPlace(listState) }
    val line = status + ABOVE + headSize().band(density)

    // The first sync's Retry, and a sync limit's banner (the app's state, provided per route).
    val retry = LocalFirstSyncRetry.current
    val notice = LocalSyncNotice.current
    val looked = LocalLookedNotice.current
    val usageOffer = LocalUsageOffer.current
    val restoreOffer = LocalRestoreSyncOffer.current
    val planBanners = LocalPlanBanners.current
    val banners: @Composable () -> Unit = {
        LocalInvitations.current?.let { InvitationBanner(it, Modifier.padding(start = 16.dp + sides.list, end = 16.dp + sides.list, bottom = 8.dp)) }
        LocalShareRequests.current?.let { JoiningBanners(it, Modifier.padding(start = 16.dp + sides.list, end = 16.dp + sides.list, bottom = 8.dp)) }
    }
    // @feature:tasks.add-drag-plus
    val plusRoom = rememberPlusRoom(ui, listState)
    val plusSide = with(density) { side.toPx() }
    val plusInset = with(density) { stayingHeight().toPx() }
    LaunchedEffect(plusRoom, stuck) { if (stuck == null) plusRoom.covered(ui, 0f) else snapshotFlow { stuck.cover }.collect { plusRoom.covered(ui, it.toFloat()) } }
    // @feature:search.open-shortcut
    val list: @Composable () -> Unit = { CompositionLocalProvider(LocalStuckHead provides stuck, LocalListMargin provides side) {
        LazyColumn(
            state = listState,
            modifier = Modifier.fillMaxSize().onGloballyPositioned { plusRoom.placed(ui, it.boundsInRoot(), plusInset, plusSide) }.then(plusRoom.taps(ui)).then(plusRoom.parts(ui, listState)).testTag("tasks"),
            contentPadding = PaddingValues(start = side, end = side, bottom = bottom ?: endRoom(jumpAbove)),
        ) {
            // (Over the item after it: the page's round corners end below this one, and a heading there has a ground of its own.)
            item(key = "header") { CompositionLocalProvider(LocalListMargin provides 0.dp) { Column(Modifier.zIndex(1f).toEdges(side)) {
                // The one that stays is drawn over the rows (below); what the page is and the filters go away under it.
                SunkAbout(tones, aboutPlace, line, bar) {
                    SunkSubtitle(head, tones, Modifier.padding(start = HEAD_UNDER, end = 16.dp))
                    if (first == null) about?.invoke()
                }
                banners()
                Column(Modifier.padding(horizontal = sides.list)) {
                underHead?.invoke()
                // A sync a limit held back says so under the title, until it's closed or a sync gets through
                // (in the header's item: an item of its own moved every row's index, and a jump landed one early).
                notice?.let { n -> SyncBanner(n, Modifier.padding(start = 8.dp, end = 8.dp, bottom = 8.dp)) }
                looked?.let { l -> LookedBanner(l, Modifier.padding(start = 8.dp, end = 8.dp, bottom = 8.dp)) }
                // One offer at a time (the web's `feedback.banners`): the plan's first (where the account
                // stands), then the restore's, it came first.
                planBanners?.let { p -> PlanBanners(p, Modifier.padding(start = 8.dp, end = 8.dp, bottom = 8.dp)) }
                when {
                    planBanners?.offers == true -> {}
                    restoreOffer != null -> RestoreSyncOffer(restoreOffer, Modifier.padding(start = 8.dp, end = 8.dp, bottom = 8.dp))
                    else -> usageOffer?.let { u -> UsageOffer(u, Modifier.padding(start = 8.dp, end = 8.dp, bottom = 8.dp)) }
                }
                }
            } } }

            // A new device's first sync stands in for the rows until it's through (sync.first-sync).
            if (first == null) content() else item(key = "first-sync") { FirstSync(first, retry, Modifier.fillParentMaxHeight(0.7f)) }
        }
    } }
    val search = LocalHeadSearch.current
    Box(modifier.fillMaxSize()) {
        CompositionLocalProvider(LocalPageSides provides sides) { PullSearch(listState, ui) {
            list()
            // The header, over the rows but under the search field a pull brings. TalkBack reads it
            // before the rows; it takes the touches on it (without a click of its own, which would hide its heading).
            if (stuck != null && first == null) StuckTitles(stuck, side, above = SUNK_CORNER - TUCK - TIGHT)
            Box(Modifier.semantics { isTraversalGroup = true; traversalIndex = -1f }) {
                // (As far as its ground goes: what the page is lies right under the title, and can be tapped.)
                Spacer(
                    Modifier.pointerInput(Unit) { detectTapGestures { } }.layout { m, k ->
                        val h = line.roundToPx() + aboutPlace.taken(BELOW.roundToPx())
                        val p = m.measure(k.copy(minWidth = k.maxWidth, minHeight = h, maxHeight = h))
                        layout(p.width, h) { p.place(0, 0) }
                    },
                )
                val below = with(density) { BELOW.roundToPx() }
                SunkHeader(head, tones, buttons, ground = Modifier.sunkGround(tones) { (below - aboutPlace.taken(below)).toFloat() }, search = search)
            }
        } }
        PlusOutline(ui, plusRoom, side)
        CompositionLocalProvider(LocalListMargin provides side) { overlay() }

        // The jump menu, where jumpSpot() has it (phones only, as on the web).
        // @feature:views.jump-menu
        if (jump != null && isPhone()) JumpMenu(jump, listState, ui, Modifier.align(Alignment.BottomEnd).then(jumpSpot()))
    }
}

/** [on] while a finger scrolls [list]: from its first move until it's up, not a fling's rest nor a scroll the app makes. */
@Composable
internal fun FingerScrolls(list: LazyListState, on: (Boolean) -> Unit) {
    val dragged by list.interactionSource.collectIsDraggedAsState()
    // (A list that fits doesn't move.)
    val moves by remember(list) { derivedStateOf { list.canScrollForward || list.canScrollBackward } }
    val now by rememberUpdatedState(on)
    LaunchedEffect(list, dragged && moves) { now(dragged && moves) }
}

/** How clearly the jump menu's button shows: it steps back as the bar does while a finger scrolls the list, so its rows read under it (the web's scroll-chrome.ts). */
// @feature:views.phone-chrome-fade
@Composable
internal fun steppedBack(ui: Chrome): State<Float> = animateFloatAsState(
    if (ui.listDragging && !devOn(DevSwitches.IslandsSolid)) STEPPED_BACK else 1f,
    LocalMotion.current.tween(EnsydoTokens.duration.quick, easing = LinearEasing),
    label = "steppedBack",
)

/** What's left of the bar and the jump menu's button while a finger scrolls the list (the web's). */
internal const val STEPPED_BACK = 0.4f

/** [Page]'s header for a page whose list isn't ours (the licenses): the title (no ⋮: nothing for it), scrolling away with the list; `<tag>` the name. */
@Composable
internal fun PageHeadRow(head: PageHead, tag: String) {
    Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp, top = 12.dp, bottom = 8.dp).height(44.dp), verticalAlignment = Alignment.CenterVertically) {
        HeadTitle(head, Type.title, LocalColors.current.foreground, Modifier.weight(1f), Modifier.testTag(tag))
    }
}

@Composable
private fun SignedOut(onSignIn: () -> Unit) {
    val c = LocalColors.current
    Column(
        Modifier.fillMaxWidth().padding(top = 80.dp, start = 24.dp, end = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Txt(stringResource(R.string.signed_out_tasks), Type.rowSemibold, c.foreground, maxLines = Int.MAX_VALUE, align = TextAlign.Center)
        PrimaryButton(stringResource(R.string.action_login), "signin-open", modifier = Modifier.padding(top = 8.dp).widthIn(min = 200.dp), onClick = onSignIn)
    }
}

/** An empty page's words as the web's `EmptyState.svelte` splits them: the first sentence, without its full stop, and the rest. */
internal fun emptyWords(text: String): Pair<String, String> {
    val end = Regex("(?<=[.!?]) ").find(text)?.range?.first ?: text.length
    return text.substring(0, end).removeSuffix(".") to text.substring(end).trim()
}

/** An empty page: [text]'s first sentence as its heading, the rest quiet under it. The page's name isn't said again: its title does. */
@Composable
fun EmptyState(text: String) {
    val (heading, rest) = emptyWords(text)
    EmptyState(heading, rest)
}

@Composable
fun EmptyState(heading: String, text: String) {
    val c = LocalColors.current
    Column(
        Modifier.fillMaxWidth().padding(top = 80.dp, start = 24.dp, end = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Txt(heading, Type.rowSemibold, c.foreground, maxLines = 3, align = androidx.compose.ui.text.style.TextAlign.Center)
        // Whole at every font size: nothing else says it.
        if (text.isNotEmpty()) Txt(text, Type.body, c.mutedForeground, maxLines = Int.MAX_VALUE, align = androidx.compose.ui.text.style.TextAlign.Center)
    }
}

/** The quiet line a destination with no data in the native app yet shows. */
@Composable
fun NotYet() {
    Box(Modifier.fillMaxWidth().padding(top = 80.dp, start = 24.dp, end = 24.dp), contentAlignment = Alignment.Center) {
        Txt(stringResource(R.string.native_not_yet), Type.body, LocalColors.current.mutedForeground, Modifier.testTag("not-yet"), maxLines = 2, align = androidx.compose.ui.text.style.TextAlign.Center)
    }
}
