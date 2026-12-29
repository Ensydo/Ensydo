package com.ensydo.nativeapp.ui

import android.icu.text.RelativeDateTimeFormatter
import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.background
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.produceState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.hideFromAccessibility
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.bar.BarChoice
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.rememberCoreScreen
import com.ensydo.nativeapp.screens.search.CommandAction
import com.ensydo.nativeapp.screens.search.CommandsModel
import com.ensydo.nativeapp.screens.search.CoreCommand
import com.ensydo.nativeapp.screens.search.CoreTextMatch
import com.ensydo.nativeapp.screens.search.EventHitRow
import com.ensydo.nativeapp.screens.search.LocalTextMatch
import com.ensydo.nativeapp.screens.search.PaletteCommand
import com.ensydo.nativeapp.screens.search.commandsOnly
import com.ensydo.nativeapp.screens.search.foundCommands
import com.ensydo.nativeapp.screens.search.paletteCommands
import com.ensydo.nativeapp.screens.search.Ago
import com.ensydo.nativeapp.screens.search.FilterKind
import com.ensydo.nativeapp.screens.search.FilterOption
import com.ensydo.nativeapp.screens.search.Hit
import com.ensydo.nativeapp.screens.search.HitMark
import com.ensydo.nativeapp.screens.search.ListHit
import com.ensydo.nativeapp.screens.search.Mark
import com.ensydo.nativeapp.screens.search.RecentSearch
import com.ensydo.nativeapp.screens.search.RecentTasks
import com.ensydo.nativeapp.screens.search.SearchModel
import com.ensydo.nativeapp.screens.search.SearchViewModel
import com.ensydo.nativeapp.screens.search.Source
import com.ensydo.nativeapp.screens.search.Suggestion
import com.ensydo.nativeapp.ui.lucide.ArrowLeft
import com.ensydo.nativeapp.ui.lucide.ChevronDown
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.lucide.CircleCheck
import com.ensydo.nativeapp.ui.lucide.History
import com.ensydo.nativeapp.ui.lucide.List
import com.ensydo.nativeapp.ui.lucide.ListChecks
import com.ensydo.nativeapp.ui.lucide.ListFilter
import com.ensydo.nativeapp.ui.lucide.NotebookText
import com.ensydo.nativeapp.ui.lucide.Paperclip
import com.ensydo.nativeapp.ui.lucide.Search
import com.ensydo.nativeapp.ui.lucide.Tag
import com.ensydo.nativeapp.ui.lucide.User
import com.ensydo.nativeapp.ui.lucide.X
import kotlinx.coroutines.launch

/** Where a picked result goes (the app's: a task's card, a list's page, a tag's view, a recent place). */
class SearchPick(
    val onOpenTask: (TaskRow) -> Unit,
    val onOpenList: (String) -> Unit,
    val onOpenTag: (String) -> Unit = {},
    val onOpenPlace: (BarChoice) -> Unit = {},
    /** Search's commands (feature `views.command-palette`): a place gone to as it is (Today's isn't the bar's Upcoming), New task, Open Settings. */
    val onGo: (BarChoice) -> Unit = onOpenPlace,
    val onNewTask: () -> Unit = {},
    val onSettings: () -> Unit = {},
    /** Go to Reminders (a page the bar has no place for). */
    val onReminders: () -> Unit = {},
    /** Go to Updates (For you). */
    val onUpdates: () -> Unit = {},
    /** Go to Completed. */
    val onCompleted: () -> Unit = {},
    /** Go to Activity. */
    val onActivity: () -> Unit = {},
    /** Ask about your tasks: Ask's sheet. */
    val onAsk: () -> Unit = {},
    /** One of the open task's commands (its card's): the app sends the core's event for that task. */
    val onTask: (CoreCommand) -> Unit = {},
    /** A found calendar event (its key): its details open. */
    val onOpenEvent: (String) -> Unit = {},
)

/**
 * The Search card the pill grows into: a field (tapping it lifts the real one with the keyboard),
 * and with nothing typed the recent tasks and lists ([places], the core's) and the tags
 * ([RecentContent]).
 */
// @feature:search.recent
@Composable
fun SearchCard(
    search: SearchViewModel,
    pick: SearchPick,
    places: List<BarChoice> = emptyList(),
    onLift: () -> Unit,
) {
    DisposableEffect(search) {
        search.clear()
        search.hold()
        onDispose { search.release() }
    }
    val state by search.state.collectAsState()
    val searches by search.recent.collectAsState()
    val tasks by search.tasks.collectAsState()
    SearchCardContent(
        places = places,
        lastOpen = tasks.lastOpen,
        model = (state as? ScreenState.Ready)?.model?.takeIf { it.recent },
        searches = searches,
        pick = pick,
        onLift = onLift,
        // A recent search runs again in the lifted field.
        onSearch = { s ->
            search.restore(s)
            onLift()
        },
        // A tag goes on as a filter, in the lifted field.
        onTag = { tag ->
            search.pick(tagOption(tag))
            onLift()
        },
    )
}

/** [SearchCard] drawn from its model (null: not read yet). */
@Composable
fun SearchCardContent(
    model: SearchModel?,
    searches: List<RecentSearch>,
    pick: SearchPick,
    onLift: () -> Unit,
    onSearch: (RecentSearch) -> Unit,
    onTag: (String) -> Unit,
    places: List<BarChoice> = emptyList(),
    lastOpen: String? = null,
) {
    val c = LocalColors.current
    Column(Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 6.dp).testTag("search-card")) {
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .background(c.fillQuiet, RoundedCornerShape(EnsydoTokens.radius.item))
                .tap(onClick = onLift)
                .testTag("search-field")
                .padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Ico(LucidePaths.Search, c.mutedForeground, 18.dp)
            Spacer(Modifier.width(10.dp))
            Txt(stringResource(R.string.search_placeholder), Type.input, c.mutedForeground)
        }
        // The field stays; what's under it scrolls where it doesn't all fit.
        SheetForm { RecentContent(model, searches, places, lastOpen, pick.onOpenTask, pick.onOpenPlace, onSearch, onTag) }
    }
}

