package com.ensydo.wear

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.os.Bundle
import android.speech.RecognizerIntent
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameMillis
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.ScalingLazyColumnDefaults
import androidx.wear.compose.foundation.lazy.ScalingLazyListScope
import androidx.wear.compose.foundation.lazy.rememberScalingLazyListState
import androidx.wear.compose.foundation.pager.HorizontalPager
import androidx.wear.compose.foundation.pager.rememberPagerState
import androidx.wear.compose.material3.AppScaffold
import androidx.wear.compose.material3.Button
import androidx.wear.compose.material3.ButtonDefaults
import androidx.wear.compose.material3.ColorScheme
import androidx.wear.compose.material3.Icon
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.ScreenScaffold
import androidx.wear.compose.material3.SwipeToDismissBox
import androidx.wear.compose.material3.Text
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlin.math.cos
import kotlin.math.sin

/**
 * The watch app: Inbox, Today and Upcoming a swipe apart (opening on Today), a round + at half
 * past 4 that offers Speak or Type for a new task (into the Inbox, dated as the page says:
 * Page.start), the box ticking a task (Undo next to the + for 6 s) and its title opening its
 * details (1S9kNKki, mockups watch-mockups-1s9).
 */
class MainActivity : ComponentActivity() {

    /** The tile's + asked for a new task, until the app started listening */
    private val capture = mutableStateOf(false)

    /** Opens on "Added to Inbox" with this title: debug builds only, for the store's screenshots (wear/dev/play-shots.sh) */
    private var added: String? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Repo.load(this)
        // Once: not again after a rotation or a restore
        if (savedInstanceState == null) capture.value = intent.getBooleanExtra(EXTRA_CAPTURE, false)
        val debuggable = (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
        if (savedInstanceState == null && debuggable && intent.getBooleanExtra(EXTRA_TEST_ADDED, false))
            added = intent.getStringExtra(EXTRA_TEST_TITLE).orEmpty()
        setContent { App(capture = capture.value, captured = { capture.value = false }, addedAtStart = added) }
    }

    /** The tile again while the app runs (singleTask): its + from there too. */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (intent.getBooleanExtra(EXTRA_CAPTURE, false)) capture.value = true
    }

    override fun onResume() {
        super.onResume()
        Repo.load(this)
        Phone.fetch(this)
    }

    override fun onStart() {
        super.onStart()
        Repo.shown(this, true)
    }

    /** Left: nobody can undo a tick any more, so the ticks go to the phone now. */
    override fun onStop() {
        super.onStop()
        Repo.shown(this, false)
    }

    companion object {
        /** From the tile's +: Speak or Type for a new task (undated) */
        const val EXTRA_CAPTURE = "capture"
        /** From the tile's count ("today"): the app, which opens on Today anyway */
        const val EXTRA_OPEN = "open"
        /** Debug builds: open on "Added to Inbox" (the store's screenshots) */
        const val EXTRA_TEST_ADDED = "test_added"
        /** Debug builds: the title "Added to Inbox" shows with [EXTRA_TEST_ADDED] */
        const val EXTRA_TEST_TITLE = "test_title"
    }
}

/** The brand, dark theme (apps/web/src/lib/brand.ts, `brand('dark')`): its solid, for the + */
private val Brand = Color(0xFF0067C9)
/** Its text colour: Undo's arrow and ring, New task */
private val BrandText = Color(0xFF53A0FF)
private val OnBrand = Color.White

/**
 * The built-in views' colours, for their pages' titles: the app's dark `--inbox`, `--view-today` and
 * `--view-upcoming` (kit.css; packages/release view-colours.test.ts holds them to it)
 */
private val ViewInbox = Color(0xFF50A2FF)
private val ViewToday = Color(0xFFFE9A00)
private val ViewUpcoming = Color(0xFFFB2C36)
/** Overdue dates are red everywhere (docs/decisions/overdue-dates-are-red-everywhere.md): the app's dark `--destructive` */
private val Late = Color(0xFFFF6467)
/** The app's dark muted text (`--muted-foreground`) */
private val Muted = Color(0xFFA1A1AA)
/** The app's dark raised surface: Undo's button */
private val Raised = Color(0xFF313136)

