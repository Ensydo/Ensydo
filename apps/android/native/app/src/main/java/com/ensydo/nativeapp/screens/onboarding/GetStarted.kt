package com.ensydo.nativeapp.screens.onboarding

import android.app.Application
import android.content.Context
import android.os.Process
import android.os.SystemClock
import android.util.Log
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.guide.Guide
import com.ensydo.nativeapp.reminders.NotifyAsk
import com.ensydo.nativeapp.reminders.rememberTurnOnNotifications
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PressBox
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.drawShadowLayers
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.ChevronDown
import com.ensydo.nativeapp.ui.lucide.ChevronUp
import com.ensydo.nativeapp.ui.lucide.Rocket
import com.ensydo.nativeapp.ui.PickRow
import com.ensydo.nativeapp.ui.rowIcon
import com.ensydo.nativeapp.ui.tokens.ControlsTouch
import com.ensydo.nativeapp.ui.tokens.Radii
import com.ensydo.nativeapp.ui.wrappedAlign
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** What Get started's taps do besides the core's writes: the app's toasts and opening a task. */
class StartHost(
    /** A toast: `startHidden` (with Undo, which shows it again), `startDone` (all set up) or `startLater` (the backups' Later). */
    val toast: (String) -> Unit,
    /** Opens a task's card (the date step's Pick a date). */
    val openTask: (String) -> Unit,
    /** Makes the tour's sample lists and opens them (the tour step's Start the tour). */
    val takeTour: () -> Unit = {},
    /** Opens Settings › Import (the import step's Import; its run ticks the step off: AppViewModel). */
    val openImport: () -> Unit = {},
    /** Opens Settings › Your data and goes on with turning backups on (the backup step's Turn on backups). */
    val turnOnBackups: () -> Unit = {},
    /** Starts syncing: this device's profile moves into an account (the Other devices step). */
    val startSyncing: () -> Unit = {},
)

/** What this phone keeps for a local profile's backup and Other devices steps (the web's `BackupCue` and `DevicesCue`). */
private data class LocalCue(val local: Boolean, val laterAt: Long? = null, val netShown: Boolean = false, val since: Long? = null)


/**
 * Get started (`onboarding.get-started`; the web's `get-started.svelte.ts` and its host): the
 * core's start screen for what this phone is and has, followed as that changes (a new key each
 * time, as Search's). Records the steps done as they get done, says "All set up." when the last
 * one is, and keeps the card's fold and the row's opening until the app starts again. One for
 * the app: the Inbox and Today show the same.
 */