/**
 * With nothing typed: the few tasks opened or added last here (the recently changed ones fill up;
 * [lastOpen] marked), the places opened last ([places]) and the tags on one line, each under its
 * heading, so nobody takes them for results; "Show more" has the rest of them and the searches run last.
 */
// @feature:views.jump-to-recent
@Composable
private fun RecentContent(
    model: SearchModel?,
    searches: List<RecentSearch>,
    places: List<BarChoice>,
    lastOpen: String?,
    onOpenTask: (TaskRow) -> Unit,
    onOpenPlace: (BarChoice) -> Unit,
    onSearch: (RecentSearch) -> Unit,
    onTag: (String) -> Unit,
) {
    if (model == null) return
    var more by remember { mutableStateOf(false) }
    val few = if (more) Int.MAX_VALUE else RecentTasks.SHOWN
    if (model.tasks.isNotEmpty()) GroupHeading(stringResource(R.string.nav_recent_tasks))
    for (hit in model.tasks.take(few)) {
        val last = stringResource(R.string.search_last_open).takeIf { lastOpen == hit.task.id }
        TaskLine(hit, side = last ?: hit.task.listName.orEmpty(), onOpen = { onOpenTask(hit.task) })
    }
    if (places.isNotEmpty()) {
        GroupHeading(stringResource(R.string.nav_recent_lists))
        for (place in places.take(few)) {
            SearchRow("search-place", onClick = { onOpenPlace(place) }) {
                Lead { PlaceMark(place, null) }
                Txt(placeLabel(place), Type.row, LocalColors.current.foreground, Modifier.weight(1f))
            }
        }
    }
    if (more && searches.isNotEmpty()) {
        GroupHeading(stringResource(R.string.search_recent_searches))
        for (s in searches) RecentSearchRow(s, onSearch)
    }
    if (model.tags.isNotEmpty()) {
        GroupHeading(stringResource(R.string.tags))
        TagChips(model.tags, model.tagColors, all = more, onTag)
    }
    if (!more && (model.tasks.size > few || places.size > few || searches.isNotEmpty() || model.tags.size > TAGS_ON_LINE)) {
        SearchRow("search-more", onClick = { more = true }) {
            Lead { Ico(LucidePaths.ChevronDown, LocalColors.current.mutedForeground, 18.dp) }
            Txt(stringResource(R.string.history_show_more), Type.row, LocalColors.current.mutedForeground)
        }
    }
}

/** More tags than this and "Show more" shows them all at once (the line scrolls to them too). */
private const val TAGS_ON_LINE = 6

/** A row of the search's card: a mark ([Lead]) and words, tall enough for a finger. */
@Composable
private fun SearchRow(tag: String, onClick: () -> Unit, content: @Composable RowScope.() -> Unit) {
    PressBox(
        onClick = onClick,
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag(tag),
        shape = RoundedCornerShape(EnsydoTokens.radius.row),
        contentAlignment = Alignment.CenterStart,
    ) {
        Row(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, content = content)
    }
}

/** A row's mark, as wide on every row, so the words line up. */
@Composable
private fun Lead(mark: @Composable () -> Unit) {
    Box(Modifier.size(20.dp), contentAlignment = Alignment.Center) { mark() }
    Spacer(Modifier.width(12.dp))
}

/** A task, recent or found: its box (a note's page), its title with the words marked, [side] (its list) and under it where else the words are. */
// @feature:search.search
@Composable
private fun TaskLine(hit: Hit, side: String, onOpen: () -> Unit) {
    val c = LocalColors.current
    // Much larger letters leave no room beside the title: the title gets the line.
    val under = LocalDensity.current.fontScale >= 1.5f
    val task = hit.task
    SearchRow("search-task", onOpen) {
        val note = stringResource(R.string.note)
        val state = stringResource(if (task.done) R.string.search_done else R.string.search_status_open)
        Lead {
            if (task.kind == "note") {
                Ico(LucidePaths.NotebookText, c.mutedForeground, 18.dp, modifier = Modifier.semantics { contentDescription = note })
            } else {
                TaskBox(
                    filled = task.done,
                    priority = if (task.done) 0 else task.priority,
                    tick = if (task.done) 1f else 0f,
                    modifier = Modifier.semantics { stateDescription = state },
                )
            }
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Marked(
                text = task.title.ifEmpty { stringResource(R.string.untitled) },
                marks = if (task.title.isEmpty()) emptyList() else hit.marks,
                style = Type.row,
                color = if (task.done) c.mutedForeground else c.foreground,
            )
            hit.context?.let { ContextLine(it, hit.more) }
            if (under && side.isNotEmpty()) Txt(side, Type.xs, c.mutedForeground)
        }
        if (!under && side.isNotEmpty()) {
            Txt(side, Type.xs, c.mutedForeground, Modifier.padding(start = 12.dp).widthIn(max = 130.dp))
        }
    }
}

/** Opens the lifted search again on a screen built anew when [search] was left open, then follows whether it is. [signedOut]: what the account searched for goes with it, the open search too. */
@Composable
internal fun KeepSearchOpen(ui: Chrome, search: SearchViewModel, signedOut: Boolean) {
    LaunchedEffect(ui, search) {
        if (!signedOut && search.lifted) ui.searchLifted = true
        snapshotFlow { ui.searchLifted }.collect { search.lifted = it }
    }
    LaunchedEffect(signedOut) {
        if (!signedOut) return@LaunchedEffect
        ui.searchLifted = false
        search.forget()
    }
}

