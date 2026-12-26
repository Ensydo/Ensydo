package com.ensydo.nativeapp.ui

import android.icu.text.RelativeDateTimeFormatter
import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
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
import androidx.compose.material3.HorizontalDivider
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.produceState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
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
import com.ensydo.nativeapp.ui.tokens.Radii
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
    /** One of the open task's commands (its card's): the app sends the core's event for that task. */
    val onTask: (CoreCommand) -> Unit = {},
    /** A found calendar event (its key): its details open. */
    val onOpenEvent: (String) -> Unit = {},
)

/**
 * The Search card the pill grows into: a field (tapping it lifts the real one with the keyboard),
 * and with nothing typed the recent searches, tasks and lists ([places], the core's) and the tags
 * (the web's `SearchRecents`).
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
        // A tag opens its view, as the web's search does (typing # filters by a tag instead).
        onTag = pick.onOpenTag,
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
                .height(44.dp)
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
 * With nothing typed: the searches run last, the tasks opened or added last here (the recently
 * changed ones fill up; [lastOpen] marked), the places opened last ([places]) and the tags.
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
    if (searches.isNotEmpty()) RecentSearches(searches, onSearch)
    if (model == null) return
    if (model.tasks.isNotEmpty()) {
        GroupHeading(stringResource(R.string.nav_recent_tasks))
        for (hit in model.tasks.take(RecentTasks.SHOWN)) RecentTaskRow(hit.task, lastOpen == hit.task.id) { onOpenTask(hit.task) }
    }
    if (places.isNotEmpty()) {
        GroupHeading(stringResource(R.string.nav_recent_lists))
        for (place in places.take(RecentTasks.SHOWN)) RecentPlaceRow(place) { onOpenPlace(place) }
    }
    if (model.tags.isNotEmpty()) {
        GroupHeading(stringResource(R.string.tags))
        TagChips(model.tags, onTag)
    }
}

/** A recent task: its title, and its list or that it was the one opened last. */
@Composable
private fun RecentTaskRow(task: TaskRow, last: Boolean, onOpen: () -> Unit) {
    val c = LocalColors.current
    PressBox(
        onClick = onOpen,
        modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp).testTag("search-task"),
        shape = RoundedCornerShape(EnsydoTokens.radius.row),
        contentAlignment = Alignment.CenterStart,
    ) {
        Row(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            val note = stringResource(R.string.note)
            val state = stringResource(if (task.done) R.string.search_done else R.string.search_status_open)
            Box(Modifier.size(20.dp), contentAlignment = Alignment.Center) {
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
            Spacer(Modifier.width(12.dp))
            Txt(
                task.title.ifEmpty { stringResource(R.string.untitled) },
                Type.row,
                if (task.done) c.mutedForeground else c.foreground,
                Modifier.weight(1f),
            )
            val side = if (last) stringResource(R.string.search_last_open) else task.listName.orEmpty()
            if (side.isNotEmpty()) {
                Txt(side, Type.xs, c.mutedForeground, Modifier.padding(start = 12.dp).widthIn(max = 130.dp))
            }
        }
    }
}

/** A place opened last: its icon and name, as the bar's strip shows it. */
@Composable
private fun RecentPlaceRow(place: BarChoice, onOpen: () -> Unit) {
    PressBox(
        onClick = onOpen,
        modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp).testTag("search-place"),
        shape = RoundedCornerShape(EnsydoTokens.radius.row),
        contentAlignment = Alignment.CenterStart,
    ) {
        Row(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            PlaceMark(place, null)
            Spacer(Modifier.width(12.dp))
            Txt(placeLabel(place), Type.row, LocalColors.current.foreground, Modifier.weight(1f))
        }
    }
}