class GetStartedViewModel(
    app: Application,
    private val screens: ScreenSource,
    local: StateFlow<Boolean>,
    synced: StateFlow<Boolean>,
    private val host: StartHost,
    signOuts: StateFlow<Int> = MutableStateFlow(0),
    /** Whether a local profile's backups are on; null until that was read (nothing shows before). */
    backupsOn: StateFlow<Boolean?> = MutableStateFlow(false),
) : AndroidViewModel(app) {
    private val _model = MutableStateFlow<StartModel?>(null)
    val model: StateFlow<StartModel?> = _model.asStateFlow()

    /** The card folded into the row (⌃), until the next start. */
    val folded = MutableStateFlow(false)

    /** The row opened in place, showing every step. */
    val expanded = MutableStateFlow(false)

    private val notificationsOn = MutableStateFlow(false)
    private val syncedBefore = MutableStateFlow(false)
    private val cue = MutableStateFlow<LocalCue?>(null)
    private val shown = AtomicReference<AutoCloseable?>(null)
    private var recorded: List<String> = emptyList()

    /** This device has the account's data (the web's `ready`), so nothing starts again that ran elsewhere. */
    val ready: StateFlow<Boolean> = combine(local, syncedBefore) { l, s -> l || s }.stateIn(viewModelScope, SharingStarted.Eagerly, false)

    init {
        val ctx: Context = app
        viewModelScope.launch(Dispatchers.IO) {
            syncedBefore.value = prefs(ctx).getBoolean(SYNCED, false)
            check()
        }
        // A device that never synced may not have the account's answers yet: nothing shows or is
        // recorded until it has (the web's `ready`). Kept, so an offline start shows it.
        viewModelScope.launch(Dispatchers.IO) {
            synced.collect { if (it && !syncedBefore.value) { prefs(ctx).edit().putBoolean(SYNCED, true).apply(); syncedBefore.value = true } }
        }
        // Logged out: the next account's data isn't here before its own first sync.
        viewModelScope.launch(Dispatchers.IO) {
            signOuts.drop(1).collect { forgetSynced(ctx); syncedBefore.value = false }
        }
        // Read again with each profile: a new one began just before (localStarted).
        viewModelScope.launch(Dispatchers.IO) { local.collect { cue.value = if (it) readCue(ctx) else LocalCue(local = false) } }
        viewModelScope.launch(Dispatchers.Default) {
            combine(cue.filterNotNull(), syncedBefore, notificationsOn, backupsOn) { c, s, n, b ->
                if (!c.local) return@combine StartDevice(local = false, ready = s, notificationsOn = n)
                // Not before it's known whether backups are on: their card would show and go again.
                if (b == null) return@combine null
                StartDevice(
                    local = true,
                    ready = true,
                    notificationsOn = n,
                    backups = b,
                    laterAt = c.laterAt,
                    netShown = c.netShown,
                    since = c.since,
                    firstSession = c.since != null && c.since >= processStart,
                )
            }
                .filterNotNull()
                .distinctUntilChanged()
                .collectLatest { follow(it, it.local) }
        }
    }

    /** Reads what the phone allows again (the app came back: a permission given in its settings). */
    fun check() {
        viewModelScope.launch(Dispatchers.IO) { notificationsOn.value = NotifyAsk.allowed(getApplication()) }
    }

    private suspend fun follow(device: StartDevice, local: Boolean) {
        val key = device.key()
        val changes = MutableStateFlow(0L)
        val watch = screens.watch(key) { changes.value++ }
        shown.getAndSet(watch)?.close()
        changes.collectLatest {
            val json = screens.read(key)?.let(::JSONObject) ?: return@collectLatest
            if (json.optString("screen") != "start") return@collectLatest
            val next = try {
                StartModel.parse(json)
            } catch (e: JSONException) {
                Log.w(TAG, "Get started didn't parse: ${e::class.simpleName}")
                return@collectLatest
            }
            val before = _model.value
            _model.value = next
            if (next.fresh.isNotEmpty() && next.fresh != recorded) {
                recorded = next.fresh
                done(next.fresh)
            }
            // The last step done: say so once. Not when the steps changed because of what this
            // device is (local mode left): nothing was done.
            if (before != null && before.open > 0 && next.open == 0 && !next.hidden && next.steps.isNotEmpty() && local == lastLocal) host.toast("startDone")
            lastLocal = local
        }
    }

    @Volatile
    private var lastLocal: Boolean? = null

    private fun done(ids: List<String>) {
        val at = System.currentTimeMillis()
        screens.send { JSONObject().put("feature", "settings").put("event", "startDone").put("now", at).put("ids", JSONArray(ids)) }
    }

    fun skip(id: String) {
        val at = System.currentTimeMillis()
        screens.send { JSONObject().put("feature", "settings").put("event", "startSkip").put("now", at).put("id", id) }
    }

    /** Later on the backup card: it's back once a few more tasks were made (kept on this device). */
    fun later() {
        val tasks = _model.value?.tasks ?: return
        prefs(getApplication()).edit().putLong(LATER_AT, tasks).putBoolean(NET_SHOWN, true).apply()
        cue.value = cue.value?.copy(laterAt = tasks, netShown = true)
        host.toast("startLater")
    }

    /** The backups' safety net is on screen: once is enough, so from the next start on it isn't due (this one keeps showing it). */
    fun sawNet() {
        prefs(getApplication()).edit().putBoolean(NET_SHOWN, true).apply()
    }

    /** Just this device: the Other devices step answered. */
    fun onlyHere() = done(listOf("devices"))

    /** Hide Get started (Undo in its toast; the account menu brings it back). */
    fun hide() {
        expanded.value = false
        setHidden(true)
        host.toast("startHidden")
    }

    /** The account menu's Get started: shown again (hidden or not), opened. */
    fun unhide() {
        if (_model.value?.hidden == true) setHidden(false)
        folded.value = true
        expanded.value = true
    }

    private fun setHidden(hidden: Boolean) {
        val at = System.currentTimeMillis()
        screens.send { JSONObject().put("feature", "settings").put("event", "startHide").put("now", at).put("hidden", hidden) }
    }

    // @feature:onboarding.tour
    fun takeTour() = host.takeTour()

    fun openImport() = host.openImport()

    fun turnOnBackups() = host.turnOnBackups()

    fun startSyncing() = host.startSyncing()

    fun pickDate() {
        _model.value?.dateTask?.let(host.openTask)
    }

    override fun onCleared() {
        shown.getAndSet(null)?.close()
    }

    internal companion object {
        private const val TAG = "EnsydoStart"
        private const val PREFS = "ensydo-start"
        private const val SYNCED = "synced"

        private const val LATER_AT = "backup-later"
        private const val NET_SHOWN = "backup-net"
        private const val SINCE = "local-since"

        /** When this process started, on the wall clock. */
        private val processStart = System.currentTimeMillis() - (SystemClock.elapsedRealtime() - Process.getStartElapsedRealtime())

        /** At log-out: this device no longer has an account's data, nor a local profile's. */
        fun forgetSynced(c: Context) = prefs(c).edit().remove(SYNCED).remove(LATER_AT).remove(NET_SHOWN).remove(SINCE).apply()

        /** A new local profile began on this phone (the web's `localStarted`): its reminders count from here. */
        fun localStarted(c: Context, now: Long = System.currentTimeMillis()) =
            prefs(c).edit().putLong(SINCE, now).remove(LATER_AT).remove(NET_SHOWN).apply()

        private fun readCue(c: Context): LocalCue {
            val p = prefs(c)
            fun long(k: String) = if (p.contains(k)) p.getLong(k, 0) else null
            return LocalCue(local = true, laterAt = long(LATER_AT), netShown = p.getBoolean(NET_SHOWN, false), since = long(SINCE))
        }

        private fun prefs(c: Context) = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    }
}