/**
 * A checkbox's line by priority, as the app's (apps/web/src/lib/priority.ts: red, amber and blue
 * 500, the same in light and dark); without one the grey of the phone's Today widget
 * (`widget_check`, night), since the app's faint `--input` line gets lost on a watch.
 */
internal fun priorityColor(priority: Int): Color = when (priority) {
    3 -> Color(0xFFFB2C36)
    2 -> Color(0xFFFE9A00)
    1 -> Color(0xFF2B7FFF)
    else -> Color(0xFF8E8E99)
}

/** A ticked box: the app's dark `--state` fill with its foreground's tick */
private val Ticked = Color(0xFFE2E4E9)
private val OnTicked = Color(0xFF1B1D22)

/** The + and Undo: round buttons on a circle this far inside the face's edge (to their centres) */
private val Inset = 25.5.dp
private val ButtonSize = 38.dp

@Composable
internal fun Theme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = ColorScheme().copy(
            primary = Brand,
            onPrimary = OnBrand,
            // The app's dark neutrals (apps/web layout.css, dark), not Material 3's own tinted ones
            surfaceContainerLow = Color(0xFF1C1C1F),
            surfaceContainer = Color(0xFF27272A),
            surfaceContainerHigh = Raised,
            onSurfaceVariant = Muted,
            outline = Color(0xFF71717A),
            outlineVariant = Color(0xFF3F3F46),
        ),
        content = content,
    )
}

@Composable
fun App(capture: Boolean = false, captured: () -> Unit = {}, addedAtStart: String? = null) {
    val c = LocalContext.current
    val s by Repo.state.collectAsState()
    // Saved: the watch may end the process while the keyboard is open.
    /** The title just added, while "Added to Inbox" shows */
    var added by rememberSaveable { mutableStateOf(addedAtStart) }
    /** The page a new task is for (its date); null: the tile's + (no date) */
    var from by rememberSaveable { mutableStateOf<Page?>(Page.TODAY) }
    /** Speak or Type shows (after a +) */
    var choosing by rememberSaveable { mutableStateOf(false) }
    /** The keyboard for a new task is open */
    var typing by rememberSaveable { mutableStateOf(false) }
    /** The task whose details show, as "id|occ" */
    var open by rememberSaveable { mutableStateOf<String?>(null) }
    val save = { text: String? ->
        if (!text.isNullOrBlank()) {
            // Into the Inbox, like the phone's quick add (the app's parser still reads "~list").
            Repo.add(c, text, null, from?.start())
            added = text.trim()
        }
    }
    val spoken = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        if (r.resultCode == Activity.RESULT_OK) save(r.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull())
    }
    // The watch's voice dictation, at once
    val speak = {
        choosing = false
        val i = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_PROMPT, c.getString(R.string.new_task))
        try {
            spoken.launch(i)
        } catch (_: ActivityNotFoundException) {
            // No speech recognizer on this watch: the keyboard (its mic key, if it has one)
            typing = true
        }
    }
    LaunchedEffect(capture) {
        if (capture) {
            captured()
            // Undated, as before: the tile isn't a page.
            if (Repo.state.value.view.ready) {
                from = null
                open = null
                choosing = true
            }
        }
    }
    val shown = open?.let { key -> (s.today + s.upcoming + s.inbox.orEmpty()).firstOrNull { "${it.id}|${it.occ}" == key } }
    Theme {
        AppScaffold {
            when {
                added != null -> Added(added.orEmpty(), onDone = { added = null })
                !s.view.ready -> NoPhone()
                typing -> NewTask(
                    onSave = { text ->
                        typing = false
                        save(text)
                    },
                    onCancel = { typing = false },
                )
                choosing -> {
                    BackHandler { choosing = false }
                    Choose(onSpeak = speak, onType = { choosing = false; typing = true })
                }
                else -> {
                    val pages = @Composable {
                        Pages(s, onAdd = { page -> from = page; choosing = true }, onOpen = { t -> open = "${t.id}|${t.occ}" })
                    }
                    // Ticked (or gone) while open: back to the list, where Undo shows.
                    if (shown == null) pages()
                    else {
                        BackHandler { open = null }
                        SwipeToDismissBox(onDismissed = { open = null }) { behind ->
                            if (behind) pages() else Details(shown)
                        }
                    }
                }
            }
        }
    }
}