/**
 * The lifted search: the field floats just above the keyboard (the bar is gone), the results
 * stack above it in a card and follow what's typed. Back, a tap outside or picking a result
 * closes it. [recents]: with nothing typed it shows what the bar's card does (the bar trial has no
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
        onDispose { search.release() }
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
            onPick = search::pick,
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
 * [FloatSearch] drawn from its model: the results of the newest text the core has read. The
 * filters on ([chips]) sit above the field with the kinds to add; [onPick] makes an option a chip
 * and answers the words left in the field. [searches]: the searches run last, shown with the recent
 * tasks and the tags while nothing is typed; null: nothing is.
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
) {
    val motion = LocalMotion.current
    val c = LocalColors.current
    val focus = remember { FocusRequester() }
    val focusManager = LocalFocusManager.current
    val scope = rememberCoroutineScope()
    var field by remember { mutableStateOf(TextFieldValue(initial, TextRange(initial.length))) }
    // How the filters work, above the field in the results' place (the web's filter button).
    var help by remember { mutableStateOf(false) }
    val lift = remember { Animatable(if (animate) 0f else 1f) }
    var closing by remember { mutableStateOf(false) }
    val peek = rememberBackPeek(cardBackStyle())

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

    fun type(text: String) {
        help = false
        field = TextFieldValue(text, TextRange(text.length))
        onType(text)
    }

    // A kind starts its filter at the end of the field: what can follow it shows.
    fun start(kind: FilterKind) {
        val words = field.text.trimEnd()
        type((if (words.isEmpty()) "" else "$words ") + kind.prefix)
        focus.requestFocus()
    }

    fun picked(option: FilterOption) {
        val words = onPick(option)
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

    Box(Modifier.fillMaxSize()) {
        Box(
            Modifier
                .fillMaxSize()
                .graphicsLayer { alpha = lift.value * peek.veil }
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
                .padding(start = 12.dp, end = 12.dp, bottom = 8.dp)
                .peekBack(peek) { TransformOrigin(0.5f, 1f) }
                .graphicsLayer {
                    alpha = lift.value
                    translationY = (1f - lift.value) * 80.dp.toPx()
                },
        ) {
            // Results once something is typed or filtered (with nothing, the bar's card shows the
            // recent ones), or what can follow a filter being typed.
            val typed = field.text.isNotBlank() || chips.isNotEmpty()
            // The commands what's typed asks for (none while filtering by a chip), matched off the main thread.
            // @feature:views.command-palette
            val match = LocalTextMatch.current
            val all = if (match != null) paletteCommands(commands) else emptyList()
            val only = match != null && chips.isEmpty() && commandsOnly(field.text)
            // (Paired with the text they're for: the commands of an older text aren't shown.)
            val matched by produceState("" to emptyList<PaletteCommand>(), all, field.text, chips.isEmpty(), match) {
                value = field.text to if (match != null && chips.isEmpty()) foundCommands(all, field.text, match) else emptyList()
            }
            val ready = matched.first == field.text
            val found = if (ready) matched.second else emptyList()
            val shows = !only && model != null && (!model.recent || model.options.isNotEmpty())
            // With nothing typed, the open task's actions on top (Move to is found by typing), as the web's.
            val taskActions = if (typed || only) emptyList() else all.filter { it.forTask && it.listed }
            if (help) {
                FilterHelp(onKind = ::start)
                Spacer(Modifier.height(8.dp))
            } else if (typed && (shows || only && ready || found.isNotEmpty()) || taskActions.isNotEmpty()) {
                Box(
                    Modifier
                        .weight(1f, fill = false)
                        .fillMaxWidth()
                        .drawShadowBehind(c, 22.dp)
                        .background(c.popover, RoundedCornerShape(EnsydoTokens.radius.popover))
                        .clip(RoundedCornerShape(EnsydoTokens.radius.popover))
                        .padding(6.dp)
                        .testTag("search-results"),
                ) {
                    SearchResultList(
                        model = model.takeIf { shows && typed },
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
                        // A tag: its view, as the web's search opens it (typing # filters by a tag instead).
                        onTag = { tag ->
                            onRemember()
                            close { pick.onOpenTag(tag) }
                        },
                        onPick = ::picked,
                        onOpenEvent = { key ->
                            onRemember()
                            close { pick.onOpenEvent(key) }
                        },
                    )
                }
                Spacer(Modifier.height(8.dp))
            }
            val recent = model?.takeIf { !typed && it.recent && !help }
            if (searches != null && recent != null && (searches.isNotEmpty() || recent.tasks.isNotEmpty() || places.isNotEmpty() || recent.tags.isNotEmpty())) {
                Column(
                    Modifier
                        .weight(1f, fill = false)
                        .fillMaxWidth()
                        .drawShadowBehind(c, 22.dp)
                        .background(c.popover, RoundedCornerShape(EnsydoTokens.radius.popover))
                        .clip(RoundedCornerShape(EnsydoTokens.radius.popover))
                        .verticalScroll(rememberScrollState())
                        .padding(6.dp)
                        .testTag("search-recents"),
                ) {
                    RecentContent(
                        model = recent,
                        searches = searches,
                        places = places,
                        lastOpen = lastOpen,
                        onOpenTask = { t -> close { pick.onOpenTask(t) } },
                        onOpenPlace = { p -> close { pick.onOpenPlace(p) } },
                        // A recent search runs again: its words back in the field.
                        onSearch = { s ->
                            field = TextFieldValue(s.words, TextRange(s.words.length))
                            onSearch(s)
                        },
                        onTag = { tag -> close { pick.onOpenTag(tag) } },
                    )
                }
                Spacer(Modifier.height(8.dp))
            }
            Column(
                Modifier
                    .fillMaxWidth()
                    .drawShadowBehind(c, 26.dp)
                    .background(c.popover, RoundedCornerShape(EnsydoTokens.radius.island)),
            ) {
            FilterChips(
                chips = chips,
                onUnpick = onUnpick,
                onKind = ::start,
            )
            Row(
                Modifier
                    .fillMaxWidth()
                    .height(52.dp)
                    .padding(start = 16.dp, end = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Ico(LucidePaths.Search, c.mutedForeground, 20.dp)
                Spacer(Modifier.width(10.dp))
                val placeholder = stringResource(R.string.search_placeholder)
                BasicTextField(
                    value = field,
                    onValueChange = {
                        val changed = it.text != field.text
                        field = it
                        if (changed) help = false
                        // (Commands only, after a ">": nothing for the core to search.)
                        if (changed) onType(if (commandsOnly(it.text)) "" else it.text)
                    },
                    singleLine = true,
                    textStyle = Type.input.copy(color = c.foreground),
                    cursorBrush = SolidColor(c.primary),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                    keyboardActions = KeyboardActions(onSearch = {
                        if (!commandsOnly(field.text)) onRemember()
                        help = false
                        // A keyboard goes on to what's found; on the screen's own, only that one goes.
                        if (!focusManager.moveFocus(FocusDirection.Down)) focusManager.clearFocus()
                    }),
                    modifier = Modifier.weight(1f).focusRequester(focus).testTag("search-input"),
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
                    onClick = { help = !help },
                    modifier = Modifier.size(40.dp).testTag("search-filter-button").semantics {
                        contentDescription = filterLabel
                        toggleableState = ToggleableState(help)
                    },
                    shape = CircleShape,
                    fill = if (help) c.state else Color.Transparent,
                ) {
                    Ico(LucidePaths.ListFilter, if (help) c.stateForeground else c.mutedForeground, 20.dp)
                }
                // With words typed the X empties the field, as the web's; with none it closes the search.
                val empty = field.text.isEmpty()
                val xLabel = stringResource(if (empty) R.string.search_close else R.string.action_clear)
                PressBox(
                    onClick = {
                        if (empty) {
                            close()
                        } else {
                            type("")
                            focus.requestFocus()
                        }
                    },
                    modifier = Modifier.size(40.dp).testTag(if (empty) "search-close" else "search-clear").semantics { contentDescription = xLabel },
                    shape = CircleShape,
                ) {
                    Ico(LucidePaths.X, c.mutedForeground, 20.dp)
                }
            }
            }
        }
    }
}

/**
 * What a typed search found, in the web's order: tags, lists, tasks, then the [commands] that
 * match; or that nothing was. [model] is null when only commands are asked for (a leading `>`).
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
    val tagsLabel = stringResource(R.string.tags)
    val listsLabel = stringResource(R.string.nav_lists)
    val tasksLabel = stringResource(R.string.tool_tasks)
    val relatedLabel = stringResource(R.string.search_related)
    val eventsLabel = stringResource(R.string.search_events)
    val commandsLabel = stringResource(R.string.cmd_group_commands)
    val taskLabel = stringResource(R.string.cmd_group_task)
    LazyColumn(Modifier.fillMaxWidth()) {
        // Nothing typed: the open task's actions (the web's "This task").
        if (taskActions.isNotEmpty()) {
            heading("task", taskLabel)
            items(taskActions, key = { "command:" + it.id }) { cmd -> CommandRow(cmd, onRun = { onCommand(cmd) }) }
        }
        if (model != null) found(model, tagsLabel, listsLabel, tasksLabel, relatedLabel, onOpenTask, onOpenList, onTag, onPick)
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

/** The search's own results: what can follow a filter, then tags, lists, tasks (the events follow). */
private fun LazyListScope.found(
    model: SearchModel,
    tagsLabel: String,
    listsLabel: String,
    tasksLabel: String,
    relatedLabel: String,
    onOpenTask: (TaskRow) -> Unit,
    onOpenList: (String) -> Unit,
    onTag: (String) -> Unit,
    onPick: (FilterOption) -> Unit,
) {
    items(model.options, key = { "option:" + it.token }) { o -> OptionRow(o, onPick = { onPick(o) }) }
    if (model.picking) return
    if (model.tags.isNotEmpty()) {
        heading("tags", tagsLabel)
        item(key = "tag-chips") { TagChips(model.tags, onTag) }
    }
    if (model.lists.isNotEmpty()) {
        heading("lists", listsLabel)
        items(model.lists, key = { "list:" + it.id }) { l -> ListHitRow(l, onOpen = { onOpenList(l.id) }) }
    }
    if (model.tasks.isNotEmpty()) {
        heading("tasks", tasksLabel)
        items(model.tasks, key = { "task:" + it.task.id }, contentType = { "task" }) { hit ->
            HitRow(hit, onOpen = { onOpenTask(hit.task) })
        }
    }
    // @feature:search.by-meaning
    if (model.related.isNotEmpty()) {
        heading("related", relatedLabel)
        items(model.related, key = { "related:" + it.task.id }, contentType = { "task" }) { hit ->
            HitRow(hit, onOpen = { onOpenTask(hit.task) })
        }
    }
}