/** What a step says and offers (the web's GetStartedSteps `step`). [skip]: it can be skipped, or answered the other way. */
@Immutable
private data class StepWords(val title: String, val desc: String, val go: String?, val skip: Boolean)

@Composable
private fun words(id: String): StepWords = when (id) {
    // @feature:onboarding.tour
    "showcase" -> StepWords(stringResource(R.string.start_step_showcase), stringResource(R.string.start_step_showcase_desc), stringResource(R.string.start_step_showcase_go), true)
    "reminders" -> StepWords(stringResource(R.string.start_step_reminders), stringResource(R.string.start_step_reminders_desc), stringResource(R.string.start_step_reminders_go), true)
    "date" -> StepWords(stringResource(R.string.start_step_date), stringResource(R.string.start_step_date_desc), stringResource(R.string.start_step_date_go), true)
    "import" -> StepWords(stringResource(R.string.start_step_import), stringResource(R.string.start_step_import_desc), stringResource(R.string.start_step_import_go), true)
    "devices" -> StepWords(stringResource(R.string.start_step_devices), stringResource(R.string.start_step_devices_desc), stringResource(R.string.start_step_devices_go), true)
    // @feature:backup.local-setup
    "backup" -> StepWords(stringResource(R.string.start_step_backup), stringResource(R.string.start_step_backup_desc), stringResource(R.string.start_step_backup_go), true)
    else -> StepWords(stringResource(R.string.start_step_task), "", null, false)
}

/** The taps of Get started's card and row. */
@Immutable
class StepActions(
    val go: (String) -> Unit = {},
    val skip: (String) -> Unit = {},
    val fold: () -> Unit = {},
    val toggle: () -> Unit = {},
    val hide: () -> Unit = {},
    /** The backup card's Later. */
    val later: () -> Unit = {},
    /** The Other devices step's Just this device. */
    val onlyHere: () -> Unit = {},
)

/**
 * Get started atop the Inbox and Today (the web's GetStartedRow): while steps are open, a card
 * with the next step (⌃ folds it into a row until the next start); the row opens in place to
 * every step, with Hide at its end. Nothing while it isn't shown. [below]: on the page the back
 * gesture looks at, so it's drawn but not taken as seen.
 */
// @feature:onboarding.get-started
@Composable
fun GetStartedSlot(vm: GetStartedViewModel?, below: Boolean = false) {
    // The guide leads through the first steps itself; the list of them comes after it.
    if (vm == null || Guide.running) return
    val model by vm.model.collectAsStateWithLifecycle()
    val folded by vm.folded.collectAsStateWithLifecycle()
    val expanded by vm.expanded.collectAsStateWithLifecycle()
    LifecycleResumeEffect(vm) {
        vm.check()
        onPauseOrDispose {}
    }
    val m = model ?: return
    if (!m.shown) return
    val net = m.netDue && !folded && !expanded && !below
    LaunchedEffect(net) { if (net) vm.sawNet() }
    val turnOn = rememberTurnOnNotifications { vm.check() }
    GetStartedView(
        m,
        folded,
        expanded,
        StepActions(
            go = { id ->
                when (id) {
                    "showcase" -> vm.takeTour()
                    "reminders" -> turnOn()
                    "date" -> vm.pickDate()
                    "import" -> vm.openImport()
                    "devices" -> vm.startSyncing()
                    "backup" -> vm.turnOnBackups()
                }
            },
            skip = vm::skip,
            fold = { vm.folded.value = true },
            toggle = { vm.expanded.value = !vm.expanded.value },
            hide = vm::hide,
            later = vm::later,
            onlyHere = vm::onlyHere,
        ),
    )
}

