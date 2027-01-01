package com.ensydo.nativeapp.screens.routines

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.ui.semantics.Role
import com.ensydo.nativeapp.ui.ChoiceChip
import com.ensydo.nativeapp.ui.Connected
import com.ensydo.nativeapp.ui.ConnectedRow
import com.ensydo.nativeapp.ui.GrowingSheet
import com.ensydo.nativeapp.ui.HandlePulls
import com.ensydo.nativeapp.ui.LocalPageStays
import com.ensydo.nativeapp.ui.SheetPages
import com.ensydo.nativeapp.ui.Switch
import com.ensydo.nativeapp.ui.dates.rememberSheetGrow
import com.ensydo.nativeapp.ui.lucide.List
import com.ensydo.nativeapp.ui.lucide.Lock
import com.ensydo.nativeapp.ui.lucide.Merge
import com.ensydo.nativeapp.ui.lucide.Rows3
import com.ensydo.nativeapp.ui.lucide.Split
import com.ensydo.nativeapp.ui.lucide.Users
import com.ensydo.nativeapp.ui.tap
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.IconButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.key
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.ui.Choice
import com.ensydo.nativeapp.ui.lucide.Bell
import com.ensydo.nativeapp.ui.lucide.Hash
import com.ensydo.nativeapp.ui.lucide.Repeat
import com.ensydo.nativeapp.ui.lucide.BellPlus
import com.ensydo.nativeapp.ui.lucide.X
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.ui.EnsydoMenu
import com.ensydo.nativeapp.ui.EnsydoMenuItem
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.SheetField
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.ItemRow
import com.ensydo.nativeapp.ui.joinedShape
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.lucide.ChevronDown
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PICK_GAP
import com.ensydo.nativeapp.ui.PickGroup
import com.ensydo.nativeapp.ui.PickRow
import com.ensydo.nativeapp.ui.PickRowView
import com.ensydo.nativeapp.ui.rememberHeld
import com.ensydo.nativeapp.ui.rowIcon
import com.ensydo.nativeapp.ui.SheetGroup
import com.ensydo.nativeapp.ui.SheetGroups
import com.ensydo.nativeapp.ui.SheetHead
import com.ensydo.nativeapp.ui.TimePicker
import com.ensydo.nativeapp.ui.timeLabel
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import java.time.DayOfWeek
import java.time.format.TextStyle as JTextStyle

/*
 * The routine editor (`HabitEditor.svelte` on a phone): the name beside the routine's icon, the
 * description and the kind in one group, then a row each for How often, How much and Reminders that
 * opens its page, which slides in as a task's menu's do ([SheetPages]); the icon's tile opens Icon
 * and colour. Pulled up, the sheet takes all of the window's height ([GrowingSheet]). Every
 * choice is a change the core applies ([onChange]); the name and description are typed here and go
 * with each change and with Save ([onSave]).
 */

/**
 * The editor's pages: the routine, How often, How much, Icon and colour, Reminders, a new
 * reminder's time, the list a new one goes into, who does a chore, its category.
 */
enum class EditorPage { Main, Often, Amount, Icon, Reminders, Time, List, Who, Category }

