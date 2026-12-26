package com.ensydo.nativeapp.screens.routines

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import com.ensydo.nativeapp.ui.ChoiceChip
import com.ensydo.nativeapp.ui.Connected
import com.ensydo.nativeapp.ui.ConnectedRow
import com.ensydo.nativeapp.ui.PickedCheck
import com.ensydo.nativeapp.ui.Switch
import com.ensydo.nativeapp.ui.atLarge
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
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.foundation.layout.PaddingValues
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
import com.ensydo.nativeapp.ui.lucide.ChevronLeft
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.lucide.X
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.SheetField
import com.ensydo.nativeapp.ui.SheetTitle
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.TimePicker
import com.ensydo.nativeapp.ui.timeLabel
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import java.time.DayOfWeek
import java.time.format.TextStyle as JTextStyle

/*
 * The routine editor (`HabitEditor.svelte` on a phone): the name beside the routine's icon, the
 * description, the kind, then a row each for How often, How much and Reminders that opens its page;
 * the icon's tile opens Icon and colour. Every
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
    var page by rememberSaveable { mutableStateOf(start) }
    val change = { ch: EditorChange -> onChange(name, description, ch) }
    // Back leaves a page of the sheet first, not the sheet.
    BackHandler(enabled = page != EditorPage.Main) { page = if (page == EditorPage.Time) EditorPage.Reminders else EditorPage.Main }
    Column(Modifier.fillMaxWidth().navigationBarsPadding()) {
        Column(
            Modifier
                .fillMaxWidth()
                .weight(1f, fill = false)
                .verticalScroll(rememberScrollState())
                // The main page's fields and button keep their own margins, as in the app's other sheets.
                .padding(horizontal = if (page == EditorPage.Main) 0.dp else 16.dp)
                .padding(bottom = if (page == EditorPage.Main) 12.dp else 16.dp)
                .testTag("routine-editor"),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            when (page) {
                EditorPage.Main -> {
                    SheetTitle(stringResource(if (model.creating) R.string.habit_new else R.string.habit_edit))
                    Main(model, name, { name = it }, description, { description = it }, change) { page = it }
                }
                EditorPage.Often -> {
                    Back(stringResource(if (model.limit) R.string.routine_limit else R.string.routine_often)) { page = EditorPage.Main }
                    Often(model, change)
                }
                EditorPage.Amount -> {
                    Back(stringResource(R.string.routine_how_much)) { page = EditorPage.Main }
                    Amount(model, change)
                }
                EditorPage.Icon -> {
                    Back(stringResource(R.string.icon_and_colour)) { page = EditorPage.Main }
                    IconAndColor(model, change)
                }
                EditorPage.Reminders -> {
                    Back(stringResource(R.string.habit_reminders)) { page = EditorPage.Main }
                    Reminders(model, change) { page = EditorPage.Time }
                }
                EditorPage.Time -> {
                    Back(stringResource(R.string.habit_add_reminder)) { page = EditorPage.Reminders }
                    TimePicker(kind = "reminder", onPick = {
                        change(EditorChanges.addReminder(it))
                        page = EditorPage.Reminders
                    })
                }
                EditorPage.List -> {
                    Back(stringResource(R.string.habit_in_list)) { page = EditorPage.Main }
                    Lists(model) {
                        change(it)
                        page = EditorPage.Main
                    }
                }
                EditorPage.Who -> {
                    Back(stringResource(R.string.routine_who)) { page = EditorPage.Main }
                    Who(model.who, change)
                }
                EditorPage.Category -> {
                    Back(stringResource(R.string.habit_category)) { page = EditorPage.Main }
                    Categories(model) {
                        change(it)
                        page = EditorPage.Main
                    }
                }
            }
        }
        // Under what scrolls, so the keyboard never covers it.
        if (page == EditorPage.Main) {
            Box(Modifier.padding(bottom = 16.dp)) {
                PrimaryButton(
                    stringResource(if (model.creating) R.string.habit_create else R.string.action_save),
                    "routine-editor-save",
                    enabled = name.isNotBlank(),
                ) { onSave(name, description) }
            }
        }
    }
}

@Composable
private fun ColumnScope.Main(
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
    Row(Modifier.padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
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
        capitals = KeyboardCapitalization.Sentences,
        placeholder = stringResource(R.string.habit_description_field),
        description = stringResource(R.string.view_description),
    )
    // The rest keeps the page's margin (the fields have their own).
    Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) { Rest(model, change, open) }
}

@Composable
private fun Rest(model: RoutineEditorModel, change: (EditorChange) -> Unit, open: (EditorPage) -> Unit) {
    val c = LocalColors.current
    val d = model.draft
    Choice(
        listOf("build", "avoid", "chore"),
        d.kind,
        "routine-editor-kind",
        label = { kindLabel(it) },
        icon = { kindIcon(it) to c.kindColor(it) },
    ) { change(EditorChanges.kind(it)) }
    Column {
        PageRow(
            LucidePaths.Repeat,
            stringResource(if (model.limit) R.string.routine_limit else R.string.routine_often),
            oftenLabel(model.often),
            "routine-editor-often",
        ) { open(EditorPage.Often) }
        if (model.showAmount) {
            PageRow(
                LucidePaths.Hash,
                stringResource(R.string.routine_how_much),
                if (model.once) stringResource(R.string.amount_once) else amountText(d.target.toDouble(), d.amountUnit),
                "routine-editor-amount",
            ) { open(EditorPage.Amount) }
        }
        PageRow(
            LucidePaths.Bell,
            stringResource(R.string.habit_reminders),
            if (d.reminders.isEmpty()) stringResource(R.string.value_none) else d.reminders.map { timeLabel(it) }.joinToString(", "),
            "routine-editor-reminders",
        ) { open(EditorPage.Reminders) }
        if (model.showList) {
            val picked = model.lists.firstOrNull { it.on }
            PageRow(
                // Only me: a lock; a list: its mark.
                if (picked != null) LucidePaths.List else LucidePaths.Lock,
                // "Shared with" says who sees it: only me, or a list's people; a list nobody else is in is just its list.
                stringResource(if (model.inList && !model.shared) R.string.habit_list else R.string.habit_in_list),
                picked?.let { it.name.ifEmpty { stringResource(R.string.untitled) } } ?: stringResource(R.string.habit_only_me),
                "routine-editor-list",
            ) { open(EditorPage.List) }
        }
        if (model.showWho) {
            PageRow(LucidePaths.Users, stringResource(R.string.routine_who), whoLabel(model.who), "routine-editor-who") { open(EditorPage.Who) }
        }
        if (model.showCategory) {
            val picked = model.categories.firstOrNull { it.on }
            PageRow(
                LucidePaths.Rows3,
                stringResource(R.string.habit_category),
                picked?.let { it.name.ifEmpty { stringResource(R.string.untitled) } } ?: stringResource(R.string.habit_category_none),
                "routine-editor-category",
            ) { open(EditorPage.Category) }
        }
    }
    if (model.showMode) {
        // Whose check-ins count: only a question for Do in a list shared with someone.
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            ModeChoice(d.mode) { change(EditorChanges.mode(it)) }
            Txt(stringResource(R.string.habit_in_list_sees), Type.xs, c.mutedForeground, maxLines = 2)
        }
    }
}

/** What Who's row says: Anyone, Taking turns, or the one person's name. */
@Composable
private fun whoLabel(who: WhoPanel): String = when (who.mode) {
    "turns" -> stringResource(R.string.who_turns)
    "one" -> who.people.firstOrNull { it.one }?.let { personName(it.person) } ?: stringResource(R.string.who_one)
    else -> stringResource(R.string.who_anyone)
}

