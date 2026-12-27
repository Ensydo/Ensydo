package com.ensydo.nativeapp.ui

import androidx.compose.ui.unit.sp
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.foundation.text.modifiers.TextAutoSizeLayoutScope
import androidx.compose.foundation.text.BasicText
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.text.TextStyle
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
import com.ensydo.nativeapp.ui.lucide.ChevronDown
import com.ensydo.nativeapp.ui.lucide.Link2
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.board.isPhone
import com.ensydo.nativeapp.screens.board.jumpSpot
import com.ensydo.nativeapp.screens.list.JumpMenu
import com.ensydo.nativeapp.screens.list.PageJump
import com.ensydo.nativeapp.guide.Guide
import com.ensydo.nativeapp.guide.guideAnchor
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.layout.layout
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.SideEffect
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.lerp as lerpOffset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.traversalIndex
import androidx.compose.ui.semantics.text
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import androidx.compose.ui.util.lerp
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.ui.lucide.CalendarCheck
import com.ensydo.nativeapp.ui.lucide.CalendarRange
import com.ensydo.nativeapp.ui.lucide.EllipsisVertical
import com.ensydo.nativeapp.ui.lucide.Inbox
import com.ensydo.nativeapp.ui.lucide.List
import com.ensydo.nativeapp.ui.lucide.Repeat
import com.ensydo.nativeapp.ui.lucide.Search
import com.ensydo.nativeapp.ui.lucide.Settings2
import com.ensydo.nativeapp.ui.tokens.TextSizes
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
    /** Its title in a header of ListHeader.kt's, where all of it must fit; null: the header's own. */
    val titleStyle: TextStyle? = null,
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
    Page(pageHead(state, place), ui, listState, modifier, flat = headerLook(), more = false) {
        if (state.phase != Phase.Ready) {
            item(key = "signed-out") { SignedOut(onSignIn) }
        } else {
            // A signed-in list is the core's list screen (screens/list): this page only frames the rest.
            item(key = "not-yet") { NotYet() }
        }
    }
}

/**
 * A plain header that stays put over the page's rows (Upcoming with the new bottom bar), with what's
 * [under] it. The rows start below, and no pill comes. (The other headers scroll away with it all.)
 */
@Immutable
class PagePin(val under: @Composable () -> Unit)