// @feature:habits.create
// @feature:habits.kinds
// @feature:habits.goals
// @feature:habits.description
// @feature:habits.reminders
// @feature:habits.chores
// @feature:habits.categories
@Composable
fun RoutineEditor(
    model: RoutineEditorModel,
    onChange: (name: String, description: String, EditorChange) -> Unit,
    onSave: (name: String, description: String) -> Unit,
    start: EditorPage = EditorPage.Main,
) {
    // What's typed, from the draft the editor opened with.
    var name by rememberSaveable { mutableStateOf(model.draft.name) }
    var description by rememberSaveable { mutableStateOf(model.draft.description) }
    val change = { ch: EditorChange -> onChange(name, description, ch) }
    var stack by rememberSaveable { mutableStateOf(start.way()) }
    // One page further from [from]: only while it shows, so a second tap while the next slides in adds none.
    val open = { from: EditorPage, p: EditorPage -> if (stack.last() == from) stack = stack + p }
    // One page back from [p]: nothing more when it's on its way out already (a second tap).
    val up = { p: EditorPage -> if (stack.size > 1 && stack.last() == p) stack = stack.dropLast(1) }
    val grow = rememberSheetGrow(full = false)
    HandlePulls(grow)
    Column(Modifier.fillMaxWidth().navigationBarsPadding()) {
        // Back leaves a page of the sheet first, not the sheet.
        SheetPages(stack, onBack = { if (stack.size > 1) stack = stack.dropLast(1) }) { page ->
            val title = when (page) {
                EditorPage.Main -> if (model.creating) R.string.habit_new else R.string.habit_edit
                EditorPage.Often -> if (model.limit) R.string.routine_limit else R.string.routine_often
                EditorPage.Amount -> R.string.routine_how_much
                EditorPage.Icon -> R.string.icon_and_colour
                EditorPage.Reminders -> R.string.habit_reminders
                EditorPage.Time -> R.string.habit_add_reminder
                EditorPage.List -> R.string.habit_in_list
                EditorPage.Who -> R.string.routine_who
                EditorPage.Category -> R.string.habit_category
            }
            val main = page == EditorPage.Main
            GrowingSheet(
                grow,
                // Under what scrolls, so the keyboard never covers it.
                foot = {
                    if (main) PrimaryButton(
                        stringResource(if (model.creating) R.string.habit_create else R.string.action_save),
                        "routine-editor-save",
                        enabled = name.isNotBlank(),
                    ) { onSave(name, description) }
                },
            ) {
                SheetHead(stringResource(title), onBack = { up(page) }.takeIf { !main })
                SheetGroups(Modifier.testTag(if (main) "routine-editor" else "routine-editor-page"), bottom = if (main) 4.dp else 16.dp) {
                    // A pick goes back to the page before; one on its way out already takes no other.
                    val pick = { ch: EditorChange ->
                        if (stack.last() == page) {
                            change(ch)
                            up(page)
                        }
                    }
                    when (page) {
                        EditorPage.Main -> Main(model, name, { name = it }, description, { description = it }, change) { open(page, it) }
                        EditorPage.Often -> Often(model, change)
                        EditorPage.Amount -> SheetGroup { Amount(model, change) }
                        EditorPage.Icon -> IconAndColor(model, change)
                        EditorPage.Reminders -> Reminders(model, change) { open(page, EditorPage.Time) }
                        EditorPage.Time -> SheetGroup { TimePicker(kind = "reminder", onPick = { pick(EditorChanges.addReminder(it)) }) }
                        EditorPage.List -> Lists(model, pick)
                        EditorPage.Who -> Who(model.who, change)
                        EditorPage.Category -> Categories(model, pick)
                    }
                }
            }
        }
    }
}

/** The pages from the editor's first one to this one. */
private fun EditorPage.way(): List<EditorPage> = when (this) {
    EditorPage.Main -> listOf(this)
    EditorPage.Time -> listOf(EditorPage.Main, EditorPage.Reminders, this)
    else -> listOf(EditorPage.Main, this)
}