/**
 * The lifted search: one card just above the keyboard (the bar is gone) with the field at its
 * foot and what's found above it, following what's typed. Back, a tap outside, a swipe down or
 * picking a result closes it, and with nothing typed so does closing the keyboard. [recents]: with nothing typed it shows what the bar's card does (the bar trial has no
 * Search place, so no card).
 */
// @feature:search.search
@Composable
fun FloatSearch(
    search: SearchViewModel,
    pick: SearchPick,
    recents: Boolean = false,
    places: List<BarChoice> = emptyList(),
    screens: ScreenSource? = null,
    task: String? = null,
    onClose: () -> Unit,
) {
    DisposableEffect(search) {
        search.hold()
        onDispose {
            search.browse(null)
            search.release()
        }
    }
    // The commands, the open task's ([task], its card's) first: the core's (feature views.command-palette).
    val commands = screens?.let { rememberCoreScreen(it, CommandsModel.key(task), "commands", CommandsModel::parse).value }
    val state by search.state.collectAsState()
    val chips by search.filters.collectAsState()
    val searches by search.recent.collectAsState()
    val tasks by search.tasks.collectAsState()
    val model = (state as? ScreenState.Ready)?.model
    // Its commands matched by the core (feature views.command-palette).
    CompositionLocalProvider(LocalTextMatch provides (LocalTextMatch.current ?: CoreTextMatch)) {
        FloatSearchContent(
            initial = search.query,
            model = model,
            chips = chips,
            pick = pick,
            onType = search::type,
            onPick = { search.pick(it) },
            onSuggest = { search.pick(it.option, it) },
            onBrowse = search::browse,
            onUnpick = search::unpick,
            onRemember = search::remember,
            onClose = onClose,
            searches = searches.takeIf { recents },
            onSearch = search::restore,
            places = places,
            lastOpen = tasks.lastOpen,
            commands = commands,
        )
    }
}

/**
 * [FloatSearch] drawn from its model: the results of the newest text the core has read. Right above
 * the field are the filters on ([chips]) and, over them, the ones the words typed could mean; the
 * filter button leads to every other ([FilterPages], which [onBrowse] asks for). [onPick] and
 * [onSuggest] make an option a chip and answer the words left in the field. [searches]: the
 * searches run last, shown with the recent tasks and the tags while nothing is typed; null: nothing is.
 */
