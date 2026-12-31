package com.ensydo.nativeapp.ui

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import com.ensydo.nativeapp.AddEnds
import com.ensydo.nativeapp.TaskRow
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.unit.dp
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import com.ensydo.nativeapp.core.BrowseArea
import com.ensydo.nativeapp.screens.list.ListModel
import com.ensydo.nativeapp.screens.onboarding.GetStartedViewModel
import com.ensydo.nativeapp.screens.routines.RoutineEditing
import com.ensydo.nativeapp.screens.routines.RoutineSpot
import com.ensydo.nativeapp.screens.tags.TagPage
import com.ensydo.nativeapp.ui.lucide.Archive
import com.ensydo.nativeapp.ui.lucide.Inbox

/** The destinations of the nav bar. Only the Inbox has data so far; the others show [NotYet]. */
enum class Place { Inbox, Today, Upcoming, Routines }

/** A card from the page header: ⋮ ([More]), a list's View options ([View]). */
/** What pops from the header: a page's ⋮, its View options; the calendar's ⋮ and the page in it with what it shows. */
enum class HeaderMenu { More, View, Calendar, CalendarLayers }

enum class SheetKind { NewList, EditList, NewArea, EditArea, Account, Arrange, ShareList }

/**
 * The screen's chrome state, shared by the bar, the list, the card and the sheets: which card or
 * sheet shows, where rows are (for the card's ride), and the one-shot row effects.
 */
@Stable
class Chrome {
    /** Signed out: past the first screen, on the pages that log in or create an account ([SignInPages]). */
    var signIn by mutableStateOf(false)

    var barCard by mutableStateOf<BarCard?>(null)

    /** A Share in a local profile: the name of what was to be shared, while its sheet says sharing needs sync ([SyncNeededHost]). */
    var syncNeeded by mutableStateOf<String?>(null)

    var holdMenu by mutableStateOf(false)

    /** The + is on the page: a message stands beside it, else as wide as the page ([MessageHost]). */
    var plusHere by mutableStateOf(true)

    /** How many messages (the undo toast, a routine's) show in the +'s row. */
    var messages by mutableIntStateOf(0)

    /** One does: the jump buttons, whose place it takes, step aside. */
    val messageUp: Boolean get() = messages > 0

    /** A page's own bar stands where the + is (the calendar's Plan): no + meanwhile. */
    var barOverPlus by mutableStateOf(false)

    /** + held's Section: a new section at the end of the list on screen, its name to type; null where the list can't get one (`canAddSection`). */
    var addSection by mutableStateOf<(() -> Unit)?>(null)

    /** What the page on screen adds, which + held offers in place of its own rows; null: those. */
    internal var addHere by mutableStateOf<List<AddPick>?>(null)

    /** + while it's dragged into the list. */
    val plus = PlusDrag().also { it.placed = { place != null || landing != null } }

    /** + shows once, by itself, that it can be dragged. */
    val plusDemo = PlusDemo()

    /** A page shows for a moment that it can be pulled down to search. */
    var pullHints = PullHints()

    /** + can be dragged into the rows on screen: [onPlusDrop] opens a new task's or note's card there (null: in the Inbox, whose target shows where [plusToInbox]). */
    var plusDrops = false
    var plusToInbox = false

    /** Taps on + count towards showing that it can be dragged ([PlusDemo]). */
    var plusTeaches = false

    /** The page is the Routines page: + dragged anywhere on it makes a routine; elsewhere only by its routines. */
    internal var plusRoutines = false

    /** A note can be added there too (not in Today or Upcoming). */
    var plusNotes = true

    /** A task can be added there too (not in the Notes view, which makes notes alone). */
    var plusTasks = true
    var onPlusDrop: (PlusDrop?) -> Unit = {}

    /** + held's Ask: what it will be, until Settings › Assist. */
    var askSoon by mutableStateOf(false)

    /** Ask's sheet (+ held's Ask, search's "Ask about your tasks"). */
    var askOpen by mutableStateOf(false)
    var searchLifted by mutableStateOf(false)
    var sheet by mutableStateOf<SheetKind?>(null)

    /** How many columns the window has (Columns.kt). */
    var columns by mutableIntStateOf(1)

    /** The list's column in a window with more than one (the root's px, across); null: the window's one column. */
    var listColumn by mutableStateOf<ClosedFloatingPointRange<Float>?>(null)

    /** How far the shown page's header buttons stand in from its column's side: their cards open under them. */
    var headSide by mutableStateOf(0.dp)
    private var front by mutableStateOf<CardRequest?>(null)

    /** The task that stays open beside the list while a new task's card is out over the list. */
    // @feature:tasks.open-details
    var under by mutableStateOf<CardRequest?>(null)
        private set