/** A command: its icon and its words; a tap runs it. */
@Composable
private fun CommandRow(command: PaletteCommand, onRun: () -> Unit) {
    PressBox(
        onClick = onRun,
        modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp).testTag("search-command-${command.id}"),
        shape = RoundedCornerShape(EnsydoTokens.radius.row),
        contentAlignment = Alignment.CenterStart,
    ) {
        Row(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            GlyphMark(command.icon, LocalColors.current.mutedForeground)
            Spacer(Modifier.width(12.dp))
            Txt(command.label, Type.row, LocalColors.current.foreground, Modifier.weight(1f))
        }
    }
}

private fun LazyListScope.heading(key: String, label: String) {
    item(key = "head:$key", contentType = "head") { GroupHeading(label) }
}

@Composable
private fun GroupHeading(label: String) {
    Txt(label, Type.label, LocalColors.current.mutedForeground, Modifier.padding(start = 12.dp, top = 12.dp, bottom = 4.dp).semantics { heading() })
}

/** A found task: its title with the words marked, and where else they are. */
// @feature:search.search
@Composable
private fun HitRow(hit: Hit, onOpen: () -> Unit) {
    val c = LocalColors.current
    val untitled = stringResource(R.string.untitled)
    val done = stringResource(R.string.habit_state_done)
    PressBox(
        onClick = onOpen,
        modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp).semantics { if (hit.task.done) stateDescription = done }.testTag("search-task"),
        shape = RoundedCornerShape(EnsydoTokens.radius.row),
        contentAlignment = Alignment.CenterStart,
    ) {
        Column(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            val title = hit.task.title.ifEmpty { untitled }
            Marked(
                text = title,
                marks = if (hit.task.title.isEmpty()) emptyList() else hit.marks,
                style = Type.row,
                color = if (hit.task.done) c.mutedForeground else c.foreground,
            )
            hit.context?.let { ContextLine(it, hit.more) }
        }
    }
}