@Composable
fun FloatSearchContent(
    initial: String,
    model: SearchModel?,
    chips: List<FilterOption>,
    pick: SearchPick,
    onType: (String) -> Unit,
    onPick: (FilterOption) -> String,
    onUnpick: (FilterOption) -> Unit,
    onRemember: () -> Unit,
    onClose: () -> Unit,
    animate: Boolean = true,
    searches: List<RecentSearch>? = null,
    onSearch: (RecentSearch) -> Unit = {},
    places: List<BarChoice> = emptyList(),
    lastOpen: String? = null,
    commands: CommandsModel? = null,
    onSuggest: (Suggestion) -> String = { "" },
    onBrowse: (FilterKind?) -> Unit = {},
) {
    val motion = LocalMotion.current
    val c = LocalColors.current
    val focus = remember { FocusRequester() }
    val focusManager = LocalFocusManager.current
    val scope = rememberCoroutineScope()
    var field by remember { mutableStateOf(TextFieldValue(initial, TextRange(initial.length))) }
    // The filter button's page, in the results' place.
    var page by remember { mutableStateOf<FilterPage?>(null) }
    val lift = remember { Animatable(if (animate) 0f else 1f) }
    var closing by remember { mutableStateOf(false) }
    val peek = rememberBackPeek(cardBackStyle())
    val swipe = rememberSwipeDown()
    var writing by remember { mutableStateOf(false) }

    fun close(then: () -> Unit = {}) {
        if (closing) return
        closing = true
        focusManager.clearFocus()
        scope.launch {
            lift.animateTo(0f, motion.tween(EnsydoTokens.duration.close, easing = peek.closing))
            onClose()
            then()
        }
    }

    fun turn(to: FilterPage?) {
        if (to?.kind != page?.kind) onBrowse(to?.kind)
        page = to
    }

    fun type(text: String) {
        page = null
        field = TextFieldValue(text, TextRange(text.length))
        onType(text)
    }

    // A filter picked: a chip now, and the field has the words that are left.
    fun picked(words: String) {
        page = null
        field = TextFieldValue(words, TextRange(words.length))
    }

    LaunchedEffect(Unit) {
        if (!animate) return@LaunchedEffect
        focus.requestFocus()
        lift.animateTo(1f, motion.tween(EnsydoTokens.duration.enter, easing = Ease.Sheet))
    }
    // While it closes too: a second Back must not reach the page under it.
    // (And no longer takes it along: it goes from where it is.)
    FollowBack(enabled = true, follow = { if (!closing) peek.follow(it) }, cancel = { if (!closing) peek.settle() }, follows = devOn(DevSwitches.PredictiveBack) || peek.style != null) { close() }
    // A page of filters goes back to the one before it first.
    BackHandler(enabled = page != null && !closing) { turn(page?.up) }
    // Nothing typed and no filter: the keyboard closed closes the search with it, so one Back does.
    // (Search on the keyboard leaves the field first: that one looks at what's there.)
    // @feature:search.recent
    OnKeyboardClosed({ writing && !swipe.pen && !closing && page == null && field.text.isBlank() && chips.isEmpty() }) { close() }

    // Under the card, down to the screen's edge.
    val below = with(LocalDensity.current) { 8.dp.toPx() + WindowInsets.navigationBars.getBottom(this) }
    Box(Modifier.fillMaxSize()) {
        Box(
            Modifier
                .fillMaxSize()
                .graphicsLayer { alpha = lift.value * peek.veil * swipe.veil }
                .background(c.barScrim)
                // A way to close for a finger; a keyboard has Esc and the X, TalkBack the X and Back.
                .focusProperties { canFocus = false }
                .tap(role = null) { close() }
                .semantics { hideFromAccessibility() },
        )
        Column(
            Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .statusBarsPadding()
                .navigationBarsPadding()
                .imePadding()
                .padding(start = 12.dp, end = 12.dp, top = 8.dp, bottom = 8.dp)
                .onSizeChanged { swipe.way = it.height + below }
                .swipeDown(
                    swipe,
                    enabled = !closing,
                    leave = {
                        closing = true
                        focusManager.clearFocus()
                    },
                    gone = onClose,
                )
                .peekBack(peek) { TransformOrigin(0.5f, 1f) }
                .graphicsLayer {
                    alpha = lift.value
                    translationY = (1f - lift.value) * 80.dp.toPx() + swipe.y
                }
                .drawShadowBehind(c, 26.dp)
                .background(c.popover, RoundedCornerShape(EnsydoTokens.radius.island))
                .clip(RoundedCornerShape(EnsydoTokens.radius.island))
                // A tap between the rows stays here: the backdrop under it would close the search.
                .pointerInput(Unit) {},
        ) {
            // (Every filter of a kind, asked for by its page, is no answer to what's typed: until
            // that's in, what was found before stays.)
            val before = remember { arrayOfNulls<SearchModel>(1) }
            val results = if (model?.browsedBesides(field.text) == true) before[0] else model.also { before[0] = it }
            val typed = field.text.isNotBlank() || chips.isNotEmpty()
            // The commands what's typed asks for (none while filtering by a chip), matched off the main thread.
            // @feature:views.command-palette
            val match = LocalTextMatch.current
            val all = if (match != null) paletteCommands(commands, ask = devOn(DevSwitches.Ask)) else emptyList()
            val only = match != null && chips.isEmpty() && commandsOnly(field.text)
            // (Paired with the text they're for: the commands of an older text aren't shown.)
            val matched by produceState("" to emptyList<PaletteCommand>(), all, field.text, chips.isEmpty(), match) {
                value = field.text to if (match != null && chips.isEmpty()) foundCommands(all, field.text, match) else emptyList()
            }
            val ready = matched.first == field.text
            val found = if (ready) matched.second else emptyList()
            // With nothing typed the recent ones; they stay until the first results are in.
            val recent = results?.takeIf { it.recent && searches != null && !only && (it.tasks.isNotEmpty() || places.isNotEmpty() || it.tags.isNotEmpty() || searches.isNotEmpty()) }
            val shows = !only && results != null && !results.recent
            // With nothing typed, the open task's actions on top (Move to is found by typing), as the web's.
            val taskActions = if (typed || only) emptyList() else all.filter { it.forTask && it.listed }
            val above = Modifier.weight(1f, fill = false).fillMaxWidth()
            val recents: (@Composable () -> Unit)? = recent?.let {
                {
                    RecentContent(
                        model = it,
                        searches = searches.orEmpty(),
                        places = places,
                        lastOpen = lastOpen,
                        onOpenTask = { t -> close { pick.onOpenTask(t) } },
                        onOpenPlace = { p -> close { pick.onOpenPlace(p) } },
                        // A recent search runs again: its words back in the field.
                        onSearch = { s ->
                            field = TextFieldValue(s.words, TextRange(s.words.length))
                            onSearch(s)
                        },
                        // A tag goes on as a filter.
                        onTag = { tag -> picked(onPick(tagOption(tag))) },
                    )
                }
            }
            val turned = page
            if (turned != null) {
                FilterPages(
                    page = turned,
                    options = model?.takeIf { turned.kind != null && it.browsed == turned.kind }?.options,
                    onTurn = ::turn,
                    onPick = { picked(onPick(it)) },
                    modifier = above,
                )
            } else if (typed && recents == null && (shows || only && ready || found.isNotEmpty()) || taskActions.isNotEmpty()) {
                Box(above.padding(6.dp).testTag("search-results")) {
                    SearchResultList(
                        model = results.takeIf { shows && typed },
                        commands = found,
                        taskActions = taskActions,
                        onCommand = { cmd ->
                            close {
                                when (val a = cmd.action) {
                                    is CommandAction.Place -> pick.onGo(a.place)
                                    CommandAction.Reminders -> pick.onReminders()
                                    CommandAction.Updates -> pick.onUpdates()
                                    CommandAction.Completed -> pick.onCompleted()
                                    CommandAction.Activity -> pick.onActivity()
                                    CommandAction.NewTask -> pick.onNewTask()
                                    CommandAction.Ask -> pick.onAsk()
                                    CommandAction.Settings -> pick.onSettings()
                                    is CommandAction.Task -> pick.onTask(a.command)
                                }
                            }
                        },
                        // A result picked: the search is kept as a recent one.
                        onOpenTask = { t ->
                            onRemember()
                            close { pick.onOpenTask(t) }
                        },
                        onOpenList = { id ->
                            onRemember()
                            close { pick.onOpenList(id) }
                        },
                        // Only a tag is on: its own page is a tap away.
                        tag = chips.singleOrNull()?.takeIf { it.kind == FilterKind.Tag && field.text.isBlank() },
                        onTag = { tag ->
                            onRemember()
                            close { pick.onOpenTag(tag) }
                        },
                        onPick = { picked(onPick(it)) },
                        onOpenEvent = { key ->
                            onRemember()
                            close { pick.onOpenEvent(key) }
                        },
                        recents = recents,
                    )
                }
            } else if (recents != null) {
                Column(above.verticalScroll(rememberScrollState()).padding(horizontal = 6.dp + listMargin(), vertical = 6.dp).testTag("search-recents")) { recents() }
            }
            if (turned == null && typed && shows && results.suggested.isNotEmpty()) {
                Suggested(results.suggested, onPick = { picked(onSuggest(it)) })
            }
            if (chips.isNotEmpty()) FilterChips(chips, onUnpick)
            Row(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 56.dp)
                    .padding(start = 18.dp, end = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Lead { Ico(LucidePaths.Search, c.mutedForeground, 20.dp) }
                val placeholder = stringResource(R.string.search_placeholder)
                BasicTextField(
                    value = field,
                    onValueChange = {
                        val changed = it.text != field.text
                        field = it
                        if (changed) page = null
                        // (Commands only, after a ">": nothing for the core to search.)
                        if (changed) onType(if (commandsOnly(it.text)) "" else it.text)
                    },
                    singleLine = true,
                    textStyle = Type.input.copy(color = c.foreground),
                    cursorBrush = SolidColor(c.primary),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                    keyboardActions = KeyboardActions(onSearch = {
                        if (!commandsOnly(field.text)) onRemember()
                        turn(null)
                        // A keyboard goes on to what's found; on the screen's own, only that one goes.
                        if (!focusManager.moveFocus(FocusDirection.Down)) focusManager.clearFocus()
                    }),
                    modifier = Modifier.weight(1f).focusRequester(focus).onFocusChanged { writing = it.isFocused }.testTag("search-input"),
                    decorationBox = { inner ->
                        Box {
                            if (field.text.isEmpty()) Txt(placeholder, Type.input, c.mutedForeground)
                            inner()
                            // Unseen, after what's typed: its name for TalkBack ([SheetField]).
                            if (field.text.isNotEmpty()) Txt(placeholder, Type.input, Color.Transparent)
                        }
                    },
                )
                val filterLabel = stringResource(R.string.search_filter)
                PressBox(
                    onClick = { turn(if (page == null) FilterPage(null) else null) },
                    modifier = Modifier.size(48.dp).testTag("search-filter-button").semantics {
                        contentDescription = filterLabel
                        toggleableState = ToggleableState(page != null)
                    },
                    shape = CircleShape,
                    fill = if (page != null) c.state else Color.Transparent,
                ) {
                    Ico(LucidePaths.ListFilter, if (page != null) c.stateForeground else c.mutedForeground, 20.dp)
                }
                // The X takes the words and the filters away; with none it closes the search.
                val empty = field.text.isEmpty() && chips.isEmpty()
                val xLabel = stringResource(if (empty) R.string.search_close else R.string.action_clear)
                PressBox(
                    onClick = {
                        if (empty) {
                            close()
                        } else {
                            chips.forEach(onUnpick)
                            type("")
                            focus.requestFocus()
                        }
                    },
                    modifier = Modifier.size(48.dp).testTag(if (empty) "search-close" else "search-clear").semantics { contentDescription = xLabel },
                    shape = CircleShape,
                ) {
                    Ico(LucidePaths.X, c.mutedForeground, 20.dp)
                }
            }
        }
    }
}