@Composable
fun GetStartedView(m: StartModel, folded: Boolean, expanded: Boolean, actions: StepActions) {
    val c = LocalColors.current
    val card = m.card.takeIf { !folded && !expanded }
    val progress = stringResource(R.string.start_progress, m.done, m.total)
    Box(Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 8.dp).testTag("start-host")) {
        Column(
            Modifier
                .fillMaxWidth()
                .drawBehind { drawShadowLayers(c.shadowIsland, Offset.Zero, size, Radii.radiusPage.toPx()) }
                .clip(RoundedCornerShape(Radii.radiusPage))
                .background(c.island)
                .testTag(if (card != null) "start-card" else "start-row"),
        ) {
            if (card != null) {
                val fold = stringResource(R.string.start_fold)
                Column(Modifier.padding(start = 14.dp, end = 14.dp, top = 8.dp, bottom = 14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    PressBox(actions.fold, Modifier.fillMaxWidth().heightIn(min = 36.dp).testTag("start-fold").semantics { onClick(label = fold, action = null) }, shape = RoundedCornerShape(Radii.radiusControl)) {
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Txt(stringResource(R.string.start_title), Type.label, c.mutedForeground, Modifier.weight(1f))
                            Txt(progress, Type.label, c.mutedForeground, Modifier.testTag("start-progress"))
                            Ico(LucidePaths.ChevronUp, c.mutedForeground, size = 16.dp)
                        }
                    }
                    val w = words(card)
                    Column(Modifier.testTag("start-step-$card"), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Txt(w.title, Type.rowSemibold, c.foreground, maxLines = atLarge())
                        if (w.desc.isNotEmpty()) Txt(w.desc, Type.body, c.mutedForeground, maxLines = 4)
                        StepButtons(card, w, primary = true, actions)
                    }
                }
            } else {
                val state = stringResource(if (expanded) R.string.detail_actions_expanded else R.string.detail_actions_collapsed)
                PressBox(actions.toggle, Modifier.fillMaxWidth().heightIn(min = ControlsTouch.control).semantics { stateDescription = state }.testTag("start-toggle"), shape = RoundedCornerShape(Radii.radiusPage)) {
                    Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        StartRing(m.done, m.total)
                        Txt(stringResource(R.string.start_title), Type.rowMedium, c.foreground, Modifier.weight(1f))
                        Txt(progress, Type.xs, c.mutedForeground, Modifier.testTag("start-progress"))
                        Ico(if (expanded) LucidePaths.ChevronUp else LucidePaths.ChevronDown, c.subtleForeground, size = 16.dp)
                    }
                }
                if (expanded) {
                    Column(Modifier.padding(start = 14.dp, end = 14.dp, top = 4.dp, bottom = 12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Column(Modifier.testTag("start-steps"), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                            for (s in m.steps) StepItem(s, actions)
                        }
                        // Its text in line with the steps' (their mark and the gap, less the button's own room).
                        Box(Modifier.padding(start = 16.dp)) {
                            StartButton(stringResource(R.string.start_hide), "start-hide", StartButtonKind.Ghost, actions.hide)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun StepItem(s: StartStep, actions: StepActions) {
    val c = LocalColors.current
    val w = words(s.id)
    val state = stringResource(if (s.state == "skipped") R.string.start_skipped else R.string.start_done)
    Row(Modifier.fillMaxWidth().testTag("start-step-${s.id}"), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Box(
            Modifier
                .padding(top = 2.dp)
                .size(20.dp)
                .clip(CircleShape)
                .background(if (s.checked) c.success else Color.Transparent)
                .border(1.5.dp, if (s.checked) c.success else c.mutedForeground.copy(alpha = 0.5f), CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            if (s.checked) Ico(LucidePaths.Check, Color.White, size = 14.dp, stroke = 3f)
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            if (s.checked) {
                Txt(w.title, Type.rowMedium.copy(textDecoration = TextDecoration.LineThrough), c.mutedForeground, Modifier.semantics { contentDescription = "${w.title} ($state)" }, maxLines = atLarge())
            } else {
                Txt(w.title, Type.rowMedium, c.foreground, maxLines = atLarge())
                if (w.desc.isNotEmpty()) Txt(w.desc, Type.body, c.mutedForeground, maxLines = 4)
                StepButtons(s.id, w, primary = false, actions, open = true)
            }
        }
    }
}

@Composable
private fun StepButtons(id: String, w: StepWords, primary: Boolean, actions: StepActions, open: Boolean = true) {
    // In the list backups just wait with their button: Later is the card's.
    val second = w.skip && open && (id != "backup" || primary)
    if (w.go == null && !second) return
    FlowRow(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (w.go != null) StartButton(w.go, "start-go", if (primary) StartButtonKind.Primary else StartButtonKind.Quiet) { actions.go(id) }
        if (!second) return@FlowRow
        when {
            id == "devices" -> StartButton(stringResource(R.string.start_step_devices_only), "start-only-here", StartButtonKind.Ghost, actions.onlyHere)
            id == "backup" -> StartButton(stringResource(R.string.start_step_backup_later), "start-later", StartButtonKind.Ghost, actions.later)
            else -> StartButton(stringResource(R.string.start_skip), "start-skip", StartButtonKind.Ghost) { actions.skip(id) }
        }
    }
}

private enum class StartButtonKind { Primary, Quiet, Ghost }

/** The steps' buttons (the web's Button at phone size: default, its outline one as a quiet fill, ghost). */
@Composable
private fun StartButton(text: String, tag: String, kind: StartButtonKind, onClick: () -> Unit) {
    val c = LocalColors.current
    val shape = RoundedCornerShape(EnsydoTokens.radius.item)
    val fill = when (kind) {
        StartButtonKind.Primary -> c.primary
        StartButtonKind.Quiet -> c.fillQuiet
        else -> Color.Transparent
    }
    val ink = when (kind) {
        StartButtonKind.Primary -> c.onPrimary
        StartButtonKind.Quiet -> c.foreground
        StartButtonKind.Ghost -> c.mutedForeground
    }
    PressBox(onClick, Modifier.heightIn(min = ControlsTouch.control).testTag(tag), shape = shape, fill = fill) {
        Txt(text, Type.bodyMedium, ink, Modifier.padding(horizontal = 16.dp), maxLines = atLarge(), align = wrappedAlign())
    }
}

/** How far Get started is (the web's ProgressRing, coloured): a ring filling clockwise from the top. */
@Composable
private fun StartRing(done: Int, total: Int) {
    val color = LocalColors.current.success
    androidx.compose.foundation.Canvas(Modifier.size(20.dp)) {
        val k = size.width / 18f
        val r = 7f * k
        val w = 2.4f * k
        drawCircle(color.copy(alpha = 0.25f), radius = r, style = androidx.compose.ui.graphics.drawscope.Stroke(w))
        if (done > 0 && total > 0) {
            drawArc(
                color = color,
                startAngle = -90f,
                sweepAngle = 360f * done.coerceAtMost(total) / total,
                useCenter = false,
                topLeft = androidx.compose.ui.geometry.Offset(center.x - r, center.y - r),
                size = androidx.compose.ui.geometry.Size(2 * r, 2 * r),
                style = androidx.compose.ui.graphics.drawscope.Stroke(w, cap = androidx.compose.ui.graphics.StrokeCap.Round),
            )
        }
    }
}

/**
 * The account menu's Get started (the web's `menu-start`): there while steps are open, hidden or
 * not, with how far it is; a tap shows it again, opened, atop the Inbox ([onOpen]).
 */
// @feature:onboarding.get-started
@Composable
fun startMenuRow(vm: GetStartedViewModel?, onOpen: () -> Unit): PickRow? {
    val m = vm?.model?.collectAsStateWithLifecycle()?.value ?: return null
    if (!m.begun || m.open == 0) return null
    return PickRow("menu-start", stringResource(R.string.start_title), note = stringResource(R.string.start_progress, m.done, m.total), icon = rowIcon(LucidePaths.Rocket)) {
        vm.unhide()
        onOpen()
    }
}

/** Whether [GetStartedSlot] shows its card: a heading after it keeps its room. */
@Composable
internal fun getStartedShows(vm: GetStartedViewModel?): Boolean {
    if (vm == null || Guide.running) return false
    val model by vm.model.collectAsStateWithLifecycle()
    return model?.shown == true
}
