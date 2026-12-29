package com.ensydo.nativeapp.screens.routines

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.stateDescription
import com.ensydo.nativeapp.screens.list.HeadingNameField
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.TextRange
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.getValue
import androidx.compose.foundation.clickable
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.IconButton
import com.ensydo.nativeapp.ui.OutlinedIconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.EnsydoColors
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.WordsRow
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.lucide.Ban
import com.ensydo.nativeapp.ui.lucide.BrushCleaning
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.Ellipsis
import com.ensydo.nativeapp.ui.lucide.Flame
import com.ensydo.nativeapp.ui.lucide.Minus
import com.ensydo.nativeapp.ui.lucide.Plus
import com.ensydo.nativeapp.ui.lucide.UserPlus
import com.ensydo.nativeapp.ui.tokens.ControlsTouch

/**
 * A routine's details in its sheet (`HabitDetail.svelte` at phone width): its icon, name, kind and
 * how often; the streak (Do), days without (Avoid) or when it's due (Chore) beside today's ring
 * (a tap checks today in, a hold opens its Add sheet: [onTap], [onAdd]) and its minus; + Add and
 * Skip today; the year's days; the three numbers. Nothing while the core builds them.
 */
// @feature:habits.details
@Composable
fun RoutineDetails(
    state: ScreenState<RoutineDetailsModel>,
    onTap: (date: String, tap: Tap) -> Unit = { _, _ -> },
    onAdd: (date: String) -> Unit = {},
    month: ScreenState<RoutineMonthModel> = ScreenState.Loading,
    onMonth: (String) -> Unit = {},
    onMonthDay: (date: String, tap: MonthTap) -> Unit = { _, _ -> },
    onMenu: (() -> Unit)? = null,
    onShare: (() -> Unit)? = null,
    onJoin: (Boolean) -> Unit = {},
    describing: Boolean = false,
    onDescribing: (Boolean) -> Unit = {},
    onDescribe: ((typed: String, was: String) -> Unit)? = null,
) {
    val c = LocalColors.current
    val model = (state as? ScreenState.Ready)?.model
    Column(
        Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .padding(start = 16.dp, end = 16.dp, bottom = 24.dp)
            .navigationBarsPadding()
            .testTag("routine-details"),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        if (model == null) {
            Spacer(Modifier.height(240.dp))
            return@Column
        }
        val r = model.routine
        val ink = c.routineInk(r.color)
        // Today: the last of the card's days, the core's.
        val today = r.recent.lastOrNull()?.date
        // One only watched has its ⋯ too: Category and Stop watching (`HabitDetail.svelte`).
        Head(model, ink, c, onMenu, onShare.takeUnless { r.watching })
        // @feature:habits.description
        // (Another routine opened over this one: what's typed is this one's.)
        key(r.id) { Description(model.description, model.descriptionMax, describing, onDescribing, onDescribe.takeUnless { r.watching }, c) }
        // @feature:habits.details
        when {
            r.watching -> WatchNote(model.owner, c)
            !r.takesPart -> NotJoined(c, onJoin)
        }
        // Not in: no streak, ring or Add (`HabitDetail.svelte`).
        if (r.takesPart || r.watching) Lead(model, ink, c, today, onTap, onAdd)
        if (today != null && r.takesPart) Actions(model, c, { onTap(today, it) }, { onAdd(today) })
        model.people?.let { RoutinePeopleBlock(it, ink, onJoin) }
        YearGrid(model.year, today, r.kind, ink, c)
        Stats(model, c)
        RoutineMonth(month, r.name.ifEmpty { stringResource(R.string.untitled) }, ink, onMonth, onMonthDay)
    }
}

/**
 * The icon in its tile, the name, "Do · Every day" (and "· Archived"), Share ([onShare]) and the
 * ⋯ menu ([onMenu]); neither for a routine the user only watches.
 */