    /** The open card. Beside the list a task's stays under a new one's and is the open one again after it; another task's takes its place. */
    var card: CardRequest?
        get() = front
        set(next) {
            val was = front
            val same = was?.nonce == next?.nonce
            when {
                same -> {}
                next == null && under != null -> {
                    front = under
                    under = null
                    was?.hand?.left?.invoke()
                    return
                }
                next != null && next.task == null && was?.task != null && columns > 1 -> under = was
                else -> {
                    was?.hand?.left?.invoke()
                    if (next?.task != null) {
                        under?.hand?.left?.invoke()
                        under = null
                    }
                }
            }
            front = next
        }

    /** The open task, also under a new one's card. */
    val openTask: TaskRow? get() = (under ?: front)?.task

    /** The open card is a task's beside the list, which stays as it is; [cardOver]: it's over the list. */
    val cardBeside: Boolean get() = columns > 1 && front?.task != null
    val cardOver: Boolean get() = front != null && !cardBeside

    /** The card [nonce] is gone. */
    fun cardGone(nonce: Long) {
        if (front?.nonce == nonce) {
            card = null
            cardTaskId = null
        } else if (under?.nonce == nonce) {
            under = null
        }
    }

    /** The task whose row is hidden while its card is out (the card stands in for it). */
    var cardTaskId by mutableStateOf<String?>(null)

    /** The card goes at once, with no ride home: its task's row shows again. */
    fun dropCard() {
        under?.hand?.left?.invoke()
        under = null
        card = null
        cardTaskId = null
    }

    var headerMenu by mutableStateOf<HeaderMenu?>(null)

    /** The bar's place tapped while its page shows ([rememberPlaceAgain]); null: nothing more happens. */
    var placeAgain: TapAgain? = null

    /** The header has no room for its View button: ⋮ has View options then. */
    var viewInMore by mutableStateOf(false)

    /** The list page on screen (its ⋮ offers Edit, Archive and Delete), as the core's model has it. */
    var listShown by mutableStateOf<ListModel?>(null)

    /** The area Edit area's sheet is for (its ⋯ in Browse), as Browse has it. */
    var areaEditing by mutableStateOf<BrowseArea?>(null)
    /** A board's column in view, its section (`""`: none): the +'s new task goes at its end (the web's phone board). Null: no such column. */
    var boardSection: String? = null
    /** The list of the column in view; null: no board. */
    var boardList: (() -> LazyListState?)? = null
    /** A routine whose details the Routines page opens as it shows (a reminder's row was tapped); it clears it. */
    var openRoutine by mutableStateOf<String?>(null)
    /** The rows (the Routines page's switches) its details' All routines shows again as the page opens; it clears them. */
    var showRoutineRows by mutableStateOf<List<String>?>(null)
    /** Goes to the Routines page (a routine's All routines); null: no page to go to (a preview). */
    var openRoutines: (() -> Unit)? = null
    /** Opens the routine editor's sheet: a new routine, or one to edit. */
    var openRoutineEditor: (RoutineEditing) -> Unit = {}
    /** The routine the new one is being made by (+ let go there, or TalkBack's Add a routine below), until its circle in Today stands there ([routineOpened]). */
    var routineBeside: RoutineSpot.Beside? = null

    /** Opens the saved filter editor (App.kt), on a filter's id or a new one (null). */
    var openFilterEditor: (String?) -> Unit = {}

    /** The saved filter whose page is on screen, for its ⋮ (Edit, Delete). */
    var filterShown by mutableStateOf<String?>(null)
    /** The tag whose page is on screen, for its ⋮ (its colour, Rename, Remove from all tasks). */
    val tagPage = TagPage()
    /** Opens a new task's card for a day (and an hour) tapped on the calendar. */
    var newTaskAt: (CalendarSpot) -> Unit = {}
    /** Opens a new task's card, as the + does (an empty Today's New task). */
    var newTask: () -> Unit = {}
    /** Opens a new task's card with this as its title (the guide's examples on an empty Inbox). */
    var newTaskWith: (text: String) -> Unit = {}
    /** Says why a held row can't be dragged: it's list [name]'s, on its area's page (the web's `drag_disabled`). */
    var dragOff: (name: String) -> Unit = {}
    var listDragging by mutableStateOf(false)

    /** A tour's banner's End the tour, on its first list's id; Help's Take the tour. */
    var endTour: (String) -> Unit = {}
    var takeTour: () -> Unit = {}

    /** Help's First steps, again. */
    var restartGuide: () -> Unit = {}

    /** Get started atop the Inbox and Today (one for the app); null in previews. */
    var start: GetStartedViewModel? = null

    /** The page below another one, looked at during the back gesture: seen, but not visited yet. */
    var below = false

    /** A list's page is on screen: whether its list has a description (⋮ says Add or Edit); null: none is. */
    var listDescribed by mutableStateOf<Boolean?>(null)

    /** Makes the list on screen a shopping list or an ordinary one again (⋮'s Shopping list); null: no list's page. */
    // @feature:lists.shopping
    var setShopping by mutableStateOf<((Boolean) -> Unit)?>(null)

    /** A page whose tasks can be filtered by typing is on screen: ⋮'s Filter tasks opens its field; null: none is. */
    // @feature:views.page-filter
    var pageFilter by mutableStateOf<(() -> Unit)?>(null)

