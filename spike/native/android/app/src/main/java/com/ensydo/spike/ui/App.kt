package com.ensydo.spike.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.ensydo.spike.AppViewModel
import com.ensydo.spike.Place
import com.ensydo.spike.UiState
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.format.TextStyle
import java.time.temporal.TemporalAdjusters
import java.util.Locale
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import uniffi.ensydo_core.TaskView

enum class HeaderMenu { View, More }

enum class SheetKind { SignIn, Date, More, Account, NewList }

/**
 * The screen's chrome state, shared by the bar, the list, the card and the sheets: which card or
 * sheet shows, where rows are (for the card's ride), and the one-shot row effects.
 */
@Stable
class Chrome {
    var barCard by mutableStateOf<BarCard?>(null)
    var holdMenu by mutableStateOf(false)
    var searchLifted by mutableStateOf(false)
    var sheet by mutableStateOf<SheetKind?>(null)
    var card by mutableStateOf<CardRequest?>(null)

    /** The task whose row is hidden while its card is out (the card stands in for it). */
    var cardTaskId by mutableStateOf<String?>(null)
    var headerMenu by mutableStateOf<HeaderMenu?>(null)
    var listDragging by mutableStateOf(false)

    /** Each row's bounds in the root, written as rows are placed. */
    val rowBounds = HashMap<String, Rect>()

    /** A row to flash (task id, nonce): the card just closed into it. */
    var flash by mutableStateOf<Pair<String, Long>?>(null)

    /** A row to check off with its full animation (after its card closed). */
    var checkOff by mutableStateOf<String?>(null)
    val picks = PickRegistry()
    var onPick: (String) -> Unit = {}
}