@Composable
private fun Head(model: RoutineDetailsModel, ink: RoutineInk, c: EnsydoColors, onMenu: (() -> Unit)?, onShare: (() -> Unit)?) {
    val r = model.routine
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Box(
            Modifier.size(40.dp).background(ink.ink.copy(alpha = if (c.dark) 0.12f else 0.08f), RoundedCornerShape(EnsydoTokens.radius.tile)),
            contentAlignment = Alignment.Center,
        ) { RoutineIcon(r.icon, ink.icon, 20.dp) }
        Column(Modifier.weight(1f)) {
            Txt(r.name.ifEmpty { stringResource(R.string.untitled) }, RoutineType.heading, c.foreground, Modifier.semantics { heading() }.testTag("routine-title"), maxLines = atLarge())
            WordsRow {
                val kc = c.kindColor(r.kind)
                Ico(kindIcon(r.kind), kc, 12.dp)
                Spacer(Modifier.width(3.dp))
                Txt(kindLabel(r.kind), RoutineType.xsMedium, kc)
                Txt(" · " + oftenLabel(r.often), Type.xs, c.mutedForeground, Modifier.testTag("routine-often"), maxLines = atLarge())
                if (model.archived) Txt(" · " + stringResource(R.string.habit_archived), Type.xs, c.mutedForeground)
            }
        }
        if (onShare != null) {
            // @feature:habits.share @feature:share.routines
            // Share, where it's seen (`HabitDetail.svelte`): a person with a + while it's only the
            // user's, else the faces of the people it's shared with.
            val shared = model.sharedWith
            val label = if (shared.isEmpty()) stringResource(R.string.habit_share_button) else sharedLabel(shared)
            val tag = Modifier.semantics { contentDescription = label }.testTag("routine-share-open")
            if (shared.isEmpty()) {
                IconButton(onShare, tag.size(ControlsTouch.controlSm)) { Ico(LucidePaths.UserPlus, c.mutedForeground, ControlsTouch.controlIcon) }
            } else {
                // `sm`, ghost, `px-1.5`: as wide as the faces.
                TextButton(onShare, tag.height(ControlsTouch.controlSm), contentPadding = PaddingValues(horizontal = 6.dp)) { SharedFaces(shared, c) }
            }
        }
        if (onMenu != null) {
            val label = stringResource(R.string.habit_menu)
            // `icon-sm`, ghost, muted: finger-sized.
            IconButton(onMenu, Modifier.size(ControlsTouch.controlSm).semantics { contentDescription = label }.testTag("routine-menu-open")) {
                Ico(LucidePaths.Ellipsis, c.mutedForeground, ControlsTouch.controlIcon)
            }
        }
    }
}

/**
 * Its description (`RoutineDescription.svelte`), a line under the head: a tap types it in place
 * ([onDescribe]: none for one only watched), as the ⋯'s Add description does ([describing]); Done
 * or leaving the field keeps it, handed on with the text it was typed over, Back drops what was typed.
 */
// @feature:habits.description
@Composable
private fun Description(text: String, max: Int, describing: Boolean, onDescribing: (Boolean) -> Unit, onDescribe: ((typed: String, was: String) -> Unit)?, c: EnsydoColors) {
    if (describing && onDescribe != null) {
        // As it was when typing started: a synced change doesn't replace what's being typed.
        val was = remember { text }
        var draft by remember { mutableStateOf(TextFieldValue(was, TextRange(was.length))) }
        val ended = remember { booleanArrayOf(false) }
        fun end(typed: String?) {
            if (ended[0]) return
            ended[0] = true
            onDescribing(false)
            if (typed != null && typed.trim() != was) onDescribe(typed, was)
        }
        // Gone with its sheet (another routine's reminder tapped): kept, as on leaving the field.
        val leave by rememberUpdatedState { end(draft.text) }
        DisposableEffect(Unit) { onDispose { leave() } }
        Row(Modifier.fillMaxWidth().background(c.foreground.copy(alpha = 0.06f), RoundedCornerShape(EnsydoTokens.radius.control)).padding(horizontal = 4.dp, vertical = 2.dp)) {
            HeadingNameField(
                draft,
                { draft = typedUpTo(draft, it.copy(text = it.text.replace('\n', ' ')), max) },
                stringResource(R.string.view_description),
                "routine-description-input",
                Type.body,
                placeholder = stringResource(R.string.habit_description_add),
                // (As typed by now: a field going away says what it last drew.)
            ) { typed -> end(typed?.let { draft.text }) }
        }
        return
    }
    if (text.isBlank()) return
    Txt(
        text,
        Type.body,
        c.mutedForeground,
        Modifier
            .fillMaxWidth()
            .then(if (onDescribe != null) Modifier.clickable(onClickLabel = stringResource(R.string.view_description)) { onDescribing(true) } else Modifier)
            .testTag("routine-description"),
        maxLines = 6,
    )
}

