package com.ensydo.nativeapp.screens.list

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AssistChip
import androidx.compose.material3.AssistChipDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.IconButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.routines.Face
import com.ensydo.nativeapp.screens.routines.PersonAvatar
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalFilterGround
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PressBox
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.drawLift
import com.ensydo.nativeapp.ui.filterChipBorder
import com.ensydo.nativeapp.ui.filterChipColors
import com.ensydo.nativeapp.ui.lucide.ArrowDownToLine
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.ChevronDown
import com.ensydo.nativeapp.ui.lucide.CircleCheck
import com.ensydo.nativeapp.ui.lucide.CircleDashed
import com.ensydo.nativeapp.ui.lucide.Eye
import com.ensydo.nativeapp.ui.lucide.EyeOff
import com.ensydo.nativeapp.ui.lucide.Focus
import com.ensydo.nativeapp.ui.lucide.Minus
import com.ensydo.nativeapp.ui.lucide.NotebookText
import com.ensydo.nativeapp.ui.lucide.Repeat
import com.ensydo.nativeapp.ui.lucide.RotateCcw
import com.ensydo.nativeapp.ui.lucide.Shapes
import com.ensydo.nativeapp.ui.lucide.SquareCheck
import com.ensydo.nativeapp.ui.lucide.Tag
import com.ensydo.nativeapp.ui.lucide.UserRound
import kotlinx.coroutines.flow.StateFlow

/** Which chip's sheet is open. */
private enum class FilterSheet { Kinds, Assignees, Tags }

/**
 * The filter bar (`TagFilterBar.svelte`), at the top of the scrolling content: stock M3 filter
 * chips. Reset (while anything is chosen), Completed (cycles off, inline, section), Types,
 * Assigned to and Tags, each shown when the core's model offers something for it; the last three
 * open a sheet of their options. The smart views have it too (Types are a list's only). The core picks the tasks; this only sends the choice.
 */