@Composable
private fun personName(p: DayPerson): String = if (p.you) stringResource(R.string.habit_you) else p.name.ifEmpty { stringResource(R.string.untitled) }

/** A choice on a page: a leading mark (null: none, the label starts at the edge), its label, what's beside it, a check when it's the one picked (stock M3 menu row). */
@Composable
private fun PickRow(label: String, on: Boolean, tag: String, leading: (@Composable () -> Unit)? = null, beside: @Composable () -> Unit = {}, onClick: () -> Unit) {
    val c = LocalColors.current
    DropdownMenuItem(
        text = { Txt(label, Type.row, c.foreground) },
        onClick = onClick,
        modifier = Modifier.fillMaxWidth().testTag(tag).semantics { selected = on },
        leadingIcon = leading,
        trailingIcon = {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                beside()
                if (on) PickedCheck()
            }
        },
        contentPadding = ROW_INSET,
    )
}

/** Where a new routine goes: Only me, then the lists in the core's order (a list with others has their mark). */
// @feature:habits.create
@Composable
private fun Lists(model: RoutineEditorModel, pick: (EditorChange) -> Unit) {
    val c = LocalColors.current
    Column(Modifier.testTag("routine-editor-lists")) {
        PickRow(
            stringResource(R.string.habit_only_me),
            model.lists.none { it.on },
            "routine-editor-list-me",
            leading = { Ico(LucidePaths.Lock, c.mutedForeground, 18.dp) },
        ) { pick(EditorChanges.list(null)) }
        model.lists.forEach { l ->
            PickRow(
                l.name.ifEmpty { stringResource(R.string.untitled) },
                l.on,
                "routine-editor-list-${l.id}",
                leading = { Ico(LucidePaths.List, c.mutedForeground, 18.dp) },
                beside = { if (l.others > 0) Ico(LucidePaths.Users, c.mutedForeground, 16.dp) },
            ) { pick(EditorChanges.list(l.id)) }
        }
    }
}