/**
 * [new] as typed over [old] in a field of at most [max] UTF-16 units, as the web's `maxlength`:
 * what's typed or pasted past it is left off, but text already longer isn't cut (deleting works).
 */
internal fun typedUpTo(old: String, new: String, max: Int): String {
    if (new.length <= max || new.length <= old.length) return new
    val start = old.commonPrefixWith(new).length
    val end = old.substring(start).commonSuffixWith(new.substring(start)).length
    val removed = old.length - start - end
    val room = (max - (old.length - removed)).coerceAtLeast(0)
    var put = new.substring(start, new.length - end).take(room)
    // Not half a surrogate pair.
    if (put.isNotEmpty() && put.last().isHighSurrogate()) put = put.dropLast(1)
    return old.substring(0, start) + put + old.substring(old.length - end)
}

/** The same for a field's value: the cursor after what went in. */
internal fun typedUpTo(old: TextFieldValue, new: TextFieldValue, max: Int): TextFieldValue {
    val text = typedUpTo(old.text, new.text, max)
    if (text == new.text) return new
    if (text == old.text) return old
    // After what went in: before the old text's tail that stayed.
    val start = old.text.commonPrefixWith(new.text).length
    val end = old.text.substring(start).commonSuffixWith(new.text.substring(start)).length
    return TextFieldValue(text, TextRange(text.length - end))
}

/** The streak, days without or due day, and today's ring. */
// @feature:habits.check-in
@Composable
private fun Lead(
    model: RoutineDetailsModel,
    ink: RoutineInk,
    c: EnsydoColors,
    today: String?,
    onTap: (String, Tap) -> Unit,
    onAdd: (String) -> Unit,
) {
    val r = model.routine
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        val streak = r.streak?.toInt() ?: 0
        val best = r.best?.toInt() ?: 0
        when (r.kind) {
            "avoid" -> {
                Ico(LucidePaths.Ban, c.tintTone("orange").ink, 28.dp)
                Column(Modifier.weight(1f)) {
                    Txt(stringResource(R.string.routine_streak), RoutineType.xsMedium, c.mutedForeground)
                    Spacer(Modifier.height(4.dp))
                    Txt(pluralStringResource(R.plurals.routine_card_days_without, streak, streak), RoutineType.lead, c.foreground, Modifier.testTag("routine-without"), maxLines = atLarge())
                    Spacer(Modifier.height(4.dp))
                    Txt(pluralStringResource(R.plurals.routine_card_best_days, best, best), Type.xs, c.mutedForeground)
                }
            }
            "chore" -> {
                Ico(LucidePaths.BrushCleaning, c.tintTone("blue").ink, 28.dp)
                Column(Modifier.weight(1f)) {
                    val overdue = (r.dueIn ?: 0) < 0
                    dueLabel(r.dueIn)?.let { Txt(it, RoutineType.lead, if (overdue) c.warning else c.foreground, Modifier.testTag("routine-due"), maxLines = atLarge()) }
                    ChoreLine(r, c, Modifier.padding(top = 4.dp), wraps = true)
                }
            }
            else -> {
                Ico(LucidePaths.Flame, c.warning, 28.dp)
                Column(Modifier.weight(1f)) {
                    Txt(stringResource(R.string.routine_streak), RoutineType.xsMedium, c.mutedForeground)
                    Spacer(Modifier.height(4.dp))
                    Txt(streak.toString(), RoutineType.streak, c.foreground, Modifier.testTag("routine-streak"))
                    Spacer(Modifier.height(4.dp))
                    Txt(streakLabel(r.streakUnit, streak) + " · " + stringResource(R.string.stat_best) + " " + best, Type.xs, c.mutedForeground, maxLines = atLarge())
                }
            }
        }
        if (model.less && today != null) {
            val less = stringResource(R.string.habit_remove_one)
            OutlinedIconButton(LucidePaths.Minus, less, { onTap(today, Taps.less()) }, Modifier.testTag("routine-less"), enabled = model.lessOn)
        }
        if (!r.watching) {
            val add = stringResource(R.string.routine_card_add)
            TodayRing(model, ink, c, Modifier.then(if (today == null) Modifier else Modifier.hold(add, { onTap(today, Taps.ring()) }, { onAdd(today) })))
        }
    }
}