// @feature:tags.filter
// @feature:views.completed-toggle
@Composable
internal fun FilterBar(
    bar: ChipBar,
    taps: ChipTaps,
) {
    if (!bar.any) return
    val f = bar.filters
    val mode = bar.mode
    val filter = taps.filter
    val onFilter = taps.onFilter
    var sheet by rememberSaveable { mutableStateOf<FilterSheet?>(null) }
    Row(
        Modifier
            .fillMaxWidth()
            .horizontalScroll(rememberScrollState())
            // A chip's icon under the headings, its shape out to the rows' highlight.
            .padding(horizontal = 8.dp, vertical = 4.dp)
            .testTag("filter-bar"),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (bar.filtered) {
            // (It does something, so it isn't a filter's chip, which TalkBack says is on or off.)
            AssistChip(
                onClick = taps.onReset,
                label = { Txt(stringResource(R.string.filter_reset), Type.body, chipInk(false)) },
                leadingIcon = { ChipIcon(LucidePaths.RotateCcw, false) },
                shape = CircleShape,
                colors = AssistChipDefaults.assistChipColors(containerColor = Color.Transparent),
                border = filterChipBorder(false),
                modifier = Modifier.heightIn(min = 32.dp).testTag("filter-reset"),
            )
        }
        if (bar.doneChip) {
            Chip(
                stringResource(R.string.view_completed),
                mode != DoneMode.Off,
                "filter-completed",
                taps.onCycleDone,
                count = bar.doneCount,
                does = stringResource(
                    when (bar.nextMode) {
                        DoneMode.Off -> R.string.done_filter_hide
                        DoneMode.Section -> R.string.done_filter_section
                        DoneMode.Inline -> if (bar.doneColumn) R.string.done_filter_column else R.string.done_filter_show
                    },
                ),
                icon = { ChipIcon(if (mode == DoneMode.Section) LucidePaths.ArrowDownToLine else LucidePaths.CircleCheck, mode != DoneMode.Off) },
            )
        }
        if (f.kinds.isNotEmpty()) {
            Chip(kindsLabel(f.kindsChip), f.kindsChip != null, "kind-filter", { sheet = FilterSheet.Kinds }, menu = true, icon = { ChipIcon(LucidePaths.Shapes, f.kindsChip != null) })
        }
        if (f.assignees.isNotEmpty()) {
            val first = f.assigneesChip?.let { f.assignees.getOrNull(it.first) }
            Chip(
                first?.let { more(personLabel(it, it.pick), f.assigneesChip.more) } ?: stringResource(R.string.filter_assigned),
                first != null,
                "assignee-filter",
                { sheet = FilterSheet.Assignees },
                menu = true,
                icon = { if (first != null) PersonIcon(first, 16) else ChipIcon(LucidePaths.UserRound, false) },
            )
        }
        if (f.tags.isNotEmpty()) {
            val first = f.tagsChip?.let { f.tags.getOrNull(it.first) }
            Chip(
                first?.let { more(if (it.pick == FilterPick.Out) stringResource(R.string.filter_not, it.tag) else it.tag, f.tagsChip.more) }
                    ?: stringResource(R.string.tags),
                first != null,
                "tag-filter",
                { sheet = FilterSheet.Tags },
                menu = true,
                icon = { if (first != null) Dot(first.color) else ChipIcon(LucidePaths.Tag, false) },
            )
        }
    }

    if (sheet == FilterSheet.Tags) {
        val onTags by rememberUpdatedState(taps.onTags)
        DisposableEffect(Unit) {
            onTags(true)
            onDispose { onTags(false) }
        }
    }
    val close = { sheet = null }
    EnsydoSheet(visible = sheet == FilterSheet.Kinds && f.kinds.isNotEmpty(), onDismiss = close) {
        val kinds = f.kinds.map { it.kind }
        SheetBody(stringResource(R.string.filter_types), "kind-filter-sheet") {
            for (k in f.kinds) {
                KindRow(k, filter.isOnlyKind(k.kind, kinds), { onFilter { it.focusKind(k.kind, kinds) } }) { onFilter { it.toggleKind(k.kind) } }
            }
        }
    }
    EnsydoSheet(visible = sheet == FilterSheet.Assignees && f.assignees.isNotEmpty(), onDismiss = close) {
        SheetBody(stringResource(R.string.filter_assigned), "assignee-filter-sheet") {
            AllRow(f.assigneesChip == null) { onFilter { it.copy(assignees = emptyMap()) } }
            for (p in f.assignees) {
                PickRow(personLabel(p, p.pick), null, p.pick, "assignee-filter-row", icon = { PersonIcon(p, 20) }) {
                    // From the session's choice, not the model: quick taps still go round.
                    onFilter { it.withAssignee(p.id, FilterPick.cycle(it.assignees[p.id])) }
                }
            }
            Hint()
        }
    }
    EnsydoSheet(visible = sheet == FilterSheet.Tags && f.tags.isNotEmpty(), onDismiss = close) {
        SheetBody(stringResource(R.string.tags), "tag-filter-sheet") {
            AllRow(f.tagsChip == null) { onFilter { it.copy(tags = emptyMap()) } }
            for (t in f.tags) {
                PickRow(t.tag, t.count, t.pick, "tag-filter-row", if (t.pick == FilterPick.Out) stringResource(R.string.filter_not, t.tag) else null, { Dot(t.color) }) {
                    onFilter { it.withTag(t.tag, FilterPick.cycle(it.tags[t.tag])) }
                }
            }
            Hint()
        }
    }
}

/** A smart view's [ChipTaps], from its view model: made anew only when the session's choice changes. */
@Composable
internal fun rememberChipTaps(look: StateFlow<ListLook?>, onCycleDone: () -> Unit, onReset: () -> Unit, onFilter: ((ListFilter) -> ListFilter) -> Unit, onTags: (Boolean) -> Unit): ChipTaps {
    val filter = look.collectAsState().value?.filter ?: ListFilter()
    // (The taps are the view model's own: the same for as long as [look] is.)
    return remember(look, filter) { ChipTaps(filter, onCycleDone, onReset, onFilter, onTags) }
}

/** "work +2": the first chosen option and how many more. */
private fun more(label: String, more: Int) = if (more > 0) "$label +$more" else label

@Composable
private fun kindName(kind: String) = stringResource(
    when (kind) {
        "note" -> R.string.filter_kind_notes
        "habit" -> R.string.filter_kind_habits
        else -> R.string.filter_kind_tasks
    },
)

@Composable
private fun kindsLabel(chip: KindsChip?): String = when (chip) {
    null -> stringResource(R.string.filter_types)
    is KindsChip.Only -> stringResource(R.string.filter_kind_only, kindName(chip.shown))
    KindsChip.Nothing -> stringResource(R.string.filter_kind_none)
    is KindsChip.Not -> stringResource(R.string.filter_not, chip.hidden.map { kindName(it) }.joinToString(", "))
}

/** A person's name as the chip and its rows say it: You, Unassigned, theirs; left out, Not …. */
@Composable
private fun personLabel(p: PersonOption, pick: FilterPick?): String {
    val out = pick == FilterPick.Out
    return when {
        p.me -> stringResource(if (out) R.string.filter_not_you else R.string.comment_you)
        p.nobody -> stringResource(if (out) R.string.filter_assignee_any else R.string.filter_assignee_none)
        else -> p.name.ifEmpty { stringResource(R.string.comment_someone) }.let { if (out) stringResource(R.string.filter_not, it) else it }
    }
}