/**
 * What a typed search found: lists, tasks, then the [commands] that match; or that nothing was.
 * [model] is null when only commands are asked for (a leading `>`). [tag]: the one filter on is
 * this tag, whose page the first row opens. [recents]: what's under the open task's actions.
 */
@Composable
fun SearchResultList(
    model: SearchModel?,
    onOpenTask: (TaskRow) -> Unit,
    onOpenList: (String) -> Unit,
    onTag: (String) -> Unit,
    onPick: (FilterOption) -> Unit,
    commands: List<PaletteCommand> = emptyList(),
    onCommand: (PaletteCommand) -> Unit = {},
    taskActions: List<PaletteCommand> = emptyList(),
    onOpenEvent: (String) -> Unit = {},
    tag: FilterOption? = null,
    recents: (@Composable () -> Unit)? = null,
) {
    val c = LocalColors.current
    // (While a filter is typed, no commands: only what can follow it.)
    val cmds = if (model?.picking == true) emptyList() else commands
    val nothing = model == null || model.none && model.options.isEmpty() || model.picking && model.options.isEmpty()
    if (nothing && cmds.isEmpty() && taskActions.isEmpty()) {
        Txt(
            stringResource(R.string.search_none),
            Type.body,
            c.mutedForeground,
            Modifier.fillMaxWidth().padding(vertical = 28.dp).announced().testTag("search-none"),
            align = TextAlign.Center,
        )
        return
    }
    val relatedLabel = stringResource(R.string.search_related)
    val eventsLabel = stringResource(R.string.search_events)
    val commandsLabel = stringResource(R.string.cmd_group_commands)
    val taskLabel = stringResource(R.string.cmd_group_task)
    LazyColumn(Modifier.fillMaxWidth(), contentPadding = PaddingValues(horizontal = listMargin())) {
        // Nothing typed: the open task's actions (the web's "This task").
        if (taskActions.isNotEmpty()) {
            heading("task", taskLabel)
            items(taskActions, key = { "command:" + it.id }) { cmd -> CommandRow(cmd, onRun = { onCommand(cmd) }) }
        }
        if (recents != null) {
            item(key = "recents") { Column(Modifier.testTag("search-recents")) { recents() } }
        }
        if (tag != null) {
            item(key = "tag") {
                // @feature:tags.view
                SearchRow("search-open-tag", onClick = { onTag(tag.name) }) {
                    Lead { Dot(tag.color, size = DotSize.Row) }
                    Txt(stringResource(R.string.search_open_tag, "#${tag.name}"), Type.row, c.foreground, Modifier.weight(1f))
                    Ico(LucidePaths.ChevronRight, c.mutedForeground, 18.dp)
                }
            }
        }
        if (model != null) found(model, relatedLabel, onOpenTask, onOpenList, onPick)
        // After the tasks, as the web's (zwPKuwNj).
        // @feature:search.events
        if (model != null && !model.picking && model.events.isNotEmpty()) {
            heading("events", eventsLabel)
            items(model.events, key = { "event:" + it.key }, contentType = { "event" }) { e -> EventHitRow(e, onOpen = { onOpenEvent(e.key) }) }
        }
        if (cmds.isNotEmpty()) {
            heading("commands", commandsLabel)
            items(cmds, key = { "command:" + it.id }) { cmd -> CommandRow(cmd, onRun = { onCommand(cmd) }) }
        }
    }
}