/** Inbox, Today and Upcoming a swipe apart (three dots), opening on Today; the + and Undo over them. */
@Composable
private fun Pages(s: Repo.State, onAdd: (Page) -> Unit, onOpen: (PhoneView.Task) -> Unit) {
    val c = LocalContext.current
    val pages = Page.entries
    val pager = rememberPagerState(initialPage = pages.indexOf(Page.TODAY)) { pages.size }
    BoxWithConstraints(Modifier.fillMaxSize().background(Color.Black)) {
        val face = minOf(maxWidth, maxHeight)
        HorizontalPager(state = pager, modifier = Modifier.fillMaxSize()) { i ->
            val page = pages[i]
            Tasks(
                page = page,
                rows = when (page) {
                    Page.TODAY -> s.today
                    Page.UPCOMING -> s.upcoming
                    Page.INBOX -> s.inbox.orEmpty()
                },
                // An older phone app sends no Inbox: say so rather than "empty"
                empty = if (page == Page.INBOX && s.inbox == null) R.string.update_phone else null,
                onOpen = onOpen,
            )
        }
        Row(
            Modifier.align(Alignment.BottomCenter).padding(bottom = 5.dp),
            horizontalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            for (i in pages.indices) {
                Box(Modifier.size(6.dp).clip(CircleShape).background(if (pager.currentPage == i) Color.White else Color(0xFF52525B)))
            }
        }
        // At half past 4, fully inside the round edge
        RoundButton(
            face, 45f, Brand,
            Modifier.testTag("add").semantics { contentDescription = c.getString(R.string.new_task) },
            onClick = { onAdd(pages[pager.currentPage]) },
        ) {
            Icon(painterResource(R.drawable.ic_add), contentDescription = null, tint = OnBrand, modifier = Modifier.size(22.dp))
        }
        // Next to the +, counter-clockwise, while a tick can be undone (pick 3C), its ring running down
        if (s.undo != null) {
            UndoRing(face, s.undoUntil)
            RoundButton(
                face, 15f, Raised,
                Modifier.testTag("undo").semantics { contentDescription = c.getString(R.string.undo) },
                onClick = { Repo.undo(c) },
            ) {
                Icon(painterResource(R.drawable.ic_undo), contentDescription = null, tint = BrandText, modifier = Modifier.size(20.dp))
            }
        }
    }
}

/** Where a round button's centre is: on a circle [Inset] inside the face's edge, at [deg] (0: 3 o'clock, clockwise) */
private fun spot(face: Dp, deg: Float, size: Dp): DpOffset {
    val r = face / 2 - Inset
    val a = Math.toRadians(deg.toDouble())
    return DpOffset(face / 2 + r * cos(a).toFloat() - size / 2, face / 2 + r * sin(a).toFloat() - size / 2)
}