@Composable
private fun ContextLine(context: com.ensydo.nativeapp.screens.search.Context, more: Int) {
    val c = LocalColors.current
    Row(Modifier.testTag("search-context"), verticalAlignment = Alignment.CenterVertically) {
        val (icon, label) = when (val s = context.source) {
            Source.Body -> LucidePaths.NotebookText to stringResource(R.string.search_in_description)
            is Source.Checklist -> LucidePaths.ListChecks to stringResource(R.string.search_in_checklist)
            Source.Tag -> LucidePaths.Tag to stringResource(R.string.search_in_tag)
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

/** The searches run last, as one row of chips; a tap runs one again. */
// @feature:search.recent
@Composable
private fun RecentSearches(searches: List<RecentSearch>, onSearch: (RecentSearch) -> Unit) {
    val c = LocalColors.current
    LazyRow(
        Modifier.fillMaxWidth().padding(top = 8.dp).testTag("search-recent-searches"),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        contentPadding = PaddingValues(horizontal = 12.dp),
    ) {
        items(searches, key = { s -> s.chips.joinToString("") { it.token + " " } + s.words }) { s ->
            PressBox(
                onClick = { onSearch(s) },
                modifier = Modifier.heightIn(min = 32.dp).testTag("search-recent-search"),
                shape = RoundedCornerShape(Radii.radiusPill),
                fill = c.fillQuiet,
            ) {
                Row(Modifier.padding(start = 10.dp, end = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Ico(LucidePaths.History, c.mutedForeground, 14.dp)
                    Spacer(Modifier.width(6.dp))
                    Txt(searchLabel(s), Type.meta, c.foreground)
                }
            }
        }
    }
}

/** What a recent search reads as: its chips as typed, then its words. */
@Composable
private fun searchLabel(s: RecentSearch): String =
    (s.chips.map { it.kind.prefix + filterName(it) } + s.words).filter { it.isNotBlank() }.joinToString(" ")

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

/**
 * The filters on, as chips (a tap takes one off), then the kinds of filter to add (a tap starts
 * one in the field: `#`, `in:`, `@`, `is:`).
 */
// @feature:search.filters
@Composable
private fun FilterChips(chips: List<FilterOption>, onUnpick: (FilterOption) -> Unit, onKind: (FilterKind) -> Unit) {
    val c = LocalColors.current
    LazyRow(
        Modifier.fillMaxWidth().padding(top = 6.dp).testTag("search-filters"),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        contentPadding = PaddingValues(horizontal = 12.dp),
    ) {
        items(chips, key = { "on:" + it.token }) { o ->
            val label = o.kind.prefix + filterName(o)
            val remove = stringResource(R.string.search_remove_filter, label)
            FilterChip(
                selected = true,
                onClick = { onUnpick(o) },
                label = { Txt(label, Type.row, c.stateForeground, maxLines = 1) },
                trailingIcon = { Ico(LucidePaths.X, c.stateForeground, 16.dp) },
                modifier = Modifier.testTag("search-filter-chip").semantics { contentDescription = remove },
                colors = FilterChipDefaults.filterChipColors(selectedContainerColor = c.state),
                border = filterChipBorder(true),
            )
        }
        items(FilterKind.entries, key = { "kind:" + it.name }) { kind ->
            FilterChip(
                selected = false,
                onClick = { onKind(kind) },
                label = {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Txt(kindLabel(kind), Type.row, c.foreground)
                        Spacer(Modifier.width(4.dp))
                        Txt(kind.prefix, Type.row, c.mutedForeground)
                    }
                },
                leadingIcon = { Ico(kindIcon(kind), c.mutedForeground, 16.dp) },
                modifier = Modifier.testTag("search-filter-kind"),
                colors = FilterChipDefaults.filterChipColors(containerColor = c.fillQuiet),
                border = filterChipBorder(false),
            )
        }
    }
}

@Composable
private fun kindExample(kind: FilterKind) = stringResource(
    when (kind) {
        FilterKind.Tag -> R.string.search_filter_eg_tag
        FilterKind.List -> R.string.search_filter_eg_list
        FilterKind.Person -> R.string.search_filter_eg_person
        FilterKind.Status -> R.string.search_filter_eg_status
    },
)

/** The filter button's card (the web's `fs-filter-kinds`): the kinds with an example each, a tap starts one, and how the terms work. */
// @feature:search.filters
@Composable
internal fun ColumnScope.FilterHelp(onKind: (FilterKind) -> Unit) {
    val c = LocalColors.current
    Column(
        Modifier
            .weight(1f, fill = false)
            .fillMaxWidth()
            .drawShadowBehind(c, 22.dp)
            .background(c.popover, RoundedCornerShape(EnsydoTokens.radius.popover))
            .clip(RoundedCornerShape(EnsydoTokens.radius.popover))
            .verticalScroll(rememberScrollState())
            .padding(6.dp)
            .testTag("search-filter-help"),
    ) {
        GroupHeading(stringResource(R.string.search_filter_by))
        FilterKind.entries.forEach { kind ->
            PressBox(
                onClick = { onKind(kind) },
                modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp).testTag("search-filter-help-kind"),
                shape = RoundedCornerShape(EnsydoTokens.radius.row),
                contentAlignment = Alignment.CenterStart,
            ) {
                Row(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Ico(kindIcon(kind), c.mutedForeground, 20.dp)
                    Spacer(Modifier.width(12.dp))
                    Txt(kindLabel(kind), Type.row, c.foreground, Modifier.weight(1f))
                    Txt(kindExample(kind), Type.meta, c.mutedForeground)
                }
            }
        }
        HorizontalDivider(Modifier.padding(top = 4.dp))
        Column(Modifier.padding(horizontal = 12.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Txt(stringResource(R.string.search_filter_help_type), Type.meta, c.mutedForeground, maxLines = 6)
            Txt(stringResource(R.string.search_filter_help_example), Type.meta, c.mutedForeground, maxLines = 6)
            Txt(stringResource(R.string.search_filter_help_rule), Type.meta, c.mutedForeground, maxLines = 6)
        }
    }
}

/** What can follow the filter being typed; a tap makes it a chip. */
// @feature:search.filters
@Composable
private fun OptionRow(option: FilterOption, onPick: () -> Unit) {
    val c = LocalColors.current
    PressBox(
        onClick = onPick,
        modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp).testTag("search-suggestion"),
        shape = RoundedCornerShape(EnsydoTokens.radius.row),
        contentAlignment = Alignment.CenterStart,
    ) {
        Row(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            val face = option.face
            if (face != null) PersonAvatar(face, 16.dp, FaceLetters) else FoundMark(option.mark, kindIcon(option.kind))
            Spacer(Modifier.width(12.dp))
            Txt(filterName(option), Type.row, c.foreground, maxLines = 1)
        }
    }
}

/** A list's own icon in its colour; [fallback], quiet, for what has none. */
@Composable
private fun FoundMark(mark: HitMark?, fallback: List<String>) =
    if (mark == null) Ico(fallback, LocalColors.current.mutedForeground, 16.dp) else ListMark(mark.inbox, mark.color, mark.glyph, 16.dp)

/** A found list; the section whose name matched, when it was a section's. */
@Composable
private fun ListHitRow(hit: ListHit, onOpen: () -> Unit) {
    val c = LocalColors.current
    PressBox(
        onClick = onOpen,
        modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp).testTag("search-list"),
        shape = RoundedCornerShape(EnsydoTokens.radius.row),
        contentAlignment = Alignment.CenterStart,
    ) {
        Row(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            FoundMark(hit.mark, LucidePaths.List)
            Spacer(Modifier.width(12.dp))
            Column {
                Txt(hit.name.ifEmpty { stringResource(R.string.untitled) }, Type.row, c.foreground)
                hit.section?.let { Txt(stringResource(R.string.search_list_section, it), Type.xs, c.mutedForeground) }
            }
        }
    }
}

/** Tags as chips; a tap opens the tag's view. */
// @feature:tags.view
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TagChips(tags: List<String>, onTag: (String) -> Unit) {
    val c = LocalColors.current
    FlowRow(
        Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp).testTag("search-tags"),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        for (tag in tags) {
            PressBox(
                onClick = { onTag(tag) },
                modifier = Modifier.heightIn(min = 32.dp).testTag("search-tag"),
                shape = RoundedCornerShape(Radii.radiusPill),
                fill = c.fillQuiet,
            ) {
                Txt(tag, Type.meta, c.foreground, Modifier.padding(horizontal = 12.dp))
            }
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