@Composable
private fun Main(
    model: RoutineEditorModel,
    name: String,
    onName: (String) -> Unit,
    description: String,
    onDescription: (String) -> Unit,
    change: (EditorChange) -> Unit,
    open: (EditorPage) -> Unit,
) {
    val c = LocalColors.current
    val d = model.draft
    val ink = c.routineInk(d.color)
    // The icon's tile beside the name, the name as a title with no label over it (the web's
    // `IconNameField`): TalkBack still calls it Name.
    SheetGroup {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            // The icon's tile: opens Icon and colour.
            val iconLabel = stringResource(R.string.icon_and_colour)
            val tile = RoundedCornerShape(EnsydoTokens.radius.tile)
            Box(
                Modifier
                    .size(48.dp)
                    .clip(tile)
                    .background(ink.ink.copy(alpha = if (c.dark) 0.12f else 0.08f), tile)
                    .clickable { open(EditorPage.Icon) }
                    .testTag("routine-editor-icon")
                    .semantics { contentDescription = iconLabel },
                contentAlignment = Alignment.Center,
            ) { RoutineIcon(d.icon, ink.icon, 22.dp) }
            SheetField(
                null,
                name,
                onName,
                tag = "routine-editor-name",
                capitals = KeyboardCapitalization.Sentences,
                modifier = Modifier.weight(1f),
                inset = 0.dp,
                placeholder = stringResource(R.string.habit_name_placeholder),
                style = Type.titleInput,
                description = stringResource(R.string.name),
            )
        }
        // Its description: what it's for inside the field, as the web's (TalkBack: Description).
        SheetField(
            null,
            description,
            // One line, as the core saves it; typing stops at the limit, a longer one isn't cut.
            { onDescription(typedUpTo(description, it.replace('\n', ' '), model.descriptionMax)) },
            tag = "routine-editor-description",
            ime = ImeAction.Done,
            inset = 0.dp,
            capitals = KeyboardCapitalization.Sentences,
            placeholder = stringResource(R.string.habit_description_field),
            description = stringResource(R.string.view_description),
        )
        Choice(
            listOf("build", "avoid", "chore"),
            d.kind,
            "routine-editor-kind",
            label = { kindLabel(it) },
            icon = { kindIcon(it) to c.kindColor(it) },
        ) { change(EditorChanges.kind(it)) }
    }
    Rest(model, change, open)
}

@Composable
private fun Rest(model: RoutineEditorModel, change: (EditorChange) -> Unit, open: (EditorPage) -> Unit) {
    val c = LocalColors.current
    val d = model.draft
    val untitled = stringResource(R.string.untitled)
    PickGroup(
        listOfNotNull(
            page(
                LucidePaths.Repeat,
                stringResource(if (model.limit) R.string.routine_limit else R.string.routine_often),
                oftenLabel(model.often),
                "routine-editor-often",
            ) { open(EditorPage.Often) },
            if (model.showAmount) page(
                LucidePaths.Hash,
                stringResource(R.string.routine_how_much),
                if (model.once) stringResource(R.string.amount_once) else amountText(d.target.toDouble(), d.amountUnit),
                "routine-editor-amount",
            ) { open(EditorPage.Amount) } else null,
            page(
                LucidePaths.Bell,
                stringResource(R.string.habit_reminders),
                if (d.reminders.isEmpty()) stringResource(R.string.value_none) else d.reminders.map { timeLabel(it) }.joinToString(", "),
                "routine-editor-reminders",
            ) { open(EditorPage.Reminders) },
            if (model.showList) {
                val picked = model.lists.firstOrNull { it.on }
                page(
                    // Only me: a lock; a list: its mark.
                    if (picked != null) LucidePaths.List else LucidePaths.Lock,
                    // "Shared with" says who sees it: only me, or a list's people; a list nobody else is in is just its list.
                    stringResource(if (model.inList && !model.shared) R.string.habit_list else R.string.habit_in_list),
                    picked?.let { it.name.ifEmpty { untitled } } ?: stringResource(R.string.habit_only_me),
                    "routine-editor-list",
                ) { open(EditorPage.List) }
            } else null,
            if (model.showWho) page(LucidePaths.Users, stringResource(R.string.routine_who), whoLabel(model.who), "routine-editor-who") { open(EditorPage.Who) } else null,
            if (model.showCategory) page(
                LucidePaths.Rows3,
                stringResource(R.string.habit_category),
                model.categories.firstOrNull { it.on }?.let { it.name.ifEmpty { untitled } } ?: stringResource(R.string.habit_category_none),
                "routine-editor-category",
            ) { open(EditorPage.Category) } else null,
        ),
    )
    // Whose check-ins count: only a question for Do in a list shared with someone.
    if (model.showMode) SheetGroup {
        ModeChoice(d.mode) { change(EditorChanges.mode(it)) }
        Txt(stringResource(R.string.habit_in_list_sees), Type.xs, c.mutedForeground, maxLines = 2)
    }
}