/** The search's own results: what can follow a filter, then lists and tasks (their marks tell them apart), then the related ones. */
private fun LazyListScope.found(
    model: SearchModel,
    relatedLabel: String,
    onOpenTask: (TaskRow) -> Unit,
    onOpenList: (String) -> Unit,
    onPick: (FilterOption) -> Unit,
) {
    items(model.options, key = { "option:" + it.token }) { o -> OptionRow(o, onPick = { onPick(o) }) }
    if (model.picking) return
    items(model.lists, key = { "list:" + it.id }) { l -> ListHitRow(l, onOpen = { onOpenList(l.id) }) }
    items(model.tasks, key = { "task:" + it.task.id }, contentType = { "task" }) { hit ->
        TaskLine(hit, side = hit.task.listName.orEmpty(), onOpen = { onOpenTask(hit.task) })
    }
    // @feature:search.by-meaning
    if (model.related.isNotEmpty()) {
        heading("related", relatedLabel)
        items(model.related, key = { "related:" + it.task.id }, contentType = { "task" }) { hit ->
            TaskLine(hit, side = hit.task.listName.orEmpty(), onOpen = { onOpenTask(hit.task) })
        }
    }
}

/** A command: its icon and its words; a tap runs it. */
@Composable
private fun CommandRow(command: PaletteCommand, onRun: () -> Unit) {
    SearchRow("search-command-${command.id}", onRun) {
        Lead { GlyphMark(command.icon, LocalColors.current.mutedForeground) }
        Txt(command.label, Type.row, LocalColors.current.foreground, Modifier.weight(1f))
    }
}

private fun LazyListScope.heading(key: String, label: String) {
    item(key = "head:$key", contentType = "head") { GroupHeading(label) }
}

@Composable
private fun GroupHeading(label: String) {
    Txt(label, Type.label, LocalColors.current.mutedForeground, Modifier.padding(start = 12.dp, top = 12.dp, bottom = 4.dp).semantics { heading() })
}

@Composable
private fun ContextLine(context: com.ensydo.nativeapp.screens.search.Context, more: Int) {
    val c = LocalColors.current
    Row(Modifier.testTag("search-context"), verticalAlignment = Alignment.CenterVertically) {
        val (icon, label) = when (val s = context.source) {
            Source.Body -> LucidePaths.NotebookText to stringResource(R.string.search_in_description)
            is Source.Checklist -> LucidePaths.ListChecks to stringResource(R.string.search_in_checklist)
            // (Its dot, below.)
            is Source.Tag -> null to stringResource(R.string.search_in_tag)
            // The name found is the text itself: said once.
            is Source.File -> LucidePaths.Paperclip to s.name.takeIf { it != context.text }
            // Who wrote it, and when (below).
            is Source.Comment -> null to null
        }
        (context.source as? Source.Comment)?.let { s ->
            Row(Modifier.testTag("search-context-source"), verticalAlignment = Alignment.CenterVertically) {
                val name = when {
                    s.you -> stringResource(R.string.comment_you)
                    s.name.isEmpty() -> stringResource(R.string.comment_someone)
                    else -> s.name
                }
                s.face?.let {
                    PersonAvatar(it, with(LocalDensity.current) { 16.sp.toDp() }, FaceLetters)
                    Spacer(Modifier.width(4.dp))
                }
                Txt(name, Type.xs.copy(fontWeight = FontWeight.Medium), c.foreground, Modifier.widthIn(max = 128.dp))
                Txt(" · " + timeAgo(s.ago), Type.xs, c.mutedForeground)
            }
            Spacer(Modifier.width(6.dp))
        }
        (context.source as? Source.Tag)?.let {
            Dot(it.color)
            Spacer(Modifier.width(4.dp))
        }
        if (icon != null) {
            Ico(icon, c.mutedForeground, 12.dp)
            Spacer(Modifier.width(4.dp))
        }
        if (label != null) {
            Txt(label, Type.xs, c.mutedForeground, Modifier.widthIn(max = 128.dp))
            Spacer(Modifier.width(6.dp))
        }
        val box = (context.source as? Source.Checklist)?.let { if (it.done) "☑ " else "☐ " }.orEmpty()
        Marked(
            text = box + context.text,
            marks = context.marks.map { Mark(it.start + box.length, it.end + box.length) },
            style = Type.xs,
            color = c.mutedForeground,
            modifier = Modifier.weight(1f, fill = false),
        )
        if (more > 0) {
            Spacer(Modifier.width(6.dp))
            Txt("+$more", Type.xs, c.mutedForeground, Modifier.testTag("search-more-matches"))
        }
    }
}