/** The category: None, then the user's categories. */
// @feature:habits.categories
@Composable
private fun Categories(model: RoutineEditorModel, pick: (EditorChange) -> Unit) {
    val c = LocalColors.current
    Column(Modifier.testTag("routine-editor-categories")) {
        PickRow(stringResource(R.string.habit_category_none), model.categories.none { it.on }, "routine-editor-category-none") {
            pick(EditorChanges.category(null))
        }
        model.categories.forEach { k ->
            PickRow(
                k.name.ifEmpty { stringResource(R.string.untitled) },
                k.on,
                "routine-editor-category-${k.id}",
                leading = { Ico(LucidePaths.Rows3, c.mutedForeground, 18.dp) },
            ) { pick(EditorChanges.category(k.id)) }
        }
    }
}

/**
 * Who does a chore (`RoutineWhoPanel`): Anyone, Taking turns, Always one person; then, taking
 * turns, a switch each (the last one in them stays on), or, for one person, the list's people.
 */
// @feature:habits.chores
@Composable
private fun Who(who: WhoPanel, change: (EditorChange) -> Unit) {
    val c = LocalColors.current
    Column(Modifier.testTag("routine-editor-who-modes")) {
        listOf("anyone" to R.string.who_anyone, "turns" to R.string.who_turns, "one" to R.string.who_one).forEach { (mode, label) ->
            PickRow(stringResource(label), who.mode == mode, "routine-editor-who-$mode") {
                if (who.mode != mode) change(EditorChanges.who(mode))
            }
        }
    }
    if (who.mode == "anyone") return
    HorizontalDivider(color = c.border)
    Column(Modifier.testTag("routine-editor-who-people")) {
        who.people.forEach { w ->
            val name = personName(w.person)
            if (who.mode == "turns") {
                val label = stringResource(R.string.who_in_turns, name)
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(ROW_INSET),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Face(w.person.avatar, c, 24.dp)
                    Txt(name, Type.row, c.foreground, Modifier.weight(1f))
                    Switch(
                        checked = w.inTurns,
                        onCheckedChange = { change(EditorChanges.turn(w.person.id, it)) },
                        enabled = !w.fixed,
                        modifier = Modifier.testTag("routine-editor-turn-${w.person.id}").semantics { contentDescription = label },
                    )
                }
            } else {
                PickRow(name, w.one, "routine-editor-one-${w.person.id}", leading = { Face(w.person.avatar, c, 24.dp) }) {
                    if (!w.one) change(EditorChanges.one(w.person.id))
                }
            }
        }
    }
    if (who.mode == "turns") {
        Txt(stringResource(R.string.who_turns_hint), Type.xs, c.mutedForeground, Modifier.padding(ROW_INSET), maxLines = 3)
    }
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
    Column(Modifier.testTag("routine-editor-reminder-list")) {
        model.draft.reminders.forEach { time ->
            val label = timeLabel(time)
            val remove = stringResource(R.string.habit_remove_reminder, label)
            Row(Modifier.fillMaxWidth().padding(start = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                // (24 dp, the menu row's slot: the bell and the time over Add a reminder's.)
                Box(Modifier.width(24.dp)) { Ico(LucidePaths.Bell, c.mutedForeground, 18.dp) }
                Txt(label, Type.row, c.foreground, Modifier.weight(1f))
                IconButton(
                    onClick = { change(EditorChanges.removeReminder(time)) },
                    modifier = Modifier.testTag("routine-editor-remove-$time").semantics { contentDescription = remove },
                ) { Ico(LucidePaths.X, c.mutedForeground, 18.dp) }
            }
        }
        DropdownMenuItem(
            text = { Txt(stringResource(R.string.habit_add_reminder), Type.row, if (model.canAddReminder) c.primaryText else c.mutedForeground) },
            onClick = add,
            enabled = model.canAddReminder,
            modifier = Modifier.fillMaxWidth().testTag("routine-editor-add-reminder"),
            leadingIcon = { Ico(LucidePaths.BellPlus, if (model.canAddReminder) c.primaryText else c.mutedForeground, 18.dp) },
            contentPadding = ROW_INSET,
        )
    }
    Txt(stringResource(R.string.habit_reminders_hint), Type.xs, c.mutedForeground, Modifier.padding(ROW_INSET), maxLines = 3)
}

/** A page row's words start where the fields' labels do. */
private val ROW_INSET = PaddingValues(horizontal = 4.dp)

/** A label over chips or a choice, as the fields' labels sit. */
private val LABEL = Modifier.padding(start = 4.dp)

/**
 * A row that opens a page: its [icon] (`HabitEditor.svelte`'s; none in a page's own pick), its label, what's picked, a
 * chevron. Our own, not M3's menu row: that one gives a long value its whole width first and cuts
 * the label; here the value is cut.
 */
