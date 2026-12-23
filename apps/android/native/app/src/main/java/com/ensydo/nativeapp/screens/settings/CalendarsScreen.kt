package com.ensydo.nativeapp.screens.settings

import android.content.res.Configuration
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.calendar.eventLook
import com.ensydo.nativeapp.screens.search.Ago
import com.ensydo.nativeapp.ui.ColorChoice
import com.ensydo.nativeapp.ui.ColorPanel
import com.ensydo.nativeapp.ui.ColorPick
import com.ensydo.nativeapp.ui.ColorPicker
import com.ensydo.nativeapp.ui.ColorSwatches
import com.ensydo.nativeapp.ui.CoreColorPicker
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.GreyPage
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.TextAction
import com.ensydo.nativeapp.ui.SheetField
import com.ensydo.nativeapp.ui.SheetTitle
import com.ensydo.nativeapp.ui.SwitchRow
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.dates.ReminderWord
import com.ensydo.nativeapp.ui.lucide.Bell
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.ChevronDown
import com.ensydo.nativeapp.ui.menuItemColors
import com.ensydo.nativeapp.ui.timeLabel
import com.ensydo.nativeapp.ui.tokens.Radii
import com.ensydo.nativeapp.ui.lucide.ArrowLeft
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.lucide.Info
import com.ensydo.nativeapp.ui.lucide.Plus
import com.ensydo.nativeapp.ui.lucide.RefreshCw
import com.ensydo.nativeapp.ui.lucide.Trash2
import com.ensydo.nativeapp.ui.tap
import com.ensydo.nativeapp.ui.timeAgo
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * Settings › Calendars (the web's CalendarSettings and CalendarSettingsDetail at phone width): the
 * subscribed calendars, each with its colour, name and how its fetching goes; + adds one by its
 * link (the core tries it first), a tap opens it in a sheet (name, colour, Show, In Today and
 * Upcoming, its notifications and all-day time, its link, Refresh now, Remove with the toast's
 * Undo). Below them the planning hours Plan mode looks within (synced settings: [onPlanHours]).
 * The words are the shell's, the rest the core's (`CalendarsScreen`).
 */
@Composable
fun CalendarsScreen(
    vm: CalendarsViewModel,
    onBack: () -> Unit,
    onRemove: (String) -> Unit,
    colors: ColorPicker = CoreColorPicker,
    onPlanHours: (List<PlanDay?>) -> Unit = {},
) {
    val state by vm.state.collectAsState()
    val model = (state as? ScreenState.Ready)?.model
    var adding by rememberSaveable { mutableStateOf(false) }
    var openId by rememberSaveable { mutableStateOf<String?>(null) }
    CalendarsContent(state, onBack, onAdd = { adding = true }, onOpen = { openId = it }, onRefreshAll = { vm.refresh(null) }, onPlanHours = onPlanHours)

    val addCheck = model?.check?.takeIf { it.id == null }
    // Added: the sheet closes, and the check is forgotten.
    LaunchedEffect(addCheck?.done) {
        if (addCheck?.done == true && adding) {
            adding = false
            vm.forgetCheck()
        }
    }
    EnsydoSheet(visible = adding, onDismiss = {
        adding = false
        vm.forgetCheck()
    }) {
        AddCalendarBody(model?.freshColor ?: "blue", addCheck, colors, vm::add)
    }

    val opened = openId?.let { id -> model?.calendars?.find { it.id == id } }
    // Gone (removed here or elsewhere): its sheet closes.
    LaunchedEffect(model != null && opened == null) { if (model != null && opened == null) openId = null }
    EnsydoSheet(visible = opened != null, onDismiss = {
        openId = null
        vm.forgetCheck()
    }) {
        if (opened != null) {
            CalendarBody(
                opened,
                model?.check?.takeIf { it.id == opened.id },
                colors,
                notifyChoices = model?.notifyChoices.orEmpty(),
                allDayAt = model?.allDayAt ?: "09:00",
                onChange = { vm.change(opened.id, it) },
                onRelink = { vm.relink(opened.id, it) },
                onLinked = vm::forgetCheck,
                onRefresh = { vm.refresh(opened.id) },
                onRemove = {
                    openId = null
                    onRemove(opened.id)
                },
            )
        }
    }
}

/** The page: the app bar (back, Refresh calendars, Add calendar), the note that this app fetches them, the calendars. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CalendarsContent(
    state: ScreenState<CalendarsModel>,
    onBack: () -> Unit,
    onAdd: () -> Unit,
    onOpen: (String) -> Unit,
    onRefreshAll: () -> Unit,
    onPlanHours: (List<PlanDay?>) -> Unit = {},
) {
    val synced = LocalSynced.current
    val model = (state as? ScreenState.Ready)?.model
    val nav = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
    GreyPage { Column(Modifier.fillMaxSize().testTag(Route.Calendars.tag)) {
        val c = LocalColors.current
        val back = stringResource(R.string.action_back)
        val refresh = stringResource(R.string.calendars_refresh_all)
        val add = stringResource(R.string.calendars_add)
        // A stock Material 3 app bar (ui/Material.kt styles it from the web's tokens).
        TopAppBar(
            title = { Text(stringResource(R.string.settings_calendars), maxLines = 1, overflow = TextOverflow.Ellipsis) },
            navigationIcon = {
                IconButton(onClick = onBack, modifier = Modifier.testTag("calendars-back").semantics { contentDescription = back }) {
                    Ico(LucidePaths.ArrowLeft, c.foreground)
                }
            },
            actions = {
                // @feature:calendars.manage
                IconButton(
                    onClick = onRefreshAll,
                    enabled = model != null && !model.refreshing && model.calendars.any { !it.hidden },
                    modifier = Modifier.testTag("calendars-refresh-all").semantics { contentDescription = refresh },
                ) {
                    Ico(LucidePaths.RefreshCw, if (model?.refreshing == true) c.mutedForeground else c.foreground)
                }
                // @feature:calendars.add-ics
                IconButton(onClick = onAdd, enabled = model != null, modifier = Modifier.testTag("calendars-add").semantics { contentDescription = add }) {
                    Ico(LucidePaths.Plus, c.foreground)
                }
            },
            colors = TopAppBarDefaults.topAppBarColors(
                containerColor = c.background,
                titleContentColor = c.foreground,
                navigationIconContentColor = c.foreground,
                actionIconContentColor = c.foreground,
            ),
        )
        if (model == null) return@Column
        LazyColumn(Modifier.fillMaxSize().testTag("calendar-list"), contentPadding = PaddingValues(top = 4.dp, bottom = 24.dp + nav)) {
            item(key = "direct", contentType = "note") { DirectNote() }
            if (model.calendars.isEmpty()) {
                item(key = "none", contentType = "none") {
                    Txt(stringResource(R.string.calendars_none), Type.row, c.mutedForeground, Modifier.padding(horizontal = 24.dp, vertical = 8.dp).testTag("calendars-none"))
                }
            } else {
                item(key = "calendars", contentType = "group") {
                    Group(null) {
                        model.calendars.forEach { cal ->
                            CalendarRow(cal, model.notifyChoices) { onOpen(cal.id) }
                        }
                    }
                }
            }
            // @feature:calendar.plan-hours
            item(key = "plan-hours", contentType = "plan-hours") { PlanHoursGroup(synced.planHours, synced.weekStart, onPlanHours) }
        }
    } }
}

/** This app fetches calendars itself, not through the server (the web's `calendars_direct` banner). */
@Composable
private fun DirectNote() {
    val c = LocalColors.current
    Row(
        Modifier.fillMaxWidth().padding(start = 24.dp, end = 24.dp, bottom = 16.dp).testTag("calendars-direct"),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Ico(LucidePaths.Info, c.mutedForeground, 16.dp, modifier = Modifier.padding(top = 2.dp))
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Txt(stringResource(R.string.calendars_direct_title), Type.rowMedium, c.foreground)
            Txt(stringResource(R.string.calendars_direct), Type.meta, c.mutedForeground, maxLines = 4)
        }
    }
}