@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun EnsydoApp(vm: AppViewModel) {
    val state = vm.state
    val c = LocalColors.current
    val density = LocalDensity.current
    val scope = rememberCoroutineScope()
    val ui = remember { Chrome() }
    val cards = remember { BarCardState(scope) }
    var showCompleted by remember { mutableStateOf(false) }
    var dateInit by remember { mutableStateOf<String?>(null) }
    var dateApply by remember { mutableStateOf<(String?) -> Unit>({}) }
    var moreTask by remember { mutableStateOf<TaskView?>(null) }
    val signedIn = state.account != null

    LaunchedEffect(ui.barCard) {
        val k = ui.barCard
        if (k != null) cards.open(k) else cards.close()
    }
    cards.onClosed = { ui.barCard = null }
    LaunchedEffect(signedIn) {
        if (signedIn && ui.sheet == SheetKind.SignIn) ui.sheet = null
        if (!signedIn) {
            ui.barCard = null
            ui.card = null
        }
    }

    fun openPlace(p: Place) {
        ui.barCard = null
        ui.headerMenu = null
        vm.open(p)
    }

    fun openTask(task: TaskView) {
        ui.barCard = null
        val rect = ui.rowBounds[task.id]
        val onScreen = rect != null && state.tasks.any { it.id == task.id } && rect.top > 0f
        vm.noteOpened(task)
        ui.cardTaskId = if (onScreen) task.id else null
        ui.card = CardRequest(task, if (onScreen) CardOrigin.Row(rect!!) else CardOrigin.None)
    }

    BoxWithConstraints(
        Modifier
            .fillMaxSize()
            .background(c.background)
            .semantics { testTagsAsResourceId = true }
            .then(if (signedIn) Modifier.testTag("signed-in") else Modifier),
    ) {
        val w = constraints.maxWidth.toFloat()
        val h = constraints.maxHeight.toFloat()
        val px = density.density
        val barBottom = Bar.bottom()
        val plusCenter = Offset(
            w - (Bar.edge.value + Bar.plus.value / 2f) * px,
            h - (barBottom.value + Bar.height.value + Bar.plusLift.value + Bar.plus.value / 2f) * px,
        )

        fun newTask() {
            ui.barCard = null
            ui.cardTaskId = null
            ui.card = CardRequest(null, CardOrigin.Plus(plusCenter))
        }

        ui.onPick = { k ->
            when {
                k.startsWith("list:") -> openPlace(Place.Lst(k.removePrefix("list:")))
                k == "place:inbox" -> openPlace(Place.Inbox)
                k == "place:today" -> openPlace(Place.Today)
                k == "place:upcoming" -> openPlace(Place.Upcoming)
                k == "place:routines" -> openPlace(Place.Routines)
                k.startsWith("task:") -> state.recentTasks.firstOrNull { it.id == k.removePrefix("task:") }?.let { openTask(it) }
                k == "add:list" -> {
                    ui.barCard = null
                    ui.sheet = SheetKind.NewList
                }
            }
        }

        // The page: switching places fades the new one in (300 ms).
        val fade = remember(state.place) { Animatable(0f) }
        LaunchedEffect(state.place) { fade.animateTo(1f, tween(300, easing = Ease.Out)) }
        val listState = remember(state.place) { LazyListState() }
        ListScreen(
            state = state,
            ui = ui,
            listState = listState,
            showCompleted = showCompleted,
            onToggleCompleted = { showCompleted = !showCompleted },
            onOpenTask = { openTask(it) },
            onCheck = { t, done -> vm.setDone(t.id, done) },
            onSignIn = { ui.sheet = SheetKind.SignIn },
            modifier = Modifier.graphicsLayer { alpha = fade.value },
        )

        if (signedIn) {
            val barTarget = when {
                ui.searchLifted || ui.card != null || ui.sheet != null -> 0f
                ui.listDragging -> 0.4f
                else -> 1f
            }
            val barAlpha by animateFloatAsState(
                barTarget,
                if (ui.searchLifted) snap() else tween(if (ui.card != null) 160 else 120, easing = LinearEasing),
                label = "barAlpha",
            )
            val barSink by animateFloatAsState(if (ui.card != null) 1f else 0f, tween(160, easing = LinearEasing), label = "barSink")
            val current = when (ui.barCard) {
                BarCard.Browse -> 4
                BarCard.Search -> 2
                null -> when (state.place) {
                    Place.Inbox -> 0
                    Place.Today, Place.Upcoming -> 1
                    Place.Routines -> 3
                    is Place.Lst -> 4
                }
            }
            if (barAlpha > 0f) {
                BarLayer(
                    ui = ui,
                    cards = cards,
                    current = current,
                    barAlpha = barAlpha,
                    barSink = barSink,
                    onSlot = { i ->
                        when (i) {
                            0 -> openPlace(Place.Inbox)
                            // Today again shows what comes after it.
                            1 -> openPlace(if (state.place == Place.Today) Place.Upcoming else Place.Today)
                            3 -> openPlace(Place.Routines)
                        }
                    },
                    onSearchAgain = {
                        ui.barCard = null
                        ui.searchLifted = true
                    },
                    onNewTask = { newTask() },
                    onHoldPick = { k ->
                        // The spike has one kind of item: every add makes a task.
                        if (k.startsWith("add:")) newTask()
                    },
                    browse = {
                        BrowseCard(
                            state = state,
                            ui = ui,
                            cards = cards,
                            onOpen = { openPlace(it) },
                            onAccount = {
                                ui.barCard = null
                                ui.sheet = SheetKind.Account
                            },
                            onNewList = {
                                ui.barCard = null
                                ui.sheet = SheetKind.NewList
                            },
                        )
                    },
                    search = {
                        SearchCard(
                            state = state,
                            ui = ui,
                            onLift = {
                                ui.barCard = null
                                ui.searchLifted = true
                            },
                            onOpenTask = { openTask(it) },
                            onOpenPlace = { openPlace(it) },
                        )
                    },
                )
            }
            BackHandler(enabled = ui.barCard != null || ui.holdMenu) {
                ui.barCard = null
                ui.holdMenu = false
            }
        }

        HeaderMenuLayer(ui, state, vm, showCompleted, onToggleCompleted = { showCompleted = !showCompleted })

        if (ui.searchLifted) {
            FloatSearch(
                search = { q -> vm.search(q) },
                listName = { id -> state.list(id)?.name },
                onOpenTask = { openTask(it) },
                onClose = { ui.searchLifted = false },
            )
        }

        ui.card?.let { req ->
            key(req.nonce) {
                TaskCardOverlay(
                    req = req,
                    state = state,
                    rowRect = { id -> ui.rowBounds[id] },
                    onSave = { e ->
                        if (e.id == null) vm.addTask(e.title, e.notes, e.date) else vm.editTask(e.id, e.title, e.notes, e.date)
                    },
                    onDone = { flashId ->
                        ui.card = null
                        ui.cardTaskId = null
                        if (flashId != null) ui.flash = flashId to System.nanoTime()
                    },
                    onCheckOff = { id ->
                        scope.launch {
                            delay(420)
                            ui.checkOff = id
                        }
                    },
                    onOpenDate = { d, apply ->
                        dateInit = d
                        dateApply = apply
                        ui.sheet = SheetKind.Date
                    },
                    onMore = { t ->
                        moreTask = t
                        ui.sheet = SheetKind.More
                    },
                )
            }
        }

        EnsydoSheet(visible = ui.sheet == SheetKind.SignIn, onDismiss = { ui.sheet = null }) {
            SignInBody(state) { server, email, password, create -> vm.signIn(server, email, password, create) }
        }
        EnsydoSheet(visible = ui.sheet == SheetKind.Date, onDismiss = { ui.sheet = null }) {
            DateBody(dateInit) { picked ->
                dateApply(picked)
                ui.sheet = null
            }
        }
        EnsydoSheet(visible = ui.sheet == SheetKind.More, onDismiss = { ui.sheet = null }) {
            val t = moreTask
            if (t != null) {
                SheetTitle(t.title)
                SheetRow(LucidePaths.CircleCheck, if (t.done) "Mark as not done" else "Mark as done") {
                    ui.sheet = null
                    ui.card = null
                    ui.cardTaskId = null
                    if (t.done) {
                        vm.setDone(t.id, false)
                    } else {
                        scope.launch {
                            delay(300)
                            ui.checkOff = t.id
                        }
                    }
                }
                SheetRow(LucidePaths.Trash2, "Delete", ink = c.destructive) {
                    ui.sheet = null
                    ui.card = null
                    ui.cardTaskId = null
                    vm.deleteTask(t.id)
                }
            }
        }
        EnsydoSheet(visible = ui.sheet == SheetKind.Account, onDismiss = { ui.sheet = null }) {
            SheetTitle(state.account?.email ?: "Account")
            SheetRow(LucidePaths.RefreshCw, "Sync now", sub = state.status.ifEmpty { "Up to date" }) { vm.sync() }
            SheetRow(LucidePaths.LogOut, "Sign out", ink = c.destructive) {
                ui.sheet = null
                vm.signOut()
            }
        }
        EnsydoSheet(visible = ui.sheet == SheetKind.NewList, onDismiss = { ui.sheet = null }) {
            NewListBody { name ->
                vm.createList(name)
                ui.sheet = null
            }
        }
    }
}