/** A row that opens a page: its [icon] (`HabitEditor.svelte`'s), its label and what's picked. */
private fun page(icon: List<String>, label: String, value: String, tag: String, onClick: () -> Unit) =
    PickRow(tag, label, value = value, opens = true, icon = rowIcon(icon), onClick = onClick)

/** What Who's row says: Anyone, Taking turns, or the one person's name. */
@Composable
private fun whoLabel(who: WhoPanel): String = when (who.mode) {
    "turns" -> stringResource(R.string.who_turns)
    "one" -> who.people.firstOrNull { it.one }?.let { personName(it.person) } ?: stringResource(R.string.who_one)
    else -> stringResource(R.string.who_anyone)
}

@Composable
private fun personName(p: DayPerson): String = if (p.you) stringResource(R.string.habit_you) else p.name.ifEmpty { stringResource(R.string.untitled) }

/** Where a new routine goes: Only me, then the lists in the core's order (a list with others has their mark). */
// @feature:habits.create
@Composable
private fun Lists(model: RoutineEditorModel, pick: (EditorChange) -> Unit) {
    val untitled = stringResource(R.string.untitled)
    val me = PickRow("routine-editor-list-me", stringResource(R.string.habit_only_me), checked = model.lists.none { it.on }, icon = rowIcon(LucidePaths.Lock)) {
        pick(EditorChanges.list(null))
    }
    PickGroup(
        listOf(me) + model.lists.map { l ->
            PickRow(
                "routine-editor-list-${l.id}",
                l.name.ifEmpty { untitled },
                checked = l.on,
                icon = rowIcon(LucidePaths.List),
                end = if (l.others > 0) rowIcon(LucidePaths.Users, 18.dp) else null,
            ) { pick(EditorChanges.list(l.id)) }
        },
        Modifier.testTag("routine-editor-lists"),
    )
}

/** The category: None, then the user's categories. */
// @feature:habits.categories
@Composable
private fun Categories(model: RoutineEditorModel, pick: (EditorChange) -> Unit) {
    val untitled = stringResource(R.string.untitled)
    PickGroup(
        listOf(PickRow("routine-editor-category-none", stringResource(R.string.habit_category_none), checked = model.categories.none { it.on }) { pick(EditorChanges.category(null)) }),
    )
    PickGroup(
        model.categories.map { k ->
            PickRow("routine-editor-category-${k.id}", k.name.ifEmpty { untitled }, checked = k.on, icon = rowIcon(LucidePaths.Rows3)) { pick(EditorChanges.category(k.id)) }
        },
        Modifier.testTag("routine-editor-categories"),
    )
}

/**
 * Who does a chore (`RoutineWhoPanel`): Anyone, Taking turns, Always one person; then, taking
 * turns, a switch each (the last one in them stays on), or, for one person, the list's people.
 */