@Composable
private fun RoundButton(face: Dp, deg: Float, color: Color, modifier: Modifier, onClick: () -> Unit, content: @Composable () -> Unit) {
    val at = spot(face, deg, ButtonSize)
    Box(
        modifier
            .offset(at.x, at.y)
            .size(ButtonSize)
            .clip(CircleShape)
            .background(color)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { content() }
}

/** The time left to undo, as a ring around Undo that runs down */
@Composable
private fun UndoRing(face: Dp, until: Long) {
    var left by remember(until) { mutableFloatStateOf(1f) }
    LaunchedEffect(until) {
        while (true) {
            left = ((until - Repo.now()).toFloat() / Repo.UNDO_MS).coerceIn(0f, 1f)
            if (left <= 0f) break
            withFrameMillis { }
        }
    }
    val size = ButtonSize + 6.dp
    val at = spot(face, 15f, size)
    Canvas(Modifier.offset(at.x, at.y).size(size)) {
        val w = 2.dp.toPx()
        drawArc(BrandText, -90f, 360f * left, false, topLeft = Offset(w / 2, w / 2), size = Size(this.size.width - w, this.size.height - w), style = Stroke(w))
    }
}

@Composable
private fun Tasks(page: Page, rows: List<PhoneView.Task>, onOpen: (PhoneView.Task) -> Unit, empty: Int? = null) {
    val c = LocalContext.current
    // From the first item (the default centres the second one)
    val state = rememberScalingLazyListState(initialCenterItemIndex = 0)
    ScreenScaffold(scrollState = state) { padding ->
        ScalingLazyColumn(
            state = state,
            // No fade (watch screen space is precious); the list's end
            // scrolls up past the +.
            contentPadding = PaddingValues(top = padding.calculateTopPadding(), bottom = 48.dp, start = 22.dp, end = 22.dp),
            modifier = Modifier.fillMaxSize(),
            // Starts at the top like a list, not with its first row in the middle
            autoCentering = null,
            // Rows shrink towards the round edge (so they stay inside it) but never fade
            scalingParams = ScalingLazyColumnDefaults.scalingParams(edgeAlpha = 1f),
        ) {
            item {
                Text(
                    stringResource(
                        when (page) {
                            Page.TODAY -> R.string.today
                            Page.UPCOMING -> R.string.upcoming
                            Page.INBOX -> R.string.inbox
                        }
                    ),
                    color = when (page) {
                        Page.TODAY -> ViewToday
                        Page.UPCOMING -> ViewUpcoming
                        Page.INBOX -> ViewInbox
                    },
                    style = MaterialTheme.typography.titleSmall,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth().padding(bottom = 4.dp),
                )
            }
            if (rows.isEmpty()) {
                item {
                    Text(
                        stringResource(
                            empty ?: when (page) {
                                Page.TODAY -> R.string.nothing_today
                                Page.UPCOMING -> R.string.nothing_upcoming
                                Page.INBOX -> R.string.nothing_inbox
                            }
                        ),
                        textAlign = TextAlign.Center,
                        color = Muted,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
            rowsOf(rows, days = page == Page.UPCOMING, onOpen = onOpen) { day -> Days.label(c, day) }
        }
    }
}

private fun ScalingLazyListScope.rowsOf(rows: List<PhoneView.Task>, days: Boolean, onOpen: (PhoneView.Task) -> Unit, label: (String) -> String) {
    var day = ""
    for (t in rows) {
        if (days && t.date != day) {
            day = t.date
            val text = label(t.date)
            item(key = "day-${t.date}") {
                Text(
                    text.uppercase(),
                    style = MaterialTheme.typography.labelSmall,
                    fontWeight = FontWeight.SemiBold,
                    color = Muted,
                    modifier = Modifier.fillMaxWidth().padding(start = 4.dp, top = 6.dp),
                )
            }
        }
        item(key = "${t.id}|${t.occ}") { TaskRow(t, onOpen = { onOpen(t) }) }
    }
}

/**
 * A task: the box on the left ticks it (only the box), the title and due
 * line open its details. No background, like the app's rows.
 */
@Composable
internal fun TaskRow(t: PhoneView.Task, onOpen: () -> Unit) {
    val title = t.title.ifEmpty { stringResource(R.string.untitled) }
    val line = rememberFirstLine(MaterialTheme.typography.bodyMedium)
    Row(Modifier.fillMaxWidth().testTag("task")) {
        Tick(t, title, center = RowTextTop + line.mid)
        Column(
            Modifier
                .weight(1f)
                .clip(RoundedCornerShape(10.dp))
                .clickable(onClickLabel = stringResource(R.string.open), onClick = onOpen)
                .padding(top = RowTextTop, bottom = 4.dp, start = 2.dp, end = 2.dp),
        ) {
            Text(title, style = MaterialTheme.typography.bodyMedium, maxLines = 3, overflow = TextOverflow.Ellipsis, onTextLayout = line::measure, modifier = Modifier.testTag("task-title"))
            if (t.due.isNotEmpty()) Text(t.due, style = MaterialTheme.typography.bodySmall, color = if (t.late) Late else Muted)
        }
    }
}

/** Space above a row's title, inside its tap area */
private val RowTextTop = 4.dp

/**
 * Where the title's first line sits, so the box can be centred on it (fc4GRmG7: the box sat off the
 * text): the middle of that line, from the top of the Text, measured from its
 * layout, so it holds for any font size, line height or the watch's own text scale. Until the
 * first layout it takes half the style's line height, so the first frame doesn't jump.
 */
@Stable
private class FirstLine(private val density: Density, initial: Dp) {
    var mid by mutableStateOf(initial)
        private set

    fun measure(layout: TextLayoutResult) {
        if (layout.lineCount == 0) return
        mid = with(density) { ((layout.getLineTop(0) + layout.getLineBottom(0)) / 2).toDp() }
    }
}

@Composable
private fun rememberFirstLine(style: TextStyle): FirstLine {
    val density = LocalDensity.current
    return remember(density, style) {
        val guess = if (style.lineHeight.isSp) with(density) { style.lineHeight.toDp() / 2 } else TickBoxSize / 2
        FirstLine(density, guess)
    }
}

/**
 * A task's box with room around it to hit (30 dp wide, at least 36 dp tall): ticked for a moment,
 * then the task goes (Undo brings it back for a while: Repo.tick). Screen readers hear a checkbox
 * with the title. The box's middle is `center` below the top, the middle of the title's first
 * line (FirstLine), so box and text line up.
 */
@Composable
private fun Tick(t: PhoneView.Task, title: String, center: Dp) {
    val c = LocalContext.current
    var checked by remember(t.id, t.occ) { mutableStateOf(false) }
    LaunchedEffect(checked) {
        // Not lost when the app is left within that moment
        if (checked) withContext(NonCancellable) {
            delay(350)
            Repo.tick(c, t)
        }
    }
    val top = (center - TickBoxSize / 2).coerceAtLeast(0.dp)
    // The old 36 dp tall area (6 dp + box + 14 dp below it), taller only when large text pushes the box down
    Box(
        Modifier
            .size(30.dp, maxOf(36.dp, top + TickBoxSize + 14.dp))
            .clip(RoundedCornerShape(8.dp))
            .clickable { checked = true }
            .clearAndSetSemantics {
                role = Role.Checkbox
                toggleableState = ToggleableState(checked)
                contentDescription = title
                onClick { checked = true; true }
            }
            .testTag("tick"),
        contentAlignment = Alignment.TopCenter,
    ) {
        TickBox(checked, t.priority, Modifier.padding(top = top))
    }
}

private val TickBoxSize = 16.dp

/** The row's box: outlined in its priority's colour, filled with a tick once ticked, as in the app */
@Composable
private fun TickBox(checked: Boolean, priority: Int, modifier: Modifier = Modifier) {
    Box(
        modifier
            .size(TickBoxSize)
            .testTag("tickbox")
            .clip(RoundedCornerShape(4.dp))
            .then(if (checked) Modifier.background(Ticked) else Modifier.border(1.75.dp, priorityColor(priority), RoundedCornerShape(4.dp))),
        contentAlignment = Alignment.Center,
    ) {
        if (checked) Icon(painterResource(R.drawable.ic_check), contentDescription = null, tint = OnTicked, modifier = Modifier.size(13.dp))
    }
}

/** A checklist item's box in a task's details */
private val ItemBoxSize = 11.dp

/** Space above the title in a task's details */
private val DetailsTextTop = 3.dp

/**
 * A task's details (the title's tap): its box, title and date, the description's start and the
 * checklist's first lines, as the phone sent them (WatchView). Read only, but for the box.
 */
@Composable
internal fun Details(t: PhoneView.Task) {
    // From the first item (the default centres the second one)
    val state = rememberScalingLazyListState(initialCenterItemIndex = 0)
    val title = t.title.ifEmpty { stringResource(R.string.untitled) }
    ScreenScaffold(scrollState = state) { padding ->
        ScalingLazyColumn(
            state = state,
            contentPadding = PaddingValues(top = padding.calculateTopPadding() + 28.dp, bottom = 40.dp, start = 26.dp, end = 26.dp),
            modifier = Modifier.fillMaxSize().background(Color.Black).testTag("details"),
            autoCentering = null,
            // Rows shrink towards the round edge (so they stay inside it) but never fade
            scalingParams = ScalingLazyColumnDefaults.scalingParams(edgeAlpha = 1f),
        ) {
            item {
                val line = rememberFirstLine(MaterialTheme.typography.titleMedium)
                Row(Modifier.fillMaxWidth()) {
                    Tick(t, title, center = DetailsTextTop + line.mid)
                    Column(Modifier.padding(top = DetailsTextTop)) {
                        Text(title, style = MaterialTheme.typography.titleMedium, onTextLayout = line::measure, modifier = Modifier.testTag("task-title"))
                        if (t.due.isNotEmpty()) Text(t.due, style = MaterialTheme.typography.bodySmall, color = if (t.late) Late else Muted)
                    }
                }
            }
            if (t.notes.isNotEmpty()) item {
                Text(t.notes, style = MaterialTheme.typography.bodySmall, color = Color(0xFFD4D4D8), modifier = Modifier.fillMaxWidth().padding(top = 6.dp))
            }
            if (t.checklist.isNotEmpty()) {
                item {
                    Text(
                        stringResource(R.string.checklist, t.checklistDone, t.checklistTotal).uppercase(),
                        style = MaterialTheme.typography.labelSmall,
                        fontWeight = FontWeight.SemiBold,
                        color = Muted,
                        modifier = Modifier.fillMaxWidth().padding(top = 10.dp),
                    )
                }
                for ((i, line) in t.checklist.withIndex()) item(key = "line-$i") {
                    // The box on the middle of the item's first line, as the task's own box (FirstLine)
                    val first = rememberFirstLine(MaterialTheme.typography.bodySmall)
                    Row(Modifier.fillMaxWidth().padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                        Box(
                            Modifier
                                .padding(top = (first.mid - ItemBoxSize / 2).coerceAtLeast(0.dp))
                                .size(ItemBoxSize)
                                .testTag("item-box")
                                .clip(RoundedCornerShape(3.dp))
                                .then(if (line.done) Modifier.background(Color(0xFF71717A)) else Modifier.border(1.5.dp, Color(0xFF8E8E99), RoundedCornerShape(3.dp))),
                        )
                        Text(
                            line.text,
                            style = MaterialTheme.typography.bodySmall,
                            color = if (line.done) Color(0xFF71717A) else Color.Unspecified,
                            textDecoration = if (line.done) TextDecoration.LineThrough else null,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                            onTextLayout = first::measure,
                            modifier = Modifier.testTag("item-text"),
                        )
                    }
                }
                val more = t.checklistTotal - t.checklist.size
                if (more > 0) item {
                    Text(stringResource(R.string.more, more), style = MaterialTheme.typography.bodySmall, color = Muted, modifier = Modifier.fillMaxWidth().padding(top = 4.dp))
                }
            }
        }
    }
}

/**
 * A new task: our own text field, with the watch's keyboard open on it at once (its mic key for
 * voice). Its send key saves, back cancels.
 */
@Composable
private fun NewTask(onSave: (String) -> Unit, onCancel: () -> Unit) {
    var text by rememberSaveable { mutableStateOf("") }
    val focus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    BackHandler(onBack = onCancel)
    LaunchedEffect(Unit) {
        focus.requestFocus()
        keyboard?.show()
    }
    Box(Modifier.fillMaxSize().padding(horizontal = 28.dp).testTag("new"), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(stringResource(R.string.new_task), color = BrandText, style = MaterialTheme.typography.titleSmall)
            BasicTextField(
                value = text,
                onValueChange = { text = it },
                singleLine = true,
                textStyle = MaterialTheme.typography.bodyLarge.copy(color = Color.White),
                cursorBrush = SolidColor(BrandText),
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { onSave(text) }),
                modifier = Modifier
                    .fillMaxWidth()
                    .focusRequester(focus)
                    .border(1.dp, BrandText, RoundedCornerShape(12.dp))
                    .padding(horizontal = 12.dp, vertical = 8.dp)
                    .testTag("title"),
            )
        }
    }
}

/**
 * After a +: speak or type the new task (a choice: type or speak). Speak
 * starts the watch's voice dictation at once, Type opens the keyboard at once.
 */
@Composable
private fun Choose(onSpeak: () -> Unit, onType: () -> Unit) {
    Box(Modifier.fillMaxSize().padding(horizontal = 24.dp).testTag("choose"), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(stringResource(R.string.new_task), color = BrandText, style = MaterialTheme.typography.titleSmall, modifier = Modifier.padding(bottom = 4.dp))
            Button(
                onClick = onSpeak,
                modifier = Modifier.fillMaxWidth().testTag("speak"),
                colors = ButtonDefaults.buttonColors(containerColor = Brand, contentColor = OnBrand),
                icon = { Icon(painterResource(R.drawable.ic_mic), contentDescription = null, modifier = Modifier.size(20.dp)) },
                label = { Text(stringResource(R.string.speak), maxLines = 1) },
            )
            Button(
                onClick = onType,
                modifier = Modifier.fillMaxWidth().testTag("type"),
                colors = ButtonDefaults.filledTonalButtonColors(containerColor = Raised, contentColor = Color.White),
                icon = { Icon(painterResource(R.drawable.ic_keyboard), contentDescription = null, modifier = Modifier.size(20.dp)) },
                label = { Text(stringResource(R.string.type), maxLines = 1) },
            )
        }
    }
}

/** Nothing from the phone yet (or logged out there): where to go. */
@Composable
private fun NoPhone() {
    Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Image(painterResource(R.drawable.ensydo_mark), contentDescription = null, modifier = Modifier.size(22.dp))
                Text(stringResource(R.string.app_name), color = BrandText, style = MaterialTheme.typography.titleMedium)
            }
            Text(stringResource(R.string.open_phone), textAlign = TextAlign.Center)
        }
    }
}

/**
 * The new task's title and "Added to Inbox" for a moment, then back to the list. When the phone
 * hasn't taken it after a second (out of reach), it says the task waits for the phone.
 */
@Composable
private fun Added(title: String, onDone: () -> Unit) {
    val s by Repo.state.collectAsState()
    var later by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        delay(1800)
        if (Repo.state.value.waiting > 0) {
            later = true
            delay(2000)
        }
        onDone()
    }
    Box(Modifier.fillMaxSize().padding(horizontal = 28.dp, vertical = 24.dp).testTag("added"), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Icon(painterResource(R.drawable.ic_check), contentDescription = null, tint = BrandText, modifier = Modifier.size(40.dp))
            if (title.isNotEmpty()) Text(
                title,
                textAlign = TextAlign.Center,
                style = MaterialTheme.typography.titleMedium,
                maxLines = 3,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.testTag("added-title"),
            )
            Text(
                stringResource(if (later && s.waiting > 0) R.string.added_later else R.string.added),
                textAlign = TextAlign.Center,
                color = if (title.isNotEmpty()) Muted else Color.Unspecified,
                style = if (later || title.isNotEmpty()) MaterialTheme.typography.bodySmall else MaterialTheme.typography.titleMedium,
            )
        }
    }
}