/** A calendar: its colour, its name (quiet while hidden) and how its fetching goes; a tap opens it. */
@Composable
private fun CalendarRow(cal: CalendarItem, notifyChoices: List<NotifyChoice>, onOpen: () -> Unit) {
    val c = LocalColors.current
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 52.dp)
            .tap(onClick = onOpen)
            .testTag("calendar-${cal.id}")
            .padding(horizontal = 16.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.size(12.dp).background(eventLook(c, cal.color, false).fill, RoundedCornerShape(EnsydoTokens.radius.swatch)).testTag("calendar-dot"))
        Column(Modifier.weight(1f)) {
            Txt(cal.name, Type.rowMedium, if (cal.hidden) c.mutedForeground else c.foreground, maxLines = 1)
            val failed = cal.error != null && !cal.loading
            Row(
                Modifier.testTag("calendar-status").semantics(mergeDescendants = true) {},
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Txt(calendarStatus(cal), Type.meta, if (failed) c.destructive else c.mutedForeground, Modifier.weight(1f, fill = false), maxLines = 3)
                // Like the web: a calendar that notifies says when, after a bell.
                val notify = notifyChoices.find { it.value == cal.notify }?.takeIf { it.value != "off" }
                if (!failed && notify != null) {
                    Txt("·", Type.meta, c.mutedForeground, Modifier.clearAndSetSemantics {})
                    Ico(LucidePaths.Bell, c.mutedForeground, 12.dp)
                    Txt(notifyLabel(notify), Type.meta, c.mutedForeground, Modifier.testTag("calendar-row-notify"), maxLines = 1)
                }
            }
        }
        Ico(LucidePaths.ChevronRight, c.mutedForeground, 16.dp)
    }
}