// @feature:habits.chores
@Composable
private fun Who(who: WhoPanel, change: (EditorChange) -> Unit) {
    val c = LocalColors.current
    PickGroup(
        listOf("anyone" to R.string.who_anyone, "turns" to R.string.who_turns, "one" to R.string.who_one).map { (mode, label) ->
            PickRow("routine-editor-who-$mode", stringResource(label), checked = who.mode == mode) { if (who.mode != mode) change(EditorChanges.who(mode)) }
        },
        Modifier.testTag("routine-editor-who-modes"),
    )
    if (who.mode == "anyone") return
    if (who.mode != "turns") {
        PickGroup(
            who.people.map { w ->
                PickRow("routine-editor-one-${w.person.id}", personName(w.person), checked = w.one, icon = { Face(w.person.avatar, c, 24.dp) }) {
                    if (!w.one) change(EditorChanges.one(w.person.id))
                }
            },
            Modifier.testTag("routine-editor-who-people"),
        )
        return
    }
    Column(Modifier.testTag("routine-editor-who-people"), verticalArrangement = Arrangement.spacedBy(PICK_GAP)) {
        who.people.forEachIndexed { i, w ->
            val name = personName(w.person)
            val label = stringResource(R.string.who_in_turns, name)
            ItemRow(joinedShape(i, who.people.size), onClick = null) {
                Face(w.person.avatar, c, 24.dp)
                Txt(name, Type.rowTitle, c.foreground, Modifier.weight(1f))
                Switch(
                    checked = w.inTurns,
                    onCheckedChange = { change(EditorChanges.turn(w.person.id, it)) },
                    enabled = !w.fixed,
                    modifier = Modifier.testTag("routine-editor-turn-${w.person.id}").semantics { contentDescription = label },
                )
            }
        }
    }
    Txt(stringResource(R.string.who_turns_hint), Type.xs, c.mutedForeground, HINT, maxLines = 3)
}

/**
 * Whose check-ins count (`HabitModeChoice`): Together or Each of us, side by side, each with its
 * icon (ways coming together, or parting) and what it means; the one picked outlined in the state ink.
 */
// @feature:habits.create
@Composable
internal fun ModeChoice(mode: String, tag: String = "routine-editor-mode", onPick: (String) -> Unit) {
    val c = LocalColors.current
    val shape = RoundedCornerShape(EnsydoTokens.radius.surface)
    val counts = stringResource(R.string.habit_who_counts)
    Row(
        Modifier.fillMaxWidth().height(IntrinsicSize.Min).selectableGroup().semantics { contentDescription = counts },
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        listOf(
            Triple("together", R.string.habit_mode_together to R.string.habit_mode_together_desc, LucidePaths.Merge),
            Triple("each", R.string.habit_mode_each to R.string.habit_mode_each_desc, LucidePaths.Split),
        ).forEach { (id, words, icon) ->
            val on = mode == id
            Column(
                Modifier
                    .weight(1f)
                    .fillMaxHeight()
                    .clip(shape)
                    .background(if (on) c.selection else c.fillQuiet, shape)
                    .then(if (on) Modifier.border(1.5.dp, c.state, shape) else Modifier)
                    .tap(role = Role.RadioButton) { if (!on) onPick(id) }
                    .semantics { selected = on }
                    .padding(10.dp)
                    .testTag("$tag-$id"),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Ico(icon, c.foreground, 16.dp)
                    Txt(stringResource(words.first), Type.rowMedium, c.foreground)
                }
                Txt(stringResource(words.second), Type.xs, c.mutedForeground, maxLines = 4)
            }
        }
    }
}

/** The reminders: each time (× takes it away), then Add a reminder, and what they do. */
// @feature:habits.reminders
@Composable
private fun Reminders(model: RoutineEditorModel, change: (EditorChange) -> Unit, add: () -> Unit) {
    val c = LocalColors.current
    val times = model.draft.reminders
    Column(Modifier.testTag("routine-editor-reminder-list"), verticalArrangement = Arrangement.spacedBy(PICK_GAP)) {
        times.forEachIndexed { i, time ->
            val label = timeLabel(time)
            val remove = stringResource(R.string.habit_remove_reminder, label)
            ItemRow(joinedShape(i, times.size + 1), onClick = null) {
                Ico(LucidePaths.Bell, c.mutedForeground, 22.dp)
                Txt(label, Type.rowTitle, c.foreground, Modifier.weight(1f))
                IconButton(
                    onClick = { change(EditorChanges.removeReminder(time)) },
                    modifier = Modifier.testTag("routine-editor-remove-$time").semantics { contentDescription = remove },
                ) { Ico(LucidePaths.X, c.mutedForeground, 18.dp) }
            }
        }
        val add = PickRow("routine-editor-add-reminder", stringResource(R.string.habit_add_reminder), enabled = model.canAddReminder, icon = rowIcon(LucidePaths.BellPlus), onClick = add)
        PickRowView(add, joinedShape(times.size, times.size + 1))
    }
    Txt(stringResource(R.string.habit_reminders_hint), Type.xs, c.mutedForeground, HINT, maxLines = 3)
}