/** How long ago, worded in the user's language as the web's `Intl.RelativeTimeFormat` does it; null is just now. */
@Composable
internal fun timeAgo(ago: Ago?): String {
    if (ago == null) return stringResource(R.string.time_just_now)
    val unit = when (ago.unit) {
        Ago.Unit.Day -> RelativeDateTimeFormatter.RelativeUnit.DAYS
        Ago.Unit.Hour -> RelativeDateTimeFormatter.RelativeUnit.HOURS
        Ago.Unit.Minute -> RelativeDateTimeFormatter.RelativeUnit.MINUTES
    }
    val locale = LocalConfiguration.current.locales[0]
    return RelativeDateTimeFormatter.getInstance(locale).format(ago.count.toDouble(), RelativeDateTimeFormatter.Direction.LAST, unit)
}

/** A search run before; a tap runs it again. */
// @feature:search.recent
@Composable
private fun RecentSearchRow(search: RecentSearch, onSearch: (RecentSearch) -> Unit) {
    SearchRow("search-recent-search", onClick = { onSearch(search) }) {
        Lead { Ico(LucidePaths.History, LocalColors.current.mutedForeground, 18.dp) }
        Txt(searchLabel(search), Type.row, LocalColors.current.foreground, Modifier.weight(1f))
    }
}

/** What a recent search reads as: its filters, then its words. */
@Composable
private fun searchLabel(s: RecentSearch): String =
    (s.chips.map { if (it.kind == FilterKind.Tag) "#" + filterName(it) else filterName(it) } + s.words).filter { it.isNotBlank() }.joinToString(" ")

/** What a filter is called: the tag, list or person, or the status, in the user's language. */
@Composable
private fun filterName(o: FilterOption): String = when {
    o.kind == FilterKind.Person && o.you -> stringResource(R.string.comment_you)
    o.kind == FilterKind.Status -> stringResource(if (o.token == "is:done") R.string.search_done else R.string.search_status_open)
    o.kind == FilterKind.List && o.name.isEmpty() -> stringResource(R.string.untitled)
    else -> o.name
}

private fun kindIcon(kind: FilterKind) = when (kind) {
    FilterKind.Tag -> LucidePaths.Tag
    FilterKind.List -> LucidePaths.ListChecks
    FilterKind.Person -> LucidePaths.User
    FilterKind.Status -> LucidePaths.CircleCheck
}

@Composable
private fun kindLabel(kind: FilterKind) = stringResource(
    when (kind) {
        FilterKind.Tag -> R.string.search_filter_tag
        FilterKind.List -> R.string.search_filter_list
        FilterKind.Person -> R.string.search_filter_person
        FilterKind.Status -> R.string.search_filter_status
    },
)

/** The filters on, as chips; a tap takes one off. */
// @feature:search.filters
@Composable
private fun FilterChips(chips: List<FilterOption>, onUnpick: (FilterOption) -> Unit) {
    val c = LocalColors.current
    ChipLine("search-filters") {
        items(chips, key = { "on:" + it.token }) { o ->
            val remove = stringResource(R.string.search_remove_filter, kindLabel(o.kind) + " " + filterName(o))
            FilterChip(
                selected = true,
                onClick = { onUnpick(o) },
                label = { Txt(filterName(o), Type.row, c.stateForeground, Modifier.widthIn(max = ChipWords), maxLines = 1) },
                leadingIcon = { OptionMark(o, c.stateForeground) },
                trailingIcon = { Ico(LucidePaths.X, c.stateForeground, 16.dp) },
                modifier = Modifier.testTag("search-filter-chip").semantics { contentDescription = remove },
                colors = FilterChipDefaults.filterChipColors(selectedContainerColor = c.state),
                border = filterChipBorder(true),
            )
        }
    }
}

/** The filters the words typed could mean, right above the field: a tap puts one on in their place. */
// @feature:search.filters
@Composable
private fun Suggested(suggested: List<Suggestion>, onPick: (Suggestion) -> Unit) {
    ChipLine("search-suggested") {
        item(key = "label") { Txt(stringResource(R.string.search_only_show), Type.label, LocalColors.current.mutedForeground, Modifier.padding(end = 4.dp)) }
        items(suggested, key = { it.option.token }) { s -> OfferedChip(s.option, "search-suggested-filter") { onPick(s) } }
    }
}

/** One line of chips that scrolls sideways. */
@Composable
private fun ChipLine(tag: String, content: LazyListScope.() -> Unit) {
    LazyRow(
        Modifier.fillMaxWidth().testTag(tag),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
        contentPadding = PaddingValues(horizontal = 18.dp),
        content = content,
    )
}

/** The most a chip's words take: longer ones are cut. */
private val ChipWords = 200.dp

/** A filter to put on, as a chip. */
@Composable
private fun OfferedChip(option: FilterOption, tag: String, onPick: () -> Unit) {
    val c = LocalColors.current
    val name = filterName(option)
    val label = kindLabel(option.kind) + " " + name
    FilterChip(
        selected = false,
        onClick = onPick,
        label = { Txt(name, Type.row, c.foreground, Modifier.widthIn(max = ChipWords), maxLines = 1) },
        leadingIcon = { OptionMark(option) },
        modifier = Modifier.testTag(tag).semantics { contentDescription = label },
        colors = FilterChipDefaults.filterChipColors(containerColor = c.fillQuiet),
        border = filterChipBorder(false),
    )
}

/** A filter's mark: the person's face, the tag's colour, the list's icon, else its kind's. */
@Composable
private fun OptionMark(option: FilterOption, mono: Color? = null) {
    val face = option.face
    when {
        face != null -> PersonAvatar(face, 16.dp, FaceLetters)
        option.kind == FilterKind.Tag -> Dot(option.color, size = DotSize.Row, ink = mono)
        else -> FoundMark(option.mark, kindIcon(option.kind), mono)
    }
}