    /** What the page on screen offers the hardware keyboard's shortcuts (L, B, the calendar's). */
    // @feature:keys.layout
    val keys = KeyTargets()

    /** ⋮'s Add/Edit description was picked: the list's page opens its description and focuses it (a nonce). */
    var describe by mutableStateOf(0L)

    /** Each row's bounds in the root, written as rows are placed. */
    val rowBounds = HashMap<String, Rect>()
    /** The bounds of the rows on screen + dragged in can add beside (the core's `plus`: where the task really lands). */
    val plusBounds = HashMap<String, Rect>()
    /** The group of a view each of those rows is in ([PlusGroup]); none in a list by section. */
    val plusGroups = HashMap<String, PlusGroup>()
    /** The subtasks' rows on screen: a task added below theirs goes below them. */
    val subBounds = HashMap<String, Rect>()
    /** The headings and empty lists on screen + dragged onto adds a task in (a section's end, Pinned, the list's end). */
    val plusHeads = HashMap<PlusSpot, Rect>()
    /** The same where routines lie side by side: each spot's cell, as it's laid out ([PlusCell]). */
    internal val plusCells = HashMap<PlusSpot.Routine, PlusCell>()
    /** The calendar's pages on screen, + dragged onto one of them adds at the time or day under the finger. */
    val plusSlots = LinkedHashSet<PlusSlots>()
    /** After how many lines each row cuts its title (0: never), for the card that grows out of it. */
    val rowLines = HashMap<String, Int>()

    /** The ends of the tasks added here, read as their rows come into the list. */
    var adds = AddEnds()

    /** A row to flash (task id, nonce): the card just closed into it. */
    var flash by mutableStateOf<Pair<String, Long>?>(null)

    /** The flash (its nonce) a row has shown already: one composed anew (scrolled back to, come back to) doesn't play it again. */
    var flashSeen = 0L

    /** Back is being sent for a keyboard's Esc ([LeaveBack]). */
    var escaping = false

    /** The colour a row stands on (the page's, a group's), by its task: the card lands in it. */
    val rowGrounds = HashMap<String, Color>()

    /** The flash (its nonce) that starts as strong as a new task's place was lit. */
    var flashLit = 0L

    /** The place in the list the open card's new task goes to, + let go there; and those whose tasks were added, until their rows are there (Shift+Enter, twice at once: more than one). */
    // @feature:tasks.add-drag-plus
    var place by mutableStateOf<PlusPlace?>(null)
    var landings by mutableStateOf(emptyList<PlusPlace>())

    /** The newest of [landings]. */
    val landing: PlusPlace? get() = landings.lastOrNull()

    /** How far the list is still drawn higher (px) for a card that went without riding out; it sinks back ([rememberPlusRoom]). */
    internal var sinking by mutableFloatStateOf(0f)

    /** Which list that was: a board's column, by its key (null: the page's). */
    internal var sunkKey by mutableStateOf<String?>(null)

    /** The page's list, as it makes room for them. */
    internal var plusRoom by mutableStateOf<PlusRoom?>(null)

    /** A board's columns on screen, by their keys: each makes its own room, and the page's list none; and the one + is dragged over ([rememberColumnRoom]). */
    internal val plusColumns = mutableStateMapOf<String, PlusRoom>()
    internal var plusColumn by mutableStateOf<PlusRoom?>(null)

    /** The + grows back in its corner: the card that came from it went elsewhere. */
    var plusGrows by mutableStateOf(false)

    /** A task the page on screen scrolls to and flashes (a move's Show), once its row is there. */
    var reveal by mutableStateOf<String?>(null)

    /** A draft History › Drafts scrolls to and lights up (a new draft's Show), once it's there. */
    var revealDraft by mutableStateOf<String?>(null)

    /** A row to check off with its full animation (after its card closed). */
    var checkOff by mutableStateOf<String?>(null)
    val picks = PickRegistry()
    var onPick: (String) -> Unit = {}

    /** A task dragged onto another list through Browse (tasks.move). */
    val listDrop = ListDrop(picks)

    /** The list page's sections, for Browse slid left; null: no list's sections on screen. */
    var barSections by mutableStateOf<BarSections?>(null)
}

/** Tells the core which task the card shows (null: it closed), which it keeps in the smart views until then (dZMelzwY). */
@Composable
internal fun TellCardTask(ui: Chrome, tell: (String?) -> Unit) {
    val id = ui.openTask?.id
    LaunchedEffect(id) { tell(id) }
}

/** Whether [flash] is still to be shown by the row it's for. */
fun Chrome.freshFlash(flash: Pair<String, Long>?): Boolean = flash != null && flash.second != flashSeen

/** What lights a row up, [much] (0 to 1) of it (the web's `bg-state/12 dark:bg-state/18`). */
fun EnsydoColors.rowLight(much: Float): Color = state.copy(alpha = (if (dark) 0.18f else 0.12f) * much)