/** How a calendar's fetching goes, in words: fetching, its error, when it was updated, or never. */
@Composable
internal fun calendarStatus(cal: CalendarItem): String {
    val error = cal.error
    return when {
        cal.loading -> stringResource(R.string.calendars_loading)
        error != null -> calendarError(error)
        cal.fetched -> stringResource(R.string.calendars_updated, timeAgo(cal.updatedAgo))
        else -> stringResource(R.string.calendars_never)
    }
}

/** What a fetch's error code says (`calendarError`): `upstream:404` names the host's status. */
@Composable
internal fun calendarError(code: String): String {
    val status = code.substringAfter(':', "?")
    return when (code.substringBefore(':')) {
        "invalid_url" -> stringResource(R.string.calendars_error_invalid_url)
        "blocked" -> stringResource(R.string.calendars_error_blocked)
        "unreachable" -> stringResource(R.string.calendars_error_unreachable)
        "timeout" -> stringResource(R.string.calendars_error_timeout)
        "too_large" -> stringResource(R.string.calendars_error_too_large)
        "too_many_redirects" -> stringResource(R.string.calendars_error_too_many_redirects)
        "upstream" -> stringResource(R.string.calendars_error_upstream, status)
        "not_calendar" -> stringResource(R.string.calendars_error_not_calendar)
        "rate_limited" -> stringResource(R.string.calendars_error_rate_limited)
        "offline" -> stringResource(R.string.calendars_error_offline)
        else -> stringResource(R.string.calendars_error_other)
    }
}

/**
 * Add calendar: its link, its name (empty: the feed's), its colour (a new one's is the core's
 * [freshColor]). Add sends them to the core, which tries the link first: [check] says how that
 * goes ("Checking…", why it can't be used).
 */