/** One stock filter chip; [menu] chips carry the chevron of the sheet they open. */
@Composable
internal fun Chip(
    label: String,
    on: Boolean,
    tag: String,
    onClick: () -> Unit,
    count: Int? = null,
    menu: Boolean = false,
    /** What a tap does, for TalkBack: where on or off doesn't say it. */
    does: String? = null,
    icon: (@Composable () -> Unit)?,
) {
    val ink = chipInk(on)
    val c = LocalColors.current
    // On a header the chosen one stands out as the switch's pill does (its shadow is the chip's own size, not its touch room's).
    val lift = if (on) LocalFilterGround.current?.chosenLift ?: 0f else 0f
    FilterChip(
        selected = on,
        onClick = onClick,
        label = {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                Txt(label, Type.body, ink)
                if (count != null) Txt(count.toString(), Type.bar, chipInk(false))
            }
        },
        leadingIcon = icon,
        trailingIcon = if (menu) ({ Ico(LucidePaths.ChevronDown, ink, 14.dp) }) else null,
        shape = CircleShape,
        colors = filterChipColors(),
        border = filterChipBorder(on),
        // (A chip is a checkbox to TalkBack, also one that opens a sheet.)
        modifier = Modifier.heightIn(min = 32.dp).then(if (menu) Modifier.semantics { role = Role.DropdownList } else Modifier)
            .then(if (does != null) Modifier.semantics { onClick(does, null) } else Modifier).testTag(tag)
            .drawBehind {
                // (As tall as its words need at large text.)
                val high = maxOf(FilterChipDefaults.Height.toPx(), Type.body.lineHeight.toPx())
                drawLift(c.shadowIsland, Offset(0f, (size.height - high) / 2f), Size(size.width, high), lift)
            },
    )
}

@Composable
internal fun ChipIcon(icon: List<String>, on: Boolean) {
    Ico(icon, chipInk(on), 14.dp)
}

/** A chip's ink: the page's, or that of the header it's on. */
@Composable
private fun chipInk(on: Boolean): Color {
    val c = LocalColors.current
    val t = LocalFilterGround.current
    return if (on) t?.ink ?: c.foreground else t?.quiet ?: c.mutedForeground
}

/** A tag's colour dot. */
@Composable
private fun Dot(color: String) {
    val c = LocalColors.current
    Canvas(Modifier.size(8.dp)) { drawCircle(c.tint(color)) }
}

/** A person's avatar, or the dashed circle for nobody. */
@Composable
private fun PersonIcon(p: PersonOption, size: Int) {
    val c = LocalColors.current
    if (p.nobody) Ico(LucidePaths.CircleDashed, c.mutedForeground, size.dp) else Face(p.avatar, c, size.dp)
}

@Composable
private fun SheetBody(title: String, tag: String, rows: @Composable () -> Unit) {
    val c = LocalColors.current
    Column(Modifier.verticalScroll(rememberScrollState()).testTag(tag)) {
        Txt(
            title,
            Type.sheetTitle,
            c.foreground,
            Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 2.dp, bottom = 8.dp).semantics { heading() },
            align = TextAlign.Center,
        )
        rows()
        Spacer(Modifier.height(16.dp))
    }
}

