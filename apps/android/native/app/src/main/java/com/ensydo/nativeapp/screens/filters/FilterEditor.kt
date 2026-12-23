package com.ensydo.nativeapp.screens.filters

import androidx.compose.foundation.background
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
import androidx.compose.material3.IconButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.ui.Choice
import com.ensydo.nativeapp.ui.ChoiceChip
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.GlyphMark
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.IconChooser
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.SheetField
import com.ensydo.nativeapp.ui.SheetTitle
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.ChevronLeft
import com.ensydo.nativeapp.ui.lucide.Flag
import com.ensydo.nativeapp.ui.priorityName
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** The high priority first, as the web's `PRIORITIES`. */
private val PRIORITIES = listOf(3, 2, 1, 0)

private val STATUSES = listOf("open", "done", "wontdo", "all")

/**
 * Makes a saved filter or edits one (the web's FilterEditor.svelte on a phone): its icon and name,
 * then rows of chips. A row with nothing chosen doesn't restrict; the rows together all have to
 * match. The rules scroll between the title and the button; the icon is the sheet's second page
 * ([iconPage] starts there).
 */
// @feature:views.saved-filters
@Composable
fun FilterEditor(model: FilterEditorModel, onChange: (FilterChange) -> Unit, onSave: (name: String) -> Unit, iconPage: Boolean = false) {
    val c = LocalColors.current
    // What's typed, from the draft the editor opened with.
    var name by rememberSaveable { mutableStateOf(model.draft.name) }
    var icon by rememberSaveable { mutableStateOf(iconPage) }
    val title = stringResource(if (model.draft.creating) R.string.new_filter else R.string.filter_edit)
    if (icon) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 16.dp).padding(bottom = 16.dp).testTag("filter-editor")) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                val back = stringResource(R.string.action_back)
                IconButton(onClick = { icon = false }, modifier = Modifier.testTag("filter-icon-back").semantics { contentDescription = back }) {
                    Ico(LucidePaths.ChevronLeft, c.foreground, 20.dp)
                }
                Txt(title, Type.sheetTitle, c.foreground)
            }
            IconChooser(model.draft.icon, c.foreground) {
                onChange(FilterChanges.icon(it))
                icon = false
            }
        }
        return
    }
    Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(bottom = 8.dp).testTag("filter-editor")) {
        SheetTitle(title)
        Column(
            Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).testTag("filter-rules"),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            NameRow(model, name, { name = it.replace('\n', ' ').take(model.nameMax) }) { icon = true }
            Txt(stringResource(R.string.filter_rules_hint), Type.xs, c.mutedForeground, maxLines = Int.MAX_VALUE)
            Rules(model, onChange)
        }
        PrimaryButton(
            stringResource(if (model.draft.creating) R.string.filter_create else R.string.action_save),
            "filter-save",
            enabled = name.isNotBlank(),
        ) { onSave(name) }
    }
}

/** The icon's tile (opens the chooser) and the name beside it. */
@Composable
private fun NameRow(model: FilterEditorModel, name: String, onName: (String) -> Unit, openIcon: () -> Unit) {
    val c = LocalColors.current
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        val label = stringResource(R.string.icon)
        val tile = RoundedCornerShape(EnsydoTokens.radius.tile)
        Box(
            Modifier
                .size(48.dp)
                .clip(tile)
                .background(c.fillQuiet, tile)
                .clickable(onClick = openIcon)
                .testTag("filter-icon-button")
                .semantics { contentDescription = label },
            contentAlignment = Alignment.Center,
        ) { GlyphMark(model.icon, c.foreground, 22.dp) }
        SheetField(
            null,
            name,
            onName,
            tag = "filter-name",
            ime = ImeAction.Done,
            capitals = KeyboardCapitalization.Sentences,
            modifier = Modifier.weight(1f),
            inset = 0.dp,
            placeholder = stringResource(R.string.filter_name_placeholder),
            style = Type.titleInput,
            description = stringResource(R.string.name),
        )
    }
}