// @feature:calendars.add-ics
@Composable
fun AddCalendarBody(freshColor: String, check: CalendarCheck?, colors: ColorPicker, onAdd: (url: String, name: String, color: String) -> Unit) {
    val c = LocalColors.current
    var url by rememberSaveable { mutableStateOf("") }
    var name by rememberSaveable { mutableStateOf("") }
    // The core's fresh colour until one is picked (it may arrive after the sheet opened).
    var picked by rememberSaveable { mutableStateOf(false) }
    var pick by rememberSaveable { mutableStateOf<String?>(null) }
    val colour = if (picked) pick else freshColor
    val choice = rememberColorChoice(colour, colors) {
        picked = true
        pick = it
    }
    val checking = check?.checking == true
    Column(Modifier.verticalScroll(rememberScrollState()).testTag("calendar-new")) {
        SheetTitle(stringResource(R.string.calendars_add))
        SheetField(stringResource(R.string.calendars_link), url, { url = it }, tag = "calendar-url", keyboard = KeyboardType.Uri)
        Txt(stringResource(R.string.calendars_link_hint), Type.meta, c.mutedForeground, Modifier.padding(horizontal = 20.dp, vertical = 2.dp), maxLines = 6)
        SheetField(stringResource(R.string.calendars_name), name, { name = it }, tag = "calendar-name", ime = ImeAction.Done)
        Box(Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) {
            choice.panel?.let { panel -> ColorSwatches(panel) { choice.pick(it) } }
        }
        check?.error?.let { CheckError(it) }
        PrimaryButton(
            stringResource(if (checking) R.string.calendars_checking else R.string.calendars_add),
            "calendar-add",
            enabled = url.isNotBlank() && !checking,
        ) { onAdd(url, name, colour ?: "gray") }
    }
}

/** Why a tried link can't be used. */
@Composable
private fun CheckError(code: String) {
    Txt(calendarError(code), Type.meta, LocalColors.current.destructive, Modifier.padding(horizontal = 20.dp, vertical = 4.dp).testTag("calendar-check-error"), maxLines = 3)
}

/**
 * One calendar (the web's CalendarSettingsDetail): its name (saved when the sheet closes, an
 * empty one keeps the saved), colour, Show, In Today and Upcoming, its link (short; Change link
 * opens the field, and the core tries the new one before it's saved), its notifications (the
 * core's [notifyChoices], and whether all-day events notify, at [allDayAt]), Refresh now and Remove.
 */