/** A sheet row: 48 dp, rounded as a control. */
@Composable
private fun SheetRow(tag: String, onClick: (() -> Unit)?, on: Boolean = false, state: String? = null, content: @Composable RowScope.() -> Unit) {
    val m = Modifier.padding(horizontal = 8.dp).fillMaxWidth().heightIn(min = 48.dp).semantics {
        if (on) selected = true
        if (state != null) stateDescription = state
    }.testTag(tag)
    if (onClick == null) {
        Box(m, contentAlignment = Alignment.CenterStart) { Row(Modifier.padding(start = 12.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) { content() } }
    } else {
        PressBox(onClick = onClick, modifier = m, shape = RoundedCornerShape(EnsydoTokens.radius.control), contentAlignment = Alignment.CenterStart) {
            Row(Modifier.padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) { content() }
        }
    }
}

/** All: nothing chosen; a tap lets every choice go. */
@Composable
private fun AllRow(on: Boolean, onClick: () -> Unit) {
    val c = LocalColors.current
    SheetRow("filter-all", onClick, on) {
        Txt(stringResource(R.string.filter_all), if (on) Type.rowSemibold else Type.row, c.foreground, Modifier.weight(1f))
        if (on) Ico(LucidePaths.Check, c.foreground, 18.dp)
    }
}

/** An option: a tap goes off, in (✓), out (−, struck through), off. [said]: its state in words, where [label] doesn't have it. */
@Composable
private fun PickRow(label: String, count: Int?, pick: FilterPick?, tag: String, said: String? = null, icon: @Composable () -> Unit, onClick: () -> Unit) {
    val c = LocalColors.current
    val out = pick == FilterPick.Out
    SheetRow(tag, onClick, pick == FilterPick.In, said) {
        Box(Modifier.size(20.dp), contentAlignment = Alignment.Center) { icon() }
        Spacer(Modifier.size(10.dp))
        val style = (if (pick == FilterPick.In) Type.rowSemibold else Type.row).let { if (out) it.copy(textDecoration = TextDecoration.LineThrough) else it }
        Txt(label, style, if (out) c.mutedForeground else c.foreground, Modifier.weight(1f))
        if (count != null) Txt(count.toString(), Type.bar, c.mutedForeground, Modifier.padding(horizontal = 6.dp))
        when (pick) {
            FilterPick.In -> Ico(LucidePaths.Check, c.foreground, 18.dp)
            FilterPick.Out -> Ico(LucidePaths.Minus, c.mutedForeground, 18.dp)
            null -> Spacer(Modifier.size(18.dp))
        }
    }
}

@Composable
private fun Hint() {
    Txt(
        stringResource(R.string.filter_exclude_hint),
        Type.bar,
        LocalColors.current.mutedForeground,
        Modifier.padding(start = 20.dp, end = 20.dp, top = 8.dp),
    )
}

/** A kind (`KindFilterChip`'s rows): its icon, name and count; Focus shows only it, the eye hides it. */
@Composable
private fun KindRow(k: KindOption, only: Boolean, onFocus: () -> Unit, onEye: () -> Unit) {
    val c = LocalColors.current
    val name = kindName(k.kind)
    SheetRow("kind-filter-row", null) {
        Ico(
            when (k.kind) {
                "note" -> LucidePaths.NotebookText
                "habit" -> LucidePaths.Repeat
                else -> LucidePaths.SquareCheck
            },
            c.mutedForeground,
            20.dp,
        )
        Spacer(Modifier.size(10.dp))
        val style = if (k.hidden) Type.row.copy(textDecoration = TextDecoration.LineThrough) else Type.row
        Txt(name, style, if (k.hidden) c.mutedForeground else c.foreground, Modifier.weight(1f))
        Txt(k.count.toString(), Type.bar, c.mutedForeground, Modifier.padding(horizontal = 6.dp))
        val focus = stringResource(R.string.filter_kind_focus, name)
        IconButton(onFocus, Modifier.testTag("kind-filter-focus").semantics { contentDescription = focus }) {
            Ico(LucidePaths.Focus, if (only) c.foreground else c.mutedForeground, 18.dp)
        }
        val eye = stringResource(if (k.hidden) R.string.filter_kind_show else R.string.filter_kind_hide, name)
        IconButton(onEye, Modifier.testTag("kind-filter-eye").semantics { contentDescription = eye }) {
            Ico(if (k.hidden) LucidePaths.EyeOff else LucidePaths.Eye, if (k.hidden) c.foreground else c.mutedForeground, 18.dp)
        }
    }
}

/** [sampleList] with every filter chip offered: two kinds, three people (you first, nobody last), three tags. */
internal val sampleFiltersList = sampleList.copy(
    filters = ListFilters(
        kinds = listOf(KindOption("task", 6, false), KindOption("note", 2, false)),
        assignees = listOf(
            PersonOption("u1", me = true, nobody = false, name = "Ann", avatar = PersonAvatar(null, "blue", "A"), pick = null),
            PersonOption("none", me = false, nobody = true, name = "", avatar = null, pick = null),
        ),
        tags = listOf(TagOption("home", "green", 2, null), TagOption("print", "purple", 1, null), TagOption("work", "orange", 4, null)),
    ),
)

/** [sampleFiltersList] with choices: notes hidden, your tasks, work and not print. */
internal val sampleFilteredList = sampleFiltersList.copy(
    filters = sampleFiltersList.filters.copy(
        kinds = listOf(KindOption("task", 6, false), KindOption("note", 2, true)),
        kindsChip = KindsChip.Only("task"),
        assignees = sampleFiltersList.filters.assignees.mapIndexed { i, p -> if (i == 0) p.copy(pick = FilterPick.In) else p },
        assigneesChip = ChipPick(0, 0),
        tags = listOf(TagOption("home", "green", 2, null), TagOption("print", "purple", 1, FilterPick.Out), TagOption("work", "orange", 4, FilterPick.In)),
        tagsChip = ChipPick(1, 1),
        active = true,
    ),
)