@Composable
private fun PageRow(icon: List<String>?, label: String, value: String, tag: String, onClick: () -> Unit) {
    val c = LocalColors.current
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(role = Role.Button, onClick = onClick).testTag(tag).padding(ROW_INSET),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        if (icon != null) Ico(icon, c.mutedForeground, 16.dp, modifier = Modifier.padding(end = 4.dp))
        Txt(label, Type.row, c.foreground)
        Txt(value, Type.row, c.mutedForeground, Modifier.weight(1f).padding(start = 8.dp), align = TextAlign.End)
        Ico(LucidePaths.ChevronRight, c.mutedForeground, 16.dp)
    }
}

@Composable
private fun Back(title: String, onBack: () -> Unit) {
    val c = LocalColors.current
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        val back = stringResource(R.string.action_back)
        IconButton(onClick = onBack, modifier = Modifier.testTag("routine-editor-back").semantics { contentDescription = back }) {
            Ico(LucidePaths.ChevronLeft, c.foreground, 20.dp)
        }
        Txt(title, Type.sheetTitle, c.foreground, Modifier.semantics { heading() }, maxLines = atLarge())
    }
}

/** How often: the presets (a check on the picked one), Custom…, and Custom's panel. */
@Composable
private fun Often(model: RoutineEditorModel, change: (EditorChange) -> Unit) {
    val c = LocalColors.current
    val d = model.draft
    Column {
        model.presets.forEach { p ->
            DropdownMenuItem(
                text = { Txt(p.says?.let { oftenLabel(it) } ?: stringResource(R.string.repeat_custom), Type.row, c.foreground) },
                onClick = { change(EditorChanges.preset(p.id)) },
                modifier = Modifier.fillMaxWidth().testTag("routine-editor-preset-${p.id}").semantics { selected = p.on },
                trailingIcon = { if (p.on) PickedCheck() },
                contentPadding = ROW_INSET,
            )
        }
    }
    if (!model.custom) return
    HorizontalDivider(color = c.border)
    if (model.shapes.size > 1) {
        Choice(model.shapes, model.shape, "routine-editor-shape", label = { shapeLabel(it) }) { change(EditorChanges.shape(it)) }
    }
    when (model.shape) {
        "every" -> {
            Field(stringResource(R.string.repeat_every), d.n, model.minEvery, model.maxEvery, "routine-editor-every") { change(EditorChanges.every(it)) }
            Select(stringResource(R.string.interval), listOf("day", "week", "month"), d.unit, "routine-editor-unit", { unitLabel(it) }) {
                change(EditorChanges.unit(it))
            }
            if (model.fromChoice) {
                Txt(stringResource(R.string.repeat_mode), Type.label, c.mutedForeground, LABEL)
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
                Txt(stringResource(R.string.repeat_on_these_days), Type.label, c.mutedForeground, LABEL)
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
    Txt(stringResource(R.string.amount_unit), Type.label, c.mutedForeground, LABEL)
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
    // Back to the editor's page while typing: no focus change comes, so it applies here.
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
        PageRow(null, label, says(on), tag) { open = true }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }, containerColor = c.popover) {
            options.forEach { o ->
                DropdownMenuItem(
                    text = { Txt(says(o), Type.row, c.foreground) },
                    onClick = {
                        open = false
                        if (o != on) onPick(o)
                    },
                    modifier = Modifier.testTag("$tag-$o").semantics { selected = o == on },
                    trailingIcon = { if (o == on) PickedCheck() },
                )
            }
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

@Composable
private fun unitLabel(unit: String) = stringResource(
    when (unit) {
        "week" -> R.string.unit_weeks
        "month" -> R.string.unit_months
        else -> R.string.unit_days
    },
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
        val o = open ?: return@EnsydoSheet
        val vm = viewModel(o.owner) { RoutineEditorViewModel(host.screens, o.editing) }
        val model by vm.state.collectAsState()
        val gone by vm.gone.collectAsState()
        // A routine that's gone (deleted elsewhere) has no editor.
        LaunchedEffect(gone) { if (gone) host.close() }
        // (Until the core answers, a frame.)
        val m = model ?: return@EnsydoSheet
        key(o) {
            RoutineEditor(m, onChange = vm::change, onSave = { name, description -> vm.save(name, description, then = { host.closed(o) }) })
        }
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

    fun open(editing: RoutineEditing) {
        close()
        val store = ViewModelStore()
        _open.value = Open(editing, object : ViewModelStoreOwner { override val viewModelStore = store })
    }

    /** [saved]'s save went through: its sheet closes, not one opened since. */
    fun closed(saved: Open) {
        if (_open.value === saved) close()
    }

    fun close() {
        _open.value?.owner?.viewModelStore?.clear()
        _open.value = null
    }
}