// @feature:calendars.manage
@Composable
fun CalendarBody(
    cal: CalendarItem,
    check: CalendarCheck?,
    colors: ColorPicker,
    notifyChoices: List<NotifyChoice> = emptyList(),
    allDayAt: String = "09:00",
    onChange: (CalendarChange) -> Unit,
    onRelink: (String) -> Unit,
    onLinked: () -> Unit,
    onRefresh: () -> Unit,
    onRemove: () -> Unit,
) {
    val c = LocalColors.current
    var name by rememberSaveable(cal.id) { mutableStateOf(cal.name) }
    // Saved as on the web (blur and Enter), and when the sheet closes; each name once.
    var sent by remember(cal.id) { mutableStateOf(cal.name) }
    val save by rememberUpdatedState {
        val next = name.trim()
        if (next.isNotEmpty() && next != cal.name && next != sent) {
            sent = next
            onChange(CalendarChange.Name(next))
        }
    }
    val focus = LocalFocusManager.current
    DisposableEffect(cal.id) {
        onDispose { save() }
    }
    val choice = rememberColorChoice(cal.color, colors) { onChange(CalendarChange.Color(it ?: "gray")) }
    var linking by rememberSaveable(cal.id) { mutableStateOf(false) }
    var link by rememberSaveable(cal.id) { mutableStateOf(cal.url) }
    LaunchedEffect(check?.done) {
        if (check?.done == true && linking) {
            linking = false
            onLinked()
        }
    }
    Column(Modifier.verticalScroll(rememberScrollState()).testTag("calendar-open")) {
        SheetTitle(cal.name)
        SheetField(
            stringResource(R.string.calendars_name),
            name,
            { name = it },
            tag = "calendar-name",
            ime = ImeAction.Done,
            capitals = KeyboardCapitalization.Sentences,
            modifier = Modifier.onFocusChanged { if (!it.hasFocus) save() },
            onDone = {
                save()
                focus.clearFocus()
            },
        )
        Box(Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) {
            choice.panel?.let { panel -> ColorSwatches(panel) { choice.pick(it) } }
        }
        SwitchRow(stringResource(R.string.calendars_show), !cal.hidden, "calendar-show") { onChange(CalendarChange.Show(it)) }
        SwitchRow(stringResource(R.string.calendars_in_today), cal.inToday, "calendar-in-today", enabled = !cal.hidden) { onChange(CalendarChange.InToday(it)) }
        // @feature:calendars.notifications
        if (notifyChoices.isNotEmpty()) {
            NotifyRow(cal.notify, notifyChoices) { onChange(CalendarChange.Notify(it)) }
            if (cal.notify != "off") {
                val desc = if (cal.notify == "alarms") {
                    stringResource(R.string.calendars_notify_alarms)
                } else {
                    stringResource(R.string.calendars_notify_all_day_at, timeLabel(allDayAt))
                }
                SwitchRow(stringResource(R.string.calendars_notify_all_day), cal.notifyAllDay, "calendar-notify-all-day", desc) {
                    onChange(CalendarChange.NotifyAllDay(it))
                }
            }
        }
        if (linking) {
            SheetField(stringResource(R.string.calendars_link), link, { link = it }, tag = "calendar-link-input", keyboard = KeyboardType.Uri, ime = ImeAction.Done)
            check?.error?.let { CheckError(it) }
            val checking = check?.checking == true
            PrimaryButton(
                stringResource(if (checking) R.string.calendars_checking else R.string.action_save),
                "calendar-link-save",
                enabled = link.isNotBlank() && !checking,
            ) { onRelink(link) }
            // As the web's Cancel: the saved link stays, and the tried one's error goes.
            TextAction(stringResource(R.string.action_cancel), "calendar-link-cancel", Modifier.align(Alignment.CenterHorizontally)) {
                linking = false
                link = cal.url
                onLinked()
            }
        } else {
            Row(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp)
                    .tap { linking = true }
                    .testTag("calendar-link")
                    .padding(horizontal = 16.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f)) {
                    Txt(stringResource(R.string.calendars_link_change), Type.row, c.foreground)
                    Txt(cal.shortUrl, Type.meta, c.mutedForeground, maxLines = 1)
                }
                Ico(LucidePaths.ChevronRight, c.mutedForeground, 16.dp)
            }
        }
        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 8.dp), horizontalArrangement = Arrangement.SpaceBetween) {
            // Stock Material 3 text buttons with Lucide icons (ui/Material.kt styles them).
            TextButton(onClick = onRefresh, enabled = !cal.hidden && !cal.loading, modifier = Modifier.testTag("calendar-refresh")) {
                Ico(LucidePaths.RefreshCw, if (!cal.hidden && !cal.loading) c.foreground else c.mutedForeground, 16.dp)
                Spacer(Modifier.width(8.dp))
                Text(stringResource(R.string.calendars_refresh), color = if (!cal.hidden && !cal.loading) c.foreground else c.mutedForeground)
            }
            TextButton(onClick = onRemove, modifier = Modifier.testTag("calendar-remove")) {
                Ico(LucidePaths.Trash2, c.destructive, 16.dp)
                Spacer(Modifier.width(8.dp))
                Text(stringResource(R.string.calendars_remove), color = c.destructive)
            }
        }
    }
}

/**
 * When a calendar's events notify (the web's `calendar-notify` select): its name, what's picked
 * and a chevron; a tap opens the choices in a stock M3 menu, the picked one checked. `calendar-notify`
 * is the row, `calendar-notify-<value>` each choice.
 */