/**
 * A page ([flat]: with one of ListHeader.kt's headers instead): the large title (24/650) with ⋮ over [content] (44 dp task rows with no lines); past
 * 10 dp of scroll the title moves into a 52 dp header pill. Every top-level screen is one.
 * What's behind the status bar is always the page itself: its header, or the rows scrolling under it.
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
    /** Drawn over the rows, under the header pill (Upcoming's drop line). */
    overlay: @Composable BoxScope.() -> Unit = {},
    /**
     * The section under the pill (C3b, 3KkysFsI): while there is one the pill grows a row naming it,
     * which opens [sectionMenu] ([onSection]); null folds the row away. Headings stay only under a header that does ([stuck]).
     */
    section: IslandSection? = null,
    onSection: (() -> Unit)? = null,
    /** The sections' menu, anchored to the pill's section row (a `DropdownMenu` its caller keeps open). */
    sectionMenu: (@Composable () -> Unit)? = null,
    /** The page's header look, most without the pill ([pills]); null: the plain title, and the pill. */
    flat: String? = headerLook(),
    /** The plain header stays put, with this under it; null: it scrolls away. */
    pin: PagePin? = null,
    /**
     * Drawn under the title, in the header's item (the page filter's field, while it's open), so
     * the rows' indices stay put.
     */
    underHead: (@Composable () -> Unit)? = null,
    /** The page's filter chips, in the header while the list is at its top; only with a [flat] header (without one they're an item of the page's). */
    filters: (@Composable () -> Unit)? = null,
    /** The page's description, under the title and its subtitle; only where [aboutInHeader] (else it's an item of the page's). */
    about: (@Composable () -> Unit)? = null,
    /**
     * ⋮ ([HeaderMenuLayer]): false on a page with nothing for it (Settings, Activity, the Bin…),
     * as Sync now is the account sheet's (sN06fpU9).
     */
    more: Boolean = true,
    /** The section titles that stay under a header that does ([rememberStuckHead]); null: they scroll away. */
    stuck: StuckHead? = null,
    /** The round button left of the bar's + (`views.jump-menu`), on phones, and where it goes; null: none. */
    jump: PageJump? = null,
    /** The room under the content; null: the list's, for its last row to scroll above the bar. (A board's columns keep their own: 0.) */
    bottom: Dp? = null,
    content: LazyListScope.() -> Unit,
) {
    val motion = LocalMotion.current
    val c = LocalColors.current
    val density = LocalDensity.current
    val onSearch = LocalPageSearch.current
    val searchLabel = stringResource(R.string.view_search)
    val status = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    val nav = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()

    FingerScrolls(listState) { ui.listDragging = it }
    // The bar's place tapped again: back to the top (a place with more to it has its own).
    if (LocalTapAgain.current == null) BackToTop(rememberPlaceAgain(ui), listState)
    val back = steppedBack(ui)
    val look = islandLook()
    val behind = rememberGlassSource(look.clear > 0f && look.glass.blur > 0.dp && pills(flat) || flat == SUNK_STAYS && devPick(DevSwitches.HeaderThrough) in listOf("B", "D") && blurs())

    // The header's title (icon and name), where it is in the page, and where it was when the
    // pill came: in the pill it's the same title, moved and shrunk into it (shared-element style).
    val move = remember { TitleMove() }
    var titleAt by remember { mutableStateOf(Offset.Zero) }
    var titleSize by remember { mutableStateOf(IntSize.Zero) }

    // The header pill: on past 10 dp of scroll, off again under 3 dp.
    var pill by remember { mutableStateOf(false) }
    val pillTState = animateFloatAsState(if (pill) 1f else 0f, motion.tween(EnsydoTokens.duration.wash, easing = Ease.CssEaseInOut), label = "pill")
    val tones = if (sunk(flat)) rememberSunkTones(head) else null
    // (Only the plain header is pinned.)
    val pinned = pin.takeIf { flat == null }
    val hasPill = pinned == null && flat == null
    // The header that turns into the island (HeaderMorph.kt); the pill below is the plain title's.
    val morph = if (flat == SUNK_PILL) remember(listState) { HeaderMorph(listState) } else null
    LaunchedEffect(listState, hasPill) {
        if (!hasPill) {
            pill = false
            return@LaunchedEffect
        }
        val on = with(density) { 10.dp.toPx() }
        val off = with(density) { 3.dp.toPx() }
        snapshotFlow { if (listState.firstVisibleItemIndex > 0) Int.MAX_VALUE else listState.firstVisibleItemScrollOffset }
            .collect { y ->
                if (!pill && y > on || pill && y < off) {
                    // The title moves on from where it's drawn now (also when the pill turns back
                    // halfway), or from the header's place in this frame.
                    move.flipT = pillTState.value
                    move.flipAt = if (move.shown) move.drawn else move.header() ?: titleAt
                    pill = !pill
                }
            }
    }
    val pillT by pillTState
    val pillFade by animateFloatAsState(if (pill) 1f else 0f, motion.tween(EnsydoTokens.duration.fade, easing = Ease.CssEaseInOut), label = "pillFade")
    // Read in composition only as on or off, so the page doesn't recompose on every frame.
    val pillShown by remember { derivedStateOf { pillFade > 0f } }
    val titleMoving by remember { derivedStateOf { pillT > 0f } }

    val titlePlace = Modifier
        .onGloballyPositioned {
            move.title = it
            move.header()?.let { at -> titleAt = at }
            titleSize = it.size
        }
        // The pill's title (below) is this one while the pill shows.
        .graphicsLayer { alpha = if (pillT > 0f) 0f else 1f }
    val titleName = Modifier.testTag("list-title").clearAndSetSemantics { if (!pill) { text = AnnotatedString(head.title); heading() } }
    // A new device's first sync: it stands in for the rows, and there's nothing to filter.
    val first = LocalFirstSync.current
    val bar = filters.takeIf { first == null }
    val buttons = if (flat == null) emptyList() else pageButtons(onView, viewMenu, if (more) ({ ui.headerMenu = HeaderMenu.More }) else null)
    val sunkHeader: @Composable (HeaderTones) -> Unit = { t -> SunkHeader(flat.orEmpty(), head, t, buttons, bar.takeIf { flat == SUNK_AWAY }) }

    // What the page is, under a title that stays: that header's ground makes room for it.
    val abouts = aboutInHeader(flat)
    val aboutPlace = remember(listState) { AboutPlace(listState) }
    val line = status + ABOVE + headSize().band(density)

    // The pill's section row: the pill grows from 52 to 90 dp round it while a section is under
    // the pill (read in layout and drawing only), the row fading in after it. The last section
    // stays drawn while the row folds away.
    val grown = (morph?.island ?: pill) && section != null
    val pillHeight = animateDpAsState(if (grown) PILL_GROWN else PILL_HEIGHT, motion.tween(EnsydoTokens.duration.move, easing = Ease.InOut), label = "pillHeight")
    val rowFade = animateFloatAsState(if (grown) 1f else 0f, motion.tween(EnsydoTokens.duration.fade, easing = Ease.CssEaseInOut), label = "pillRow")
    val kept = remember { mutableStateOf(section) }
    SideEffect { if (section != null) kept.value = section }
    val rowSection = section ?: kept.value
    // TalkBack hears the section once the scroll settles, not on every change while it runs.
    val settled = if (listState.isScrollInProgress) null else section
    val said = remember { mutableStateOf(settled) }
    SideEffect { if (settled != null || !grown) said.value = settled }

    // The first sync's Retry, and a sync limit's banner (the app's state, provided per route).
    val retry = LocalFirstSyncRetry.current
    val notice = LocalSyncNotice.current
    val usageOffer = LocalUsageOffer.current
    val restoreOffer = LocalRestoreSyncOffer.current
    val planBanners = LocalPlanBanners.current
    val header: @Composable () -> Unit = {
        Column(
            Modifier
                .fillMaxWidth()
                .padding(start = 16.dp, end = 4.dp, top = 12.dp + status),
        ) {
            Row(Modifier.height(44.dp), verticalAlignment = Alignment.CenterVertically) {
                PageTitle(
                    head,
                    Modifier.weight(1f).then(titlePlace),
                    titleName,
                )
                // The pill has its own: without this these showed over the status bar until they had scrolled out.
                Row(Modifier.graphicsLayer { alpha = 1f - pillT }) {
                    if (onSearch != null) HeaderButton(LucidePaths.Search, searchLabel, "page-search", onClick = onSearch)
                    if (onView != null) HeaderButton(LucidePaths.Settings2, stringResource(R.string.view_options), "view-options", if (pill) null else viewMenu, Guide.VIEW.takeIf { !pill }, onView)
                    if (more) HeaderButton(LucidePaths.EllipsisVertical, stringResource(R.string.more), "more") { ui.headerMenu = HeaderMenu.More }
                }
            }
            if (head.subtitle != null) {
                Subtitle(
                    head,
                    Type.xs,
                    c.mutedForeground,
                    Modifier
                        .padding(start = 32.dp, end = 12.dp)
                        .offset(y = (-6).dp)
                        .graphicsLayer { alpha = 1f - pillT },
                    lines = 1,
                )
            }
            Spacer(Modifier.height(8.dp))
            // (The header keeps 16 dp at the start and 4 at the end, for its buttons: 12 more, and it stands in the middle.)
            LocalInvitations.current?.let { InvitationBanner(it, Modifier.padding(end = 12.dp, bottom = 8.dp)) }
            LocalShareRequests.current?.let { JoiningBanners(it, Modifier.padding(end = 12.dp, bottom = 8.dp)) }
        }
    }
    // Under a header of ListHeader.kt's or SunkHeader.kt's.
    val banners: @Composable () -> Unit = {
        LocalInvitations.current?.let { InvitationBanner(it, Modifier.padding(start = 16.dp, end = 16.dp, bottom = 8.dp)) }
        LocalShareRequests.current?.let { JoiningBanners(it, Modifier.padding(start = 16.dp, end = 16.dp, bottom = 8.dp)) }
    }
    // @feature:tasks.add-drag-plus
    val plusRoom = rememberPlusRoom(ui, listState)
    val plusInset = if (pinned == null) with(density) { pageInset(flat).toPx() } else 0f
    LaunchedEffect(plusRoom, stuck) { if (stuck == null) plusRoom.covered(ui, 0f) else snapshotFlow { stuck.cover }.collect { plusRoom.covered(ui, it.toFloat()) } }
    // @feature:search.open-shortcut
    val list: @Composable () -> Unit = { CompositionLocalProvider(LocalStuckHead provides stuck) {
        LazyColumn(
            state = listState,
            modifier = Modifier.fillMaxSize().glassSource(behind).onGloballyPositioned { plusRoom.placed(ui, it.boundsInRoot(), plusInset) }.then(plusRoom.taps(ui)).then(plusRoom.parts(ui, listState)).testTag("tasks"),
            contentPadding = PaddingValues(bottom = bottom ?: (180.dp + barGrown() + nav)),
        ) {
            // (Over the item after it: the page's round corners end below this one, and a heading there has a ground of its own.)
            item(key = "header") { Column(if (tones == null) Modifier else Modifier.zIndex(1f)) {
                when {
                    // (A stand-in for the pinned one, so the rows' indices stay; an empty item would never be the first visible.)
                    pinned != null -> Spacer(Modifier.height(1.dp))
                    flat == null -> header()
                    else -> {
                        when {
                            tones == null -> FlatHeader(flat, head, buttons, bar)
                            // Drawn over the rows (below).
                            morph != null -> Spacer(Modifier.morphRoom(morph))
                            // The one that stays too; what the page is and the filters go away under it.
                            abouts -> SunkAbout(tones, aboutPlace, line, bar) {
                                SunkSubtitle(head, tones, Modifier.padding(start = headSize().under, end = 16.dp))
                                if (first == null) about?.invoke()
                            }
                            flat == SUNK_STAYS -> if (bar == null && head.subtitle == null) {
                                Spacer(Modifier.height(stayingHeight()))
                            } else {
                                SunkUnder(tones, stayingHeight() - (SUNK_CORNER - TUCK), if (bar == null) BELOW else BELOW_FILTERS) {
                                    SunkSubtitle(head, tones, Modifier.padding(start = headSize().under, end = 16.dp, top = 2.dp))
                                    if (bar != null) HeaderFilters(tones, bar)
                                }
                            }
                            else -> sunkHeader(tones)
                        }
                        banners()
                    }
                }
                underHead?.invoke()
                // A sync a limit held back says so under the title, until it's closed or a sync gets through
                // (in the header's item: an item of its own moved every row's index, and a jump landed one early).
                notice?.let { n -> SyncBanner(n, Modifier.padding(start = 8.dp, end = 8.dp, bottom = 8.dp)) }
                // One offer at a time (the web's `feedback.banners`): the plan's first (where the account
                // stands), then the restore's, it came first.
                planBanners?.let { p -> PlanBanners(p, Modifier.padding(start = 8.dp, end = 8.dp, bottom = 8.dp)) }
                when {
                    planBanners?.offers == true -> {}
                    restoreOffer != null -> RestoreSyncOffer(restoreOffer, Modifier.padding(start = 8.dp, end = 8.dp, bottom = 8.dp))
                    else -> usageOffer?.let { u -> UsageOffer(u, Modifier.padding(start = 8.dp, end = 8.dp, bottom = 8.dp)) }
                }
            } }

            // A new device's first sync stands in for the rows until it's through (sync.first-sync).
            if (first == null) content() else item(key = "first-sync") { FirstSync(first, retry, Modifier.fillParentMaxHeight(0.7f)) }
        }
    } }
    val rows: @Composable () -> Unit = { PullSearch(listState, ui) {
        if (morph != null && tones != null) {
            UnderMorph({
                list()
                PlusOutline(ui, plusRoom)
                overlay()
            }) {
                val row: (@Composable () -> Unit)? = rowSection?.let { s -> { IslandSectionRow(s, said.value.takeIf { grown }, { rowFade.value }, onSection.takeIf { grown }, sectionMenu) } }
                MorphHeader(morph, Modifier.scrolls(listState), head, tones, buttons, bar, row, pillHeight, back, behind = behind)
            }
        } else {
            list()
        }
        // The header that stays, over the rows but under the search field a pull brings. TalkBack reads it
        // before the rows; it takes the touches on it (without a click of its own, which would hide its heading).
        if (tones != null && flat == SUNK_STAYS) {
            val through = throughLook(tones)
            // (Their ground starts where the header's ends, or begins to fade.)
            if (stuck != null && first == null) StuckTitles(stuck, above = if (through?.faded == true) BELOW + SUNK_CORNER - TUCK - TIGHT else SUNK_CORNER - TUCK - TIGHT)
            Box(Modifier.semantics { isTraversalGroup = true; traversalIndex = -1f }) {
                // (As far as its ground goes: what the page is lies right under the title, and can be tapped.)
                Spacer(
                    Modifier.pointerInput(Unit) { detectTapGestures { } }.layout { m, k ->
                        val h = line.roundToPx() + if (abouts) aboutPlace.taken(BELOW.roundToPx()) else (BELOW + SUNK_CORNER - TUCK).roundToPx()
                        val p = m.measure(k.copy(minWidth = k.maxWidth, minHeight = h, maxHeight = h))
                        layout(p.width, h) { p.place(0, 0) }
                    },
                )
                if (through == null) {
                    val below = with(density) { BELOW.roundToPx() }
                    SunkHeader(flat, head, tones, buttons, ground = Modifier.sunkGround(tones) { if (abouts) (below - aboutPlace.taken(below)).toFloat() else 0f })
                } else {
                    SunkHeader(flat, head, tones, buttons, ground = Modifier.sunkThrough(tones, through, rememberPane(behind, through.glass.blur, c.background)))
                }
            }
        }
    } }

    Box(modifier.fillMaxSize().onGloballyPositioned { move.page = it }) {
        if (pinned == null) {
            rows()
            if (morph == null) {
                PlusOutline(ui, plusRoom)
                overlay()
            }
        } else {
            Column(Modifier.fillMaxSize()) {
                header()
                pinned.under()
                Box(Modifier.weight(1f).fillMaxWidth()) {
                    rows()
                    PlusOutline(ui, plusRoom)
                    overlay()
                }
            }
        }

        // The jump menu, 12 dp left of the bar's +, bottoms level (the web's; phones only, as there).
        // @feature:views.jump-menu
        if (jump != null && isPhone()) JumpMenu(jump, listState, ui, Modifier.align(Alignment.BottomEnd).then(jumpSpot()))

        // The header pill: 52 dp, 12 dp from the sides, 6 dp under the status bar, radius 26.
        if (pillShown) {
            if (look.veil) Spacer(
                Modifier.fillMaxWidth().height(status + ISLAND_TOP + PILL_GROWN + VEIL).drawBehind {
                    val end = (status + ISLAND_TOP + pillHeight.value).toPx()
                    drawVeil(c.background, 0f, end - PILL_HEIGHT.toPx() / 2f, end + VEIL.toPx(), pillFade * back.value)
                },
            )
            val pane = rememberPane(behind, look.glass.blur, c.background)
            Box(
                Modifier
                    .padding(start = 12.dp, end = 12.dp, top = status + 6.dp)
                    .fillMaxWidth()
                    .layout { m, cs ->
                        val h = pillHeight.value.roundToPx()
                        val p = m.measure(cs.copy(minHeight = h, maxHeight = h))
                        layout(p.width, h) { p.place(0, 0) }
                    }
                    .graphicsLayer {
                        alpha = pillFade * back.value
                        val s = 0.94f + 0.06f * pillT
                        scaleX = s
                        scaleY = s
                    }
                    .pane(pane)
                    .drawWithCache {
                        val r = EnsydoTokens.radius.island.toPx()
                        val area = Rect(Offset.Zero, size)
                        val path = Path().apply { addRoundRect(RoundRect(area, CornerRadius(r))) }
                        onDrawBehind {
                            drawIslandShadow(look, path, area, r)
                            drawGlass(pane, path, area, look.color, look.clear)
                        }
                    }
                    .clip(RoundedCornerShape(EnsydoTokens.radius.island))
                    .tap(role = null) { },
            ) {
                if (rowSection != null) IslandSectionRow(rowSection, said.value.takeIf { grown }, { rowFade.value }, onSection.takeIf { grown }, sectionMenu)
                Row(
                    Modifier.fillMaxWidth().height(PILL_HEIGHT).padding(start = 20.dp, end = 4.dp).offset(y = 1.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    if (titleSize.width == 0) {
                        // Opened already scrolled: the header was never laid out, so there's no
                        // title to move in; the pill draws its own, at its size.
                        PageTitle(
                            head,
                            Modifier.weight(1f).graphicsLayer {
                                transformOrigin = TransformOrigin(0f, 0.5f)
                                scaleX = PILL_TITLE_SCALE
                                scaleY = PILL_TITLE_SCALE
                            }.testTag("pill-title"),
                            Modifier.clearAndSetSemantics { text = AnnotatedString(head.title) },
                        )
                    } else {
                        Spacer(Modifier.weight(1f))
                    }
                    if (onSearch != null) HeaderButton(LucidePaths.Search, searchLabel, "pill-page-search", onClick = onSearch)
                    if (onView != null) HeaderButton(LucidePaths.Settings2, stringResource(R.string.view_options), "pill-view-options", if (pill) viewMenu else null, Guide.VIEW.takeIf { pill }, onView)
                    if (more) HeaderButton(LucidePaths.EllipsisVertical, stringResource(R.string.more), "pill-more") { ui.headerMenu = HeaderMenu.More }
                }
            }
        }

        // The title in the pill: the header's own icon and name, moving from where they were in
        // the header to 20 dp inside the pill's start, and shrinking to the pill's size.
        if (titleMoving && titleSize.width > 0) {
            val place = Modifier
                .width(with(density) { titleSize.width.toDp() })
                .graphicsLayer {
                    transformOrigin = TransformOrigin(0f, 0f)
                    alpha = back.value
                    val s = lerp(1f, PILL_TITLE_SCALE, pillT)
                    scaleX = s
                    scaleY = s
                    val inPill = Offset(32.dp.toPx(), status.toPx() + 6.dp.toPx() + (52.dp.toPx() - titleSize.height * PILL_TITLE_SCALE) / 2f + 1.dp.toPx())
                    // From where it was when the pill turned (at flipT) to the pill, or back to
                    // the header's place (followed live: the list is at its top then).
                    val at = if (pill) {
                        lerpOffset(move.flipAt, inPill, if (move.flipT >= 1f) 1f else ((pillT - move.flipT) / (1f - move.flipT)).coerceIn(0f, 1f))
                    } else {
                        lerpOffset(titleAt, move.flipAt, if (move.flipT <= 0f) 0f else (pillT / move.flipT).coerceIn(0f, 1f))
                    }
                    translationX = at.x
                    translationY = at.y
                    move.drawn = at
                    move.shown = true
                }
                .testTag("pill-title")
            val said = Modifier.clearAndSetSemantics { if (pill) text = AnnotatedString(head.title) }
            PageTitle(head, place, said)
            DisposableEffect(Unit) { onDispose { move.shown = false } }
        }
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

/** How clearly the header's pill and the jump menu's button show: they step back as the bar does while a finger scrolls the list, so its rows read under them (the web's scroll-chrome.ts). */
// @feature:views.phone-chrome-fade
@Composable
internal fun steppedBack(ui: Chrome): State<Float> = animateFloatAsState(
    if (ui.listDragging && !devOn(DevSwitches.IslandsSolid)) STEPPED_BACK else 1f,
    LocalMotion.current.tween(EnsydoTokens.duration.quick, easing = LinearEasing),
    label = "steppedBack",
)

/** What's left of the bar, the pill and the jump menu's button while a finger scrolls the list (the web's). */
internal const val STEPPED_BACK = 0.4f

/** The pill's height, and its height with the section row (C3b). */
internal val PILL_HEIGHT = 52.dp
internal val PILL_GROWN = 90.dp

/**
 * The section the pill names (C3b): its [key], [name] in [tone], and its heading's icon ([icon] in
 * [iconColor], [iconFill]) or [lead] in its place (a list's mark), as its heading draws them.
 */
@Immutable
class IslandSection(
    val key: String,
    val name: String,
    val tone: Color,
    val icon: List<String>? = null,
    val iconColor: Color? = null,
    val iconFill: Float = 0f,
    val lead: (@Composable () -> Unit)? = null,
)

/**
 * The pill's second row (C3b): the section's icon and name in its colour and a small ▾, on the
 * pill itself; the whole row (48 dp) opens the sections' menu. [said] is what TalkBack hears, a
 * polite live region, once the scroll settles.
 */
@Composable
private fun IslandSectionRow(section: IslandSection, said: IslandSection?, fade: () -> Float, onOpen: (() -> Unit)?, menu: (@Composable () -> Unit)?) {
    val c = LocalColors.current
    val look = islandLook()
    val tone = remember(look, section.tone) { look.ink(section.tone) }
    val spoken = said?.let { stringResource(R.string.island_section, it.name) }
    Box(
        Modifier
            .padding(top = PILL_GROWN - 48.dp)
            .fillMaxWidth()
            .height(48.dp)
            .graphicsLayer { alpha = fade() }
            .testTag("island-section")
            .then(if (onOpen != null) Modifier.tap(onClick = onOpen) else Modifier)
            .clearAndSetSemantics {
                if (spoken != null) {
                    contentDescription = spoken
                    liveRegion = LiveRegionMode.Polite
                    if (onOpen != null) role = Role.Button
                }
            },
    ) {
        Row(Modifier.fillMaxSize().padding(start = 20.dp, end = 16.dp), verticalAlignment = Alignment.CenterVertically) {
            val lead = section.lead
            if (lead != null) {
                lead()
                Spacer(Modifier.width(6.dp))
            } else if (section.icon != null) {
                Ico(section.icon, section.iconColor ?: tone, 16.dp, fillAlpha = section.iconFill)
                Spacer(Modifier.width(6.dp))
            }
            Txt(section.name, Type.rowSemibold, tone, Modifier.weight(1f, fill = false).testTag("island-section-name"))
            if (onOpen != null) {
                Spacer(Modifier.width(4.dp))
                Ico(LucidePaths.ChevronDown, c.subtleForeground, 14.dp)
            }
        }
        menu?.invoke()
    }
}

/** Where the page's title is while it moves between the header and the pill (not state: read when the pill turns). */
private class TitleMove {
    var page: LayoutCoordinates? = null
    var title: LayoutCoordinates? = null
    /** Whether the moving title is drawn, and where (relative to the page) */
    var shown = false
    var drawn = Offset.Zero
    /** Where it was, and the pill's progress, when the pill last turned on or off */
    var flipAt = Offset.Zero
    var flipT = 0f

    /** The header's title relative to the page, in this frame; null when it isn't laid out. */
    fun header(): Offset? {
        val p = page ?: return null
        val t = title?.takeIf { it.isAttached } ?: return null
        return if (p.isAttached) p.localPositionOf(t, Offset.Zero) else null
    }
}

/** The title in the pill: a size smaller than the page's (text-xl of text-2xl). */
private val PILL_TITLE_SCALE = TextSizes.textXl.value / TextSizes.text2xl.value

/** A page's title: its icon in its colour and its name, in the header and (moved) in the pill. */
@Composable
private fun PageTitle(head: PageHead, modifier: Modifier = Modifier, nameModifier: Modifier = Modifier) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(24.dp), contentAlignment = Alignment.CenterStart) {
            GlyphMark(head.emoji?.let { ListGlyph.Emoji(it) } ?: ListGlyph.Lucide(head.icon), head.color, 24.dp)
        }
        Spacer(Modifier.width(8.dp))
        val ink = LocalColors.current.foreground
        val scale = LocalDensity.current.fontScale
        if (scale <= 1f) {
            Txt(head.title, Type.title, ink, nameModifier.weight(1f, fill = false))
        } else {
            // The header is one line: a long name in smaller letters rather than cut, down to the usual size.
            BasicText(
                head.title,
                nameModifier.weight(1f, fill = false),
                style = Type.title.copy(color = ink),
                overflow = TextOverflow.Ellipsis,
                maxLines = 1,
                autoSize = FullOrFitted(Type.title.fontSize / scale, Type.title.fontSize),
            )
        }
        // @feature:share.view-link
        if (head.linkMark != null) {
            Spacer(Modifier.width(4.dp))
            Ico(LucidePaths.Link2, head.linkMark, 16.dp, modifier = Modifier.testTag("list-link-mark"), description = stringResource(R.string.sharelink_mark))
        }
    }
}