/** A line under a group, its words over the rows'. */
private val HINT = Modifier.padding(horizontal = 16.dp)

/** How often: the presets (a check on the picked one), Custom, and Custom's panel. */
@Composable
private fun Often(model: RoutineEditorModel, change: (EditorChange) -> Unit) {
    PickGroup(
        model.presets.map { p ->
            PickRow("routine-editor-preset-${p.id}", p.says?.let { oftenLabel(it) } ?: stringResource(R.string.repeat_custom), checked = p.on) { change(EditorChanges.preset(p.id)) }
        },
    )
    if (model.custom) SheetGroup { Custom(model, change) }
}

/** Custom's panel: every so often, so many times, or on days. */
@Composable
private fun Custom(model: RoutineEditorModel, change: (EditorChange) -> Unit) {
    val c = LocalColors.current
    val d = model.draft
    if (model.shapes.size > 1) {
        Choice(model.shapes, model.shape, "routine-editor-shape", label = { shapeLabel(it) }) { change(EditorChanges.shape(it)) }
    }
    when (model.shape) {
        "every" -> {
            Field(stringResource(R.string.repeat_every), d.n, model.minEvery, model.maxEvery, "routine-editor-every") { change(EditorChanges.every(it)) }
            Select(stringResource(R.string.unit), listOf("day", "week", "month"), d.unit, "routine-editor-unit", { unitLabel(it, d.n) }) {
                change(EditorChanges.unit(it))
            }
            if (model.fromChoice) {
                Txt(stringResource(R.string.repeat_mode), Type.meta, c.mutedForeground)
                Choice(listOf("schedule", "done"), d.from, "routine-editor-from", label = {
                    stringResource(if (it == "done") R.string.often_after_done else R.string.repeat_on_schedule)
                }) { change(EditorChanges.from(it)) }
            }
        }
        else -> {
            Field(
                stringResource(if (model.atMost) R.string.often_at_most else R.string.often_count),
                d.count,
                model.minCount,
                model.maxCount,
                "routine-editor-count",
            ) { change(EditorChanges.count(it)) }
            if (model.shape == "days") {
                Txt(stringResource(R.string.repeat_on_these_days), Type.meta, c.mutedForeground)
                Days(model.days) { change(EditorChanges.day(it)) }
            } else {
                Select(stringResource(R.string.often_per), listOf("day", "week", "month"), d.per, "routine-editor-per", { perLabel(it) }) {
                    change(EditorChanges.per(it))
                }
            }
        }
    }
}

/** How much: the target, the unit (or an own word) and what a tap adds. */
@Composable
private fun Amount(model: RoutineEditorModel, change: (EditorChange) -> Unit) {
    val c = LocalColors.current
    val d = model.draft
    Field(stringResource(R.string.amount_target), d.target, 1, model.maxTarget, "routine-editor-target") { change(EditorChanges.target(it)) }
    Txt(stringResource(R.string.amount_unit), Type.meta, c.mutedForeground)
    // (No gap between the rows: a chip's touch target already leaves 12 dp.)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        model.units.forEach { u ->
            ChoiceChip(unitWord(u, d.target.toDouble()), u == d.amountUnit, "routine-editor-unit-$u") { change(EditorChanges.amountUnit(u)) }
        }
    }
    // An own word (empty while a unit above is picked): what's typed goes to the core when it's done or left.
    var typed by remember(d.amountUnit) { mutableStateOf(if (model.ownUnit) d.amountUnit else "") }
    var sent by remember(d.amountUnit) { mutableStateOf(d.amountUnit) }
    TextField(stringResource(R.string.amount_own_unit), typed, { typed = it.take(model.ownUnitMax) }, "routine-editor-own-unit", KeyboardType.Text) {
        val word = typed.trim()
        // (Once: Done, then the focus leaving, apply the same word.)
        if (word.isNotEmpty() && word != sent) change(EditorChanges.amountUnit(word))
        sent = word
    }
    Field(stringResource(R.string.amount_step), d.step, 1, model.maxStep, "routine-editor-step") { change(EditorChanges.step(it)) }
}