/** The ⋮ and View cards: they pop from the header's right edge (200 ms, menu curve). */
@Composable
private fun HeaderMenuLayer(ui: Chrome, state: UiState, vm: AppViewModel, showCompleted: Boolean, onToggleCompleted: () -> Unit) {
    val c = LocalColors.current
    val g = remember { Animatable(0f) }
    var shown by remember { mutableStateOf<HeaderMenu?>(null) }
    LaunchedEffect(ui.headerMenu) {
        val m = ui.headerMenu
        if (m != null) {
            shown = m
            g.animateTo(1f, tween(200, easing = Ease.Menu))
        } else if (shown != null) {
            g.animateTo(0f, tween(140, easing = Ease.In))
            shown = null
        }
    }
    val kind = shown ?: return
    BackHandler(enabled = ui.headerMenu != null) { ui.headerMenu = null }
    val status = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    Box(Modifier.fillMaxSize()) {
        Box(Modifier.fillMaxSize().tap(role = null) { ui.headerMenu = null })
        Column(
            Modifier
                .align(Alignment.TopEnd)
                .padding(top = status + 52.dp, end = 12.dp)
                .width(252.dp)
                .graphicsLayer {
                    val s = lerpF(0.9f, 1f, g.value)
                    scaleX = s
                    scaleY = s
                    alpha = g.value
                    transformOrigin = TransformOrigin(1f, 0f)
                }
                .drawShadowBehind(c, 18.dp)
                .background(c.popover, RoundedCornerShape(18.dp))
                .padding(6.dp),
        ) {
            when (kind) {
                HeaderMenu.View -> {
                    MenuRow(LucidePaths.CircleCheck, "Show completed", check = showCompleted) {
                        onToggleCompleted()
                        ui.headerMenu = null
                    }
                }
                HeaderMenu.More -> {
                    MenuRow(LucidePaths.RefreshCw, "Sync now", sub = state.status.ifEmpty { "Up to date" }, subTag = "status") {
                        vm.sync()
                    }
                    if (state.account != null) {
                        MenuRow(LucidePaths.Plus, "New list") {
                            ui.headerMenu = null
                            ui.sheet = SheetKind.NewList
                        }
                        MenuRow(LucidePaths.LogOut, "Sign out", ink = c.destructive) {
                            ui.headerMenu = null
                            vm.signOut()
                        }
                    } else {
                        MenuRow(LucidePaths.LogIn, "Sign in") {
                            ui.headerMenu = null
                            ui.sheet = SheetKind.SignIn
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun MenuRow(
    icon: List<String>,
    label: String,
    sub: String? = null,
    subTag: String? = null,
    ink: Color? = null,
    check: Boolean? = null,
    onClick: () -> Unit,
) {
    val c = LocalColors.current
    PressBox(
        onClick = onClick,
        modifier = Modifier.fillMaxWidth().height(if (sub != null) 56.dp else 44.dp),
        shape = RoundedCornerShape(12.dp),
        contentAlignment = Alignment.CenterStart,
    ) {
        Row(Modifier.padding(horizontal = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Ico(icon, ink ?: c.foreground, 18.dp)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Txt(label, Type.row, ink ?: c.foreground)
                if (sub != null) {
                    Txt(sub, Type.xs, c.mutedForeground, if (subTag != null) Modifier.testTag(subTag) else Modifier)
                }
            }
            if (check == true) Ico(LucidePaths.Check, c.primary, 18.dp)
        }
    }
}

@Composable
private fun SheetTitle(text: String) {
    Txt(
        text,
        Type.sheetTitle,
        LocalColors.current.foreground,
        Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 2.dp, bottom = 8.dp),
        align = TextAlign.Center,
    )
}

@Composable
private fun SheetRow(icon: List<String>, label: String, sub: String? = null, ink: Color? = null, onClick: () -> Unit) {
    val c = LocalColors.current
    PressBox(
        onClick = onClick,
        modifier = Modifier.padding(horizontal = 8.dp).fillMaxWidth().height(if (sub != null) 60.dp else 52.dp),
        shape = RoundedCornerShape(16.dp),
        contentAlignment = Alignment.CenterStart,
    ) {
        Row(Modifier.padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Ico(icon, ink ?: c.foreground, 20.dp)
            Spacer(Modifier.width(14.dp))
            Column(Modifier.weight(1f)) {
                Txt(label, Type.rowMedium, ink ?: c.foreground)
                if (sub != null) Txt(sub, Type.xs, c.mutedForeground)
            }
        }
    }
}

@Composable
private fun SheetField(
    label: String,
    value: String,
    onChange: (String) -> Unit,
    tag: String,
    keyboard: KeyboardType = KeyboardType.Text,
    secret: Boolean = false,
) {
    val c = LocalColors.current
    Column(Modifier.padding(horizontal = 16.dp, vertical = 5.dp)) {
        Txt(label, Type.label, c.mutedForeground, Modifier.padding(start = 4.dp, bottom = 4.dp))
        BasicTextField(
            value = value,
            onValueChange = onChange,
            singleLine = true,
            textStyle = Type.input.copy(color = c.foreground),
            cursorBrush = SolidColor(c.primary),
            keyboardOptions = KeyboardOptions(keyboardType = keyboard),
            visualTransformation = if (secret) PasswordVisualTransformation() else VisualTransformation.None,
            modifier = Modifier
                .fillMaxWidth()
                .testTag(tag)
                .background(c.fillQuiet, RoundedCornerShape(12.dp))
                .padding(horizontal = 12.dp, vertical = 11.dp),
        )
    }
}

@Composable
private fun PrimaryButton(text: String, tag: String, enabled: Boolean = true, onClick: () -> Unit) {
    val c = LocalColors.current
    PressBox(
        onClick = { if (enabled) onClick() },
        modifier = Modifier
            .padding(horizontal = 16.dp, vertical = 8.dp)
            .fillMaxWidth()
            .height(48.dp)
            .testTag(tag)
            .graphicsLayer { alpha = if (enabled) 1f else 0.5f },
        shape = RoundedCornerShape(14.dp),
        fill = c.primary,
        pressed = Ok.mix(Color.Black, c.primary, 0.12f),
    ) {
        Txt(text, Type.rowSemibold, c.onPrimary)
    }
}

@Composable
private fun ColumnScope.SignInBody(state: UiState, onSubmit: (String, String, String, Boolean) -> Unit) {
    val c = LocalColors.current
    var server by remember { mutableStateOf("https://app.ensydo.com") }
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var create by remember { mutableStateOf(false) }
    SheetTitle(if (create) "Create account" else "Sign in")
    SheetField("Server", server, { server = it.trim() }, "server", KeyboardType.Uri)
    SheetField("Email", email, { email = it.trim() }, "email", KeyboardType.Email)
    SheetField("Password", password, { password = it }, "password", KeyboardType.Password, secret = true)
    Row(
        Modifier
            .padding(horizontal = 16.dp, vertical = 6.dp)
            .fillMaxWidth()
            .height(40.dp)
            .tap { create = !create }
            .testTag("create-account"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier
                .size(20.dp)
                .background(if (create) c.primary else c.fillQuiet, RoundedCornerShape(6.dp)),
            contentAlignment = Alignment.Center,
        ) {
            if (create) Ico(LucidePaths.Check, c.onPrimary, 14.dp, stroke = 3f)
        }
        Spacer(Modifier.width(10.dp))
        Txt("Create account", Type.row, c.foreground)
    }
    if (state.status.isNotEmpty() && state.account == null) {
        Txt(state.status, Type.xs, c.mutedForeground, Modifier.padding(horizontal = 20.dp), maxLines = 3)
    }
    PrimaryButton(
        if (state.busy) "Signing in…" else if (create) "Create account" else "Sign in",
        "sign-in",
        enabled = !state.busy && email.isNotBlank() && password.isNotEmpty(),
    ) { onSubmit(server, email, password, create) }
    Spacer(Modifier.height(8.dp))
}

@Composable
private fun NewListBody(onCreate: (String) -> Unit) {
    var name by remember { mutableStateOf("") }
    SheetTitle("New list")
    SheetField("Name", name, { name = it }, "list-name")
    PrimaryButton("Create", "create-list", enabled = name.isNotBlank()) { onCreate(name.trim()) }
    Spacer(Modifier.height(8.dp))
}

/** The date sheet: Today / Tomorrow / Next week tiles, the month, Clear and ✓. */
@Composable
private fun DateBody(initial: String?, onPick: (String?) -> Unit) {
    val c = LocalColors.current
    val today = LocalDate.now()
    var sel by remember(initial) { mutableStateOf(initial?.let { runCatching { LocalDate.parse(it) }.getOrNull() }) }
    var month by remember(initial) { mutableStateOf((sel ?: today).withDayOfMonth(1)) }
    SheetTitle("Date")
    Row(Modifier.padding(horizontal = 16.dp).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        val nextMonday = today.with(TemporalAdjusters.next(DayOfWeek.MONDAY))
        listOf(
            Triple("Today", LucidePaths.Sun, today),
            Triple("Tomorrow", LucidePaths.Sunrise, today.plusDays(1)),
            Triple("Next week", LucidePaths.CalendarArrowUp, nextMonday),
        ).forEach { (label, icon, d) ->
            val on = sel == d
            PressBox(
                onClick = { sel = d; month = d.withDayOfMonth(1) },
                modifier = Modifier.weight(1f).height(64.dp),
                shape = RoundedCornerShape(16.dp),
                fill = if (on) c.primary else c.fillQuiet,
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Ico(icon, if (on) c.onPrimary else c.foreground, 20.dp)
                    Spacer(Modifier.height(4.dp))
                    Txt(label, Type.xs, if (on) c.onPrimary else c.foreground)
                }
            }
        }
    }
    Row(
        Modifier.padding(start = 20.dp, end = 12.dp, top = 12.dp).fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Txt(
            month.month.getDisplayName(TextStyle.FULL, Locale.getDefault()) + " " + month.year,
            Type.rowSemibold,
            c.foreground,
            Modifier.weight(1f),
        )
        PressBox(onClick = { month = month.minusMonths(1) }, modifier = Modifier.size(36.dp), shape = CircleShape) {
            Ico(LucidePaths.ChevronLeft, c.foreground, 18.dp)
        }
        PressBox(onClick = { month = month.plusMonths(1) }, modifier = Modifier.size(36.dp), shape = CircleShape) {
            Ico(LucidePaths.ChevronRight, c.foreground, 18.dp)
        }
    }
    // Weeks start on Monday.
    val lead = month.dayOfWeek.value - 1
    val days = month.lengthOfMonth()
    val cells = ((lead + days + 6) / 7) * 7
    Column(Modifier.padding(horizontal = 12.dp, vertical = 4.dp)) {
        Row(Modifier.fillMaxWidth()) {
            listOf("M", "T", "W", "T", "F", "S", "S").forEach {
                Txt(it, Type.xs, c.mutedForeground, Modifier.weight(1f), align = TextAlign.Center)
            }
        }
        for (week in 0 until cells / 7) {
            Row(Modifier.fillMaxWidth()) {
                for (d in 0 until 7) {
                    val n = week * 7 + d - lead + 1
                    Box(Modifier.weight(1f).aspectRatio(1.25f), contentAlignment = Alignment.Center) {
                        if (n in 1..days) {
                            val date = month.withDayOfMonth(n)
                            val on = sel == date
                            Box(
                                Modifier
                                    .size(34.dp)
                                    .background(if (on) c.primary else Color.Transparent, CircleShape)
                                    .tap { sel = date },
                                contentAlignment = Alignment.Center,
                            ) {
                                Txt(
                                    n.toString(),
                                    if (date == today) Type.rowSemibold else Type.row,
                                    when {
                                        on -> c.onPrimary
                                        date == today -> c.primary
                                        date < today -> c.mutedForeground
                                        else -> c.foreground
                                    },
                                )
                            }
                        }
                    }
                }
            }
        }
    }
    Row(
        Modifier.padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 10.dp).fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PressBox(onClick = { onPick(null) }, modifier = Modifier.height(42.dp), shape = RoundedCornerShape(12.dp)) {
            Txt("Clear", Type.rowMedium, c.foreground, Modifier.padding(horizontal = 14.dp))
        }
        Spacer(Modifier.weight(1f))
        PressBox(
            onClick = { onPick(sel?.toString()) },
            modifier = Modifier.size(42.dp).testTag("date-done"),
            shape = CircleShape,
            fill = c.primary,
            pressed = Ok.mix(Color.Black, c.primary, 0.12f),
        ) {
            Ico(LucidePaths.Check, c.onPrimary, 24.dp)
        }
    }
}