/** + Add (the day's Add sheet) and Skip today, under the ring (`HabitDetail.svelte`). */
// @feature:habits.check-in @feature:habits.skip
@Composable
private fun Actions(model: RoutineDetailsModel, c: EnsydoColors, onTap: (Tap) -> Unit, onAdd: () -> Unit) {
    if (!model.add && !model.canSkip) return
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp, Alignment.End)) {
        if (model.add) {
            TextButton(onAdd, Modifier.testTag("routine-add-open")) {
                Ico(LucidePaths.Plus, c.mutedForeground, 16.dp)
                Spacer(Modifier.width(4.dp))
                Text(stringResource(R.string.routine_card_add), color = c.mutedForeground)
            }
        }
        if (model.canSkip) {
            TextButton({ onTap(Taps.skip()) }, Modifier.testTag("routine-skip")) {
                Text(stringResource(if (model.skipped) R.string.habit_unskip_today else R.string.habit_skip_today), color = c.mutedForeground)
            }
        }
    }
}

/** A tap and a hold (`HabitCheck`'s onhold), as a button. */
@OptIn(ExperimentalFoundationApi::class)
private fun Modifier.hold(holdLabel: String, onClick: () -> Unit, onHold: () -> Unit): Modifier =
    this.clip(CircleShape).combinedClickable(role = Role.Button, onLongClickLabel = holdLabel, onLongClick = onHold, onClick = onClick)

/** Today's check, large (`HabitCheck` lg): filled with a tick once done, else how far today got. */
@Composable
private fun TodayRing(model: RoutineDetailsModel, ink: RoutineInk, c: EnsydoColors, modifier: Modifier = Modifier) {
    val r = model.routine
    val done = r.done
    val amount = num(model.todayAmount)
    val both = amount + "/" + num(model.todayNeed)
    // "1500/2000" runs over the ring: then only how much is done, the goal still read out.
    val measurer = rememberTextMeasurer()
    val fits = with(LocalDensity.current) { measurer.measure(both, RoutineType.value, maxLines = 1).size.width.toDp() } <= 47.dp
    val name = r.name.ifEmpty { stringResource(R.string.untitled) }
    val said = when {
        r.kind == "avoid" -> stringResource(R.string.routine_card_slip_log_for, name)
        r.more -> stringResource(R.string.habit_add_one, name)
        else -> stringResource(R.string.habit_check, name)
    }
    val how = when {
        done && r.kind != "avoid" -> stringResource(R.string.habit_state_done)
        model.todayNeed > 1 -> both
        else -> null
    }
    Box(
        modifier
            .semantics {
                contentDescription = said
                how?.let { stateDescription = it }
            }
            .size(56.dp)
            .then(if (done) Modifier.background(ink.mark, CircleShape) else Modifier.border(2.5.dp, ink.mark, CircleShape))
            .testTag("routine-today"),
        contentAlignment = Alignment.Center,
    ) {
        when {
            done && r.kind != "avoid" -> Ico(LucidePaths.Check, ink.on, 24.dp, stroke = 3f)
            model.todayNeed > 1 -> Txt(if (fits) both else amount, RoutineType.value, c.foreground)
            else -> Unit
        }
    }
}