/** On days: a button a weekday, in the order the core gave. */
@Composable
private fun Days(days: List<DayPick>, onDay: (Int) -> Unit) {
    val locale = LocalConfiguration.current.locales[0]
    val label = stringResource(R.string.repeat_on_these_days)
    val parts = days.map { p ->
        // (0 = Sunday; java.time counts Monday 1 … Sunday 7.)
        val day = DayOfWeek.of(if (p.day == 0) 7 else p.day)
        Connected(day.getDisplayName(JTextStyle.NARROW_STANDALONE, locale), p.on, "routine-editor-day-${p.day}", day.getDisplayName(JTextStyle.FULL_STANDALONE, locale))
    }
    ConnectedRow(parts, "routine-editor-days", Modifier.semantics { contentDescription = label }, many = true) { onDay(days[it].day) }
}

/**
 * A whole number in the core's [min]…[max]: one in range applies as it's typed (the web's
 * `oninput`); when it's done or left, what's typed is brought into range, and the field shows the
 * draft's number again.
 */
@Composable
private fun Field(label: String, value: Int, min: Int, max: Int, tag: String, onSet: (Int) -> Unit) {
    val hi = maxOf(min, max)
    var typed by remember { mutableStateOf(value.toString()) }
    var focused by remember { mutableStateOf(false) }
    // What was last sent, so Done after a keystroke doesn't send it again.
    var sent by remember { mutableStateOf(value) }
    val set = { n: Int ->
        if (n != value && n != sent) onSet(n)
        sent = n
    }
    // The draft's number, unless it's being typed (an answer to a keystroke would undo the next one).
    LaunchedEffect(value) { if (!focused) typed = value.toString() }
    TextField(
        label,
        typed,
        { t ->
            typed = t.filter(Char::isDigit).take(hi.toString().length)
            typed.toIntOrNull()?.takeIf { it in min..hi }?.let(set)
        },
        tag,
        KeyboardType.Number,
        onFocus = { focused = it },
    ) {
        val n = typed.toIntOrNull()?.coerceIn(min, hi) ?: value
        set(n)
        typed = n.toString()
    }
}

/** A one-line field that [apply]s what's typed on Done, when it loses focus and when its page goes. */
@Composable
private fun TextField(
    label: String,
    value: String,
    onValue: (String) -> Unit,
    tag: String,
    keyboard: KeyboardType,
    onFocus: (Boolean) -> Unit = {},
    apply: () -> Unit,
) {
    var focused by remember { mutableStateOf(false) }
    val applyNow by rememberUpdatedState(apply)
    val wasFocused by rememberUpdatedState(focused)
    // Back to the editor's page while typing: no focus change comes before that has slid off, so it applies here.
    val stays = LocalPageStays.current()
    LaunchedEffect(stays) { if (!stays && wasFocused) applyNow() }
    // (At once without animations, or with the whole sheet.)
    DisposableEffect(Unit) { onDispose { if (wasFocused) applyNow() } }
    // The app's field (its label above, the quiet fill), the page's margin already around it.
    SheetField(
        label,
        value,
        onValue,
        tag = tag,
        keyboard = keyboard,
        ime = ImeAction.Done,
        inset = 0.dp,
        modifier = Modifier.onFocusChanged {
            if (focused && !it.hasFocus) apply()
            focused = it.hasFocus
            onFocus(it.hasFocus)
        },
        onDone = { apply() },
    )
}