// @feature:calendars.notifications
@Composable
private fun NotifyRow(notify: String, choices: List<NotifyChoice>, onPick: (String) -> Unit) {
    val c = LocalColors.current
    var open by remember { mutableStateOf(false) }
    val label = stringResource(R.string.calendars_notify)
    Box {
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .tap(role = Role.DropdownList) { open = true }
                .testTag("calendar-notify")
                .padding(horizontal = 16.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Txt(label, Type.row, c.foreground, Modifier.weight(1f))
            Txt(notifyLabel(choices.find { it.value == notify }), Type.row, c.mutedForeground, Modifier.testTag("calendar-notify-value"), maxLines = 1)
            Ico(LucidePaths.ChevronDown, c.mutedForeground, 16.dp)
        }
        DropdownMenu(
            expanded = open,
            onDismissRequest = { open = false },
            shape = RoundedCornerShape(Radii.radiusXl),
            modifier = Modifier.testTag("calendar-notify-menu"),
        ) {
            for (choice in choices) {
                DropdownMenuItem(
                    text = { Text(notifyLabel(choice), maxLines = 1) },
                    trailingIcon = { if (choice.value == notify) Ico(LucidePaths.Check, c.foreground, 16.dp) },
                    onClick = {
                        open = false
                        if (choice.value != notify) onPick(choice.value)
                    },
                    colors = menuItemColors(),
                    modifier = Modifier.testTag("calendar-notify-${choice.value}"),
                )
            }
        }
    }
}

/** How a notification choice is said (`calendarNotifyLabel`); none read as off, as the core reads unknown values. */
@Composable
internal fun notifyLabel(choice: NotifyChoice?): String {
    val before = choice?.before
    return when {
        choice == null || choice.value == "off" -> stringResource(R.string.calendars_notify_off)
        choice.value == "alarms" -> stringResource(R.string.calendars_notify_alarms)
        before != null -> stringResource(R.string.reminder_before, amount(before))
        else -> stringResource(R.string.calendars_notify_start)
    }
}

/** "10 minutes", "1 hour": a reminder's amount in its unit. */
@Composable
private fun amount(w: ReminderWord): String = when (w.unit) {
    "week" -> pluralStringResource(R.plurals.unit_week, w.amount, w.amount)
    "day" -> pluralStringResource(R.plurals.unit_day, w.amount, w.amount)
    "hour" -> pluralStringResource(R.plurals.unit_hour, w.amount, w.amount)
    else -> pluralStringResource(R.plurals.unit_minute, w.amount, w.amount)
}

/** The core's swatches for [color] (off the main thread), and a pick that asks the core what it makes of the colour. */
private class ColorState(val panel: ColorPanel?, val pick: (ColorPick) -> Unit)

@Composable
private fun rememberColorChoice(color: String?, colors: ColorPicker, onColor: (String?) -> Unit): ColorState {
    var choice by remember { mutableStateOf<ColorChoice?>(null) }
    val scope = rememberCoroutineScope()
    // One pick at a time, each on the colour the one before left.
    val picks = remember { Mutex() }
    val current by rememberUpdatedState(color)
    val changed by rememberUpdatedState(onColor)
    LaunchedEffect(color) {
        if (choice?.takeIf { it.color == color } == null) choice = colors.pick(color, null)
    }
    return ColorState(choice?.panel) { pick ->
        scope.launch {
            picks.withLock {
                val next = colors.pick(choice?.color ?: current, pick)
                choice = next
                if (next.color != current) changed(next.color)
            }
        }
    }
}

/** A sample model for the previews and the screenshot tests' fallbacks. */
internal val SampleCalendars = CalendarsModel(
    calendars = listOf(
        CalendarItem("home", "Family", "green", "https://cal.example/home.ics", "cal.example/home.ics", false, true, null, false, true, Ago(5, Ago.Unit.Minute)),
        CalendarItem("work", "Work", "blue", "https://cal.example/work.ics", "cal.example/…/basic.ics", false, true, "upstream:404", false, true, Ago(3, Ago.Unit.Minute)),
    ),
    refreshing = false,
    freshColor = "red",
    check = null,
)

@Preview(name = "Light", widthDp = 412, showBackground = true)
@Preview(name = "Dark", widthDp = 412, showBackground = true, uiMode = Configuration.UI_MODE_NIGHT_YES)
@Composable
private fun CalendarsContentPreview() {
    EnsydoTheme { CalendarsContent(ScreenState.Ready(SampleCalendars), {}, {}, {}, {}) }
}