/** [Page]'s header for a page whose list isn't ours (the licenses): the title (no ⋮: nothing for it), scrolling away with the list; `<tag>` the name. */
@Composable
internal fun PageHeadRow(head: PageHead, tag: String) {
    Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp, top = 12.dp, bottom = 8.dp).height(44.dp), verticalAlignment = Alignment.CenterVertically) {
        PageTitle(head, Modifier.weight(1f), Modifier.testTag(tag))
    }
}

/** A header button; [menu], when it has one, drops from it (the header's or the pill's, whichever shows). [anchor]: the guide's name for it. */
@Composable
private fun HeaderButton(icon: List<String>, label: String, tag: String, menu: (@Composable () -> Unit)? = null, anchor: String? = null, onClick: () -> Unit) {
    val c = LocalColors.current
    Box {
        PressBox(
            onClick = onClick,
            modifier = Modifier
                .size(44.dp)
                .guideAnchor(anchor)
                .testTag(tag)
                .semantics { contentDescription = label },
            shape = CircleShape,
        ) {
            Ico(icon, c.foreground, 20.dp)
        }
        menu?.invoke()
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
        PressBox(
            onClick = onSignIn,
            modifier = Modifier.padding(top = 8.dp).widthIn(min = 200.dp).height(48.dp).testTag("signin-open"),
            shape = CircleShape,
            fill = c.primary,
            pressed = Ok.mix(Color.Black, c.primary, 0.1f),
        ) {
            Txt(stringResource(R.string.action_login), Type.rowSemibold, c.onPrimary)
        }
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

/** A line's letters at [full] size where they fit, else as large as fits, down to [least]. (Steps alone end just below [full].) */
private data class FullOrFitted(val least: TextUnit, val full: TextUnit) : TextAutoSize {
    private val steps = TextAutoSize.StepBased(minFontSize = least, maxFontSize = full, stepSize = 0.5.sp)

    override fun TextAutoSizeLayoutScope.getFontSize(constraints: Constraints, text: AnnotatedString): TextUnit {
        // (By its width alone: the header's height is less than a line's spacing.)
        val cut = performLayout(constraints, text, full).isLineEllipsized(0)
        return if (cut) with(steps) { getFontSize(constraints, text) } else full
    }
}