@Composable
private fun Rules(model: FilterEditorModel, onChange: (FilterChange) -> Unit) {
    val c = LocalColors.current
    val d = model.draft
    Rule(R.string.filter_rule_tags) {
        if (model.tags.isEmpty()) Txt(stringResource(R.string.filter_tags_none), Type.xs, c.mutedForeground)
        Chips {
            model.tags.forEach { t -> ChoiceChip(t.tag, t.on, "filter-tag-${t.tag}") { onChange(FilterChanges.tag(t.tag)) } }
        }
        if (model.asksAll) {
            Choice(listOf("any", "all"), if (d.tagsAll) "all" else "any", "filter-tags", label = {
                stringResource(if (it == "all") R.string.filter_tags_all else R.string.filter_tags_any)
            }) { onChange(FilterChanges.tagsAll(it == "all")) }
        }
    }
    Rule(R.string.filter_rule_lists) {
        Chips {
            model.lists.forEach { l ->
                val name = if (l.inbox) stringResource(R.string.list_inbox) else l.name.ifEmpty { stringResource(R.string.untitled) }
                ChoiceChip(name, l.on, "filter-list-${l.id}", icon = { on ->
                    val own = if (l.inbox) c.info else if (l.color == null) c.foreground else c.tint(l.color)
                    GlyphMark(l.icon, if (on) c.stateForeground else own, 16.dp)
                }) { onChange(FilterChanges.list(l.id)) }
            }
        }
    }
    Rule(R.string.filter_rule_priority) {
        Chips {
            PRIORITIES.forEach { p ->
                ChoiceChip(priorityName(p), p in d.priorities, "filter-priority-$p", icon = { on ->
                    Ico(LucidePaths.Flag, if (on) c.stateForeground else c.priority(p) ?: c.mutedForeground, 16.dp)
                }) { onChange(FilterChanges.priority(p)) }
            }
        }
    }
    Rule(R.string.filter_rule_start) { Dates("start", model.start, onChange) }
    Rule(R.string.filter_rule_deadline) { Dates("deadline", model.deadline, onChange) }
    Rule(R.string.filter_rule_assignee) {
        Chips {
            model.assignees.forEach { a ->
                ChoiceChip(assigneeLabel(a), a.pick != null, "filter-assignee-${a.who}") { onChange(FilterChanges.assignee(a.who)) }
            }
        }
    }
    Rule(R.string.filter_rule_status) {
        Choice(STATUSES, d.status, "filter-status", label = {
            stringResource(
                when (it) {
                    "done" -> R.string.filter_status_done
                    "wontdo" -> R.string.filter_status_wontdo
                    "all" -> R.string.filter_status_all
                    else -> R.string.filter_status_open
                },
            )
        }) { onChange(FilterChanges.status(it)) }
    }
}

/** A rule's label over its choices. */
@Composable
private fun Rule(label: Int, content: @Composable ColumnScope.() -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Txt(stringResource(label), Type.label, LocalColors.current.mutedForeground, Modifier.semantics { heading() })
        content()
    }
}

/** (A chip's touch height is the space between two lines of them.) */
@Composable
private fun Chips(content: @Composable () -> Unit) = FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) { content() }

@Composable
private fun Dates(rule: String, dates: List<DatePick>, onChange: (FilterChange) -> Unit) = Chips {
    dates.forEach { d ->
        ChoiceChip(dateLabel(d.date), d.on, "filter-$rule-${d.date}") { onChange(FilterChanges.date(rule, d.date)) }
    }
}

@Composable
private fun dateLabel(date: String) = stringResource(
    when (date) {
        "overdue" -> R.string.filter_date_overdue
        "today" -> R.string.day_today
        "tomorrow" -> R.string.day_tomorrow
        "next7" -> R.string.filter_date_next7
        "later" -> R.string.filter_date_later
        "any" -> R.string.filter_date_any
        else -> R.string.filter_date_none
    },
)

/** Me, tapped again Not me; Unassigned, tapped again Assigned. */
@Composable
private fun assigneeLabel(a: AssigneePick): String {
    val out = a.pick == "out"
    return stringResource(
        if (a.who == "me") {
            if (out) R.string.filter_assignee_not_me else R.string.filter_assignee_me
        } else {
            if (out) R.string.filter_assignee_any else R.string.filter_assignee_none
        },
    )
}

/**
 * The editor's sheet while [host] has one open. Its view model lives in the host (the app's view
 * model's), so a rotation keeps the draft; closing the sheet drops it.
 */
@Composable
fun FilterEditorSheet(host: FilterEditorHost) {
    val open by host.open.collectAsState()
    EnsydoSheet(visible = open != null, onDismiss = host::close) {
        val o = open ?: return@EnsydoSheet
        val vm = viewModel(o.owner) { FilterEditorViewModel(host.screens, o.id) }
        val model by vm.state.collectAsState()
        val gone by vm.gone.collectAsState()
        // A filter that's gone (deleted elsewhere) has no editor.
        LaunchedEffect(gone) { if (gone) host.close() }
        // (Until the core answers, a frame.)
        val m = model ?: return@EnsydoSheet
        key(o) { FilterEditor(m, onChange = vm::change, onSave = { name -> vm.save(name, then = { host.closed(o) }) }) }
    }
}

/** Which filter the editor is open on, with the store its view model lives in, kept by the app's view model; [close] clears it. On the main thread. */
class FilterEditorHost(val screens: ScreenSource) {
    /** An open editor: the filter's [id] (null: a new one), and its view model's owner. */
    class Open(val id: String?, val owner: ViewModelStoreOwner)

    private val _open = MutableStateFlow<Open?>(null)
    val open: StateFlow<Open?> = _open.asStateFlow()

    /** Opens it on filter [id], or on a new one. */
    fun open(id: String?) {
        close()
        val store = ViewModelStore()
        _open.value = Open(id, object : ViewModelStoreOwner { override val viewModelStore = store })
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