/** A pick of a few in a stock menu: its label, then what's picked. */
@Composable
private fun Select(label: String, options: List<String>, on: String, tag: String, says: @Composable (String) -> String, onPick: (String) -> Unit) {
    val c = LocalColors.current
    var open by remember { mutableStateOf(false) }
    Box {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(RoundedCornerShape(EnsydoTokens.radius.control)).tap(role = Role.Button) { open = true }.testTag(tag).padding(horizontal = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Txt(label, Type.row, c.foreground)
            Txt(says(on), Type.row, c.mutedForeground, Modifier.weight(1f).padding(start = 8.dp), align = TextAlign.End)
            Ico(LucidePaths.ChevronDown, c.mutedForeground, 16.dp)
        }
        EnsydoMenu(open, { open = false }) {
            options.forEach { o -> EnsydoMenuItem(says(o), "$tag-$o", picked = o == on) { if (o != on) onPick(o) } }
        }
    }
}

@Composable
private fun shapeLabel(shape: String) = stringResource(
    when (shape) {
        "every" -> R.string.often_shape_every
        "days" -> R.string.often_shape_days
        else -> R.string.often_shape_times
    },
)

@Composable
private fun perLabel(per: String) = stringResource(
    when (per) {
        "week" -> R.string.often_per_week
        "month" -> R.string.often_per_month
        else -> R.string.often_per_day
    },
)

/** The unit as the number before it has it: 1 day, 2 days. */
@Composable
private fun unitLabel(unit: String, n: Int) = pluralStringResource(
    when (unit) {
        "week" -> R.plurals.repeat_step_weeks
        "month" -> R.plurals.repeat_step_months
        else -> R.plurals.repeat_step_days
    },
    n,
)

/**
 * The editor's sheet while [host] has one open: its view model lives in the host (the app's view
 * model's), so a rotation keeps the draft; closing the sheet drops it. Save sends the draft once
 * the changes before it are in, then closes.
 */
@Composable
fun RoutineEditorSheet(host: RoutineEditorHost) {
    val open by host.open.collectAsState()
    EnsydoSheet(visible = open != null, onDismiss = host::close) {
        val o = open
        val vm = o?.let { viewModel(it.owner) { RoutineEditorViewModel(host.screens, it.editing) } }
        val model = vm?.run { state.collectAsState().value }
        // A routine that's gone (deleted elsewhere) has no editor.
        val gone = vm?.run { gone.collectAsState().value } == true
        LaunchedEffect(gone) { if (gone) host.close() }
        // (Until the core answers, a frame: nothing. On its way down, what it showed.)
        val (at, does, m) = rememberHeld(model != null, if (o != null && model != null) Triple(o, vm, model) else null) ?: return@EnsydoSheet
        key(at) { RoutineEditor(m, onChange = does::change, onSave = { name, description -> does.save(name, description, then = { host.closed(at) }) }) }
    }
}

/**
 * Which routine the editor is open on, with the store its view model lives in: kept by the app's
 * view model ([com.ensydo.nativeapp.AppViewModel]), so it outlives a rotation; [close] clears it.
 * On the main thread.
 */
class RoutineEditorHost(val screens: ScreenSource) {
    /** An open editor: what it edits, and its view model's owner. */
    class Open(val editing: RoutineEditing, val owner: ViewModelStoreOwner)

    private val _open = MutableStateFlow<Open?>(null)
    val open: StateFlow<Open?> = _open.asStateFlow()

    /** The editor opened, wherever from. */
    var opened: (RoutineEditing) -> Unit = {}

    /** The editor closed, its routine saved or not. */
    var ended: (saved: Boolean) -> Unit = {}

    fun open(editing: RoutineEditing) {
        close()
        val store = ViewModelStore()
        _open.value = Open(editing, object : ViewModelStoreOwner { override val viewModelStore = store })
        opened(editing)
    }

    /** [saved]'s save went through: its sheet closes, not one opened since. */
    fun closed(saved: Open) {
        if (_open.value === saved) end(saved = true)
    }

    fun close() = end(saved = false)

    private fun end(saved: Boolean) {
        val was = _open.value ?: return
        was.owner.viewModelStore.clear()
        _open.value = null
        ended(saved)
    }
}