/** A tag as the filter the core reads it back as. */
private fun tagOption(tag: String, color: String? = null) = FilterOption(FilterKind.Tag, FilterKind.Tag.prefix + tag, tag, color = color)

/** A page of the filter button: the kinds of filter ([kind] null), or every filter of one. */
@Immutable
data class FilterPage(val kind: FilterKind?) {
    /** The page Back goes to (null: what was found). */
    val up get() = if (kind == null) null else FilterPage(null)
}

/** The filter button's pages, in the results' place: the kinds, then all of a kind's ([options]; null: not read yet); one picked goes on. */
// @feature:search.filters
@Composable
internal fun FilterPages(page: FilterPage, options: List<FilterOption>?, onTurn: (FilterPage?) -> Unit, onPick: (FilterOption) -> Unit, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    Column(modifier.padding(horizontal = 6.dp + listMargin(), vertical = 6.dp).testTag("search-filter-page")) {
        // (The arrow over the rows' icons, the title over their words.)
        Row(Modifier.offset(x = (-2).dp), verticalAlignment = Alignment.CenterVertically) {
            val back = stringResource(R.string.action_back)
            PressBox(
                onClick = { onTurn(page.up) },
                modifier = Modifier.size(48.dp).testTag("search-filter-back").semantics { contentDescription = back },
                shape = CircleShape,
            ) {
                Ico(LucidePaths.ArrowLeft, c.mutedForeground, 20.dp)
            }
            val title = page.kind?.let { kindLabel(it) } ?: stringResource(R.string.search_filter_by)
            Txt(title, Type.row.copy(fontWeight = FontWeight.Medium), c.foreground, Modifier.weight(1f).offset(x = (-2).dp).semantics { heading() })
        }
        if (page.kind == null) {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                for (kind in FilterKind.entries) {
                    SearchRow("search-filter-kind", onClick = { onTurn(FilterPage(kind)) }) {
                        Lead { Ico(kindIcon(kind), c.mutedForeground, 18.dp) }
                        Txt(kindLabel(kind), Type.row, c.foreground, Modifier.weight(1f))
                        Ico(LucidePaths.ChevronRight, c.mutedForeground, 18.dp)
                    }
                }
            }
        } else if (options?.isEmpty() == true) {
            Txt(stringResource(R.string.search_filter_empty), Type.body, c.mutedForeground, Modifier.padding(horizontal = 12.dp, vertical = 14.dp))
        } else if (options != null) {
            LazyColumn(Modifier.fillMaxWidth()) {
                items(options, key = { it.token }) { o -> OptionRow(o, onPick = { onPick(o) }) }
            }
        }
    }
}

/** A filter to put on; a tap makes it a chip. */
// @feature:search.filters
@Composable
private fun OptionRow(option: FilterOption, onPick: () -> Unit) {
    SearchRow("search-suggestion", onPick) {
        Lead { OptionMark(option) }
        Txt(filterName(option), Type.row, LocalColors.current.foreground, maxLines = 1)
    }
}

/** A list's own icon in its colour; [fallback], quiet, for what has none. */
@Composable
private fun FoundMark(mark: HitMark?, fallback: List<String>, mono: Color? = null) =
    if (mark == null) Ico(fallback, mono ?: LocalColors.current.mutedForeground, 16.dp) else ListMark(mark.inbox, mark.color, mark.glyph, 16.dp, mono)

/** A found list; the section whose name matched, when it was a section's. */
@Composable
private fun ListHitRow(hit: ListHit, onOpen: () -> Unit) {
    val c = LocalColors.current
    SearchRow("search-list", onOpen) {
        Lead { FoundMark(hit.mark, LucidePaths.List) }
        Column {
            Txt(hit.name.ifEmpty { stringResource(R.string.untitled) }, Type.row, c.foreground)
            hit.section?.let { Txt(stringResource(R.string.search_list_section, it), Type.xs, c.mutedForeground) }
        }
    }
}

/** The tags, a tap filters by one: on a line that scrolls, or [all] under each other. */
// @feature:search.filters
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TagChips(tags: List<String>, colors: Map<String, String>, all: Boolean, onTag: (String) -> Unit) {
    if (all) {
        FlowRow(Modifier.fillMaxWidth().padding(horizontal = 12.dp).testTag("search-tags"), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            for (tag in tags) OfferedChip(tagOption(tag, colors[tag]), "search-tag") { onTag(tag) }
        }
    } else {
        LazyRow(
            Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("search-tags"),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically,
            // Over the bar the + covers the line's end: the last tag scrolls clear of it.
            contentPadding = PaddingValues(start = 12.dp, end = 76.dp),
        ) {
            items(tags, key = { it }) { tag -> OfferedChip(tagOption(tag, colors[tag]), "search-tag") { onTag(tag) } }
        }
    }
}

/** [text] with [marks] on the found words (`bg-highlight`). */
@Composable
private fun Marked(
    text: String,
    marks: List<Mark>,
    style: androidx.compose.ui.text.TextStyle,
    color: androidx.compose.ui.graphics.Color,
    modifier: Modifier = Modifier,
) {
    val c = LocalColors.current
    val annotated = remember(text, marks, c) { marked(text, marks, SpanStyle(background = c.highlight, color = c.foreground)) }
    BasicText(annotated, modifier, style.copy(color = color), overflow = TextOverflow.Ellipsis, maxLines = 1, softWrap = false)
}

internal fun marked(text: String, marks: List<Mark>, style: SpanStyle): AnnotatedString = buildAnnotatedString {
    append(text)
    for (m in marks) {
        val start = m.start.coerceIn(0, text.length)
        val end = m.end.coerceIn(start, text.length)
        if (end > start) addStyle(style, start, end)
    }
}