/** The three numbers (`HabitDetail`'s `dl`): by kind, as the web picks them. */
@Composable
private fun Stats(model: RoutineDetailsModel, c: EnsydoColors) {
    val r = model.routine
    val cells: List<Pair<String, String>> = when (r.kind) {
        "avoid" -> listOf(
            stringResource(R.string.stat_best) to num(r.best ?: 0.0),
            stringResource(R.string.stat_this_month) to amountText(model.monthSlips, r.progress?.unit ?: "times"),
            stringResource(R.string.routine_card_slips) to amountText(r.total, r.progress?.unit ?: "times"),
        )
        "chore" -> listOf(
            stringResource(R.string.routine_card_on_time) to (r.onTime?.let { num(it.first) + "/" + num(it.second) } ?: "–"),
            stringResource(R.string.stat_this_month) to model.monthDone.toString(),
            stringResource(R.string.stat_total) to num(r.onTime?.second ?: model.daysDone.toDouble()),
        )
        else -> {
            val first = r.rate?.let {
                val weeks = model.per == "week"
                stringResource(if (weeks) R.string.stat_rate_weeks else R.string.stat_rate_days) to percent(it)
            } ?: (stringResource(R.string.stat_best) to num(r.best ?: 0.0))
            val second = model.period?.let {
                val month = model.per == "month"
                stringResource(if (month) R.string.stat_this_month else R.string.stat_this_week) to num(it.done) + "/" + num(it.need)
            } ?: (stringResource(R.string.stat_this_month) to "${model.monthDone}/${model.monthDue}")
            listOf(first, second, stringResource(R.string.stat_total) to amount(r.total, r.progress?.unit))
        }
    }
    Row(Modifier.fillMaxWidth().testTag("routine-stats"), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        for ((label, value) in cells) {
            Column(
                Modifier.weight(1f).background(c.fillQuiet, RoundedCornerShape(EnsydoTokens.radius.control)).padding(8.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Txt(label, RoutineType.micro, c.mutedForeground, align = TextAlign.Center, maxLines = atLarge())
                Txt(value, RoutineType.value, c.foreground, align = TextAlign.Center, maxLines = atLarge())
            }
        }
    }
}

/** "Read" with three weeks of history ending 2026-12-16 (a Wednesday), for previews and the screenshot test. */
internal val sampleDetails: RoutineDetailsModel = run {
    val start = java.time.LocalDate.parse("2026-12-16").minusWeeks(52).with(java.time.DayOfWeek.SUNDAY).let {
        if (it.isAfter(java.time.LocalDate.parse("2026-12-16").minusWeeks(52))) it.minusWeeks(1) else it
    }
    val today = java.time.LocalDate.parse("2026-12-16")
    val year = (0 until 53 * 7).map { i ->
        val d = start.plusDays(i.toLong())
        val back = java.time.temporal.ChronoUnit.DAYS.between(d, today)
        val state = when {
            back < 0 -> "none"
            back == 0L -> "open"
            back > 20 -> "none"
            back % 4 == 0L -> "missed"
            back % 7 == 3L -> "partial"
            else -> "done"
        }
        RoutineDay(d.toString(), state, ahead = back < 0)
    }
    RoutineDetailsModel(
        routine = Routine(
            id = "r", name = "Read", icon = null, color = null, kind = "build", watching = false, done = false,
            progress = Progress(0.0, 20.0, "pages"), streak = 3.0, best = 3.0, streakUnit = "day", total = 100.0,
            onTime = null, rate = 0.25, dueIn = null, turn = null, recent = year.filter { it.date <= "2026-12-16" }.takeLast(14), often = OftenSays.Daily,
        ),
        description = "",
        descriptionMax = 500,
        archived = false,
        period = null,
        monthDone = 5,
        monthDue = 15,
        monthSlips = 0.0,
        todayAmount = 0.0,
        todayNeed = 20.0,
        skipped = false,
        canSkip = true,
        less = true,
        add = true,
        year = year,
        daysDone = 100,
        per = "day",
    )
}
