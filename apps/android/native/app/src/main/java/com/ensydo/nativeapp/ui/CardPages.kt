package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.BrowseModel
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.history.ActivityModel
import com.ensydo.nativeapp.screens.history.ActivityViewModel
import com.ensydo.nativeapp.screens.history.TaskActivityList
import com.ensydo.nativeapp.screens.history.taskActivityKey
import com.ensydo.nativeapp.screens.members.AssigneesModel
import com.ensydo.nativeapp.screens.rememberCoreScreen
import com.ensydo.nativeapp.screens.tags.TagSheetModel
import com.ensydo.nativeapp.ui.dates.WhenPage
import com.ensydo.nativeapp.ui.lucide.Flag
import com.ensydo.nativeapp.ui.lucide.Plus
import com.ensydo.nativeapp.ui.lucide.UserRoundX

// A task's sub-menus (wM1LjWFu): one rule for all of them. Each is a page of the ⋯ menu's sheet,
// every tap is saved, and back goes one level up. After a pick that leaves nothing more to pick
// (a priority, a list) that's where it goes by itself; where there's more (tags) it stays.
// Taking it away is always the last row, in a group of its own.

/** The pages the card's ⋯ menu and its chips open; a null one isn't offered. */
@Immutable
class CardPages(
    val tags: SheetPageBody? = null,
    val assignee: SheetPageBody? = null,
    /** The dates, starting at a page of theirs. */
    val dates: ((WhenPage) -> SheetPageBody)? = null,
    /** Where it lies; [CardPages.move] gets what to do right before the task goes (its title is saved). */
    val move: ((first: () -> Unit) -> SheetPageBody)? = null,
)

/** The tags of tasks [ids]: a field to find or make one, then every tag, those on ticked. It stays open. */
// @feature:tasks.batch-actions
fun tagsPage(
    screens: ScreenSource,
    ids: List<String>,
    onPick: (tag: String, add: Boolean) -> Unit,
    /** The selection's (the bulk bar): a full task is skipped, not the tag held back. */
    many: Boolean = false,
    /** A new task's card's (no [ids]): the tags picked on it so far. */
    draft: List<String>? = null,
): SheetPageBody = { nav ->
    var query by remember { mutableStateOf("") }
    // The tags on when it opened, from the core's first model: they stay on top.
    var first by remember { mutableStateOf<List<String>?>(null) }
    val key = remember(ids, query, first, many, draft) { TagSheetModel.key(ids, query, first, many, draft) }
    val model by rememberCoreScreen(screens, key, "tagPicker", TagSheetModel::parse)
    val m = model
    LaunchedEffect(m) { if (m != null && first == null) first = m.first }
    val pick = { tag: String, add: Boolean ->
        onPick(tag, add)
        query = ""
    }
    // (In a menu the way back is enough.)
    SheetHead(stringResource(R.string.tags), onBack = nav.back, tag = "tags-page", end = if (nav.back == null) ({ SheetDone(onClick = nav.close) }) else null)
    TagField(query, { query = it }) {
        // Done on the keyboard makes the tag typed (as the web's form), once the core has read what's typed.
        val read = model ?: return@TagField
        if (query.isNotBlank() && read.canCreate) pick(read.typed, true)
    }
    val rows = m?.rows.orEmpty()
    val c = LocalColors.current
    LazyColumn(
        Modifier.fillMaxWidth().heightIn(max = LIST).testTag("tag-sheet"),
        contentPadding = PaddingValues(start = 12.dp, end = 12.dp, top = 10.dp, bottom = 16.dp),
        verticalArrangement = Arrangement.spacedBy(PICK_GAP),
    ) {
        val count = rows.size + if (m?.canCreate == true) 1 else 0
        itemsIndexed(rows, key = { _, r -> r.tag }) { i, row ->
            val add = row.add
            PickRowView(
                PickRow(
                    "tag-option",
                    row.tag,
                    value = row.trail,
                    checked = row.on,
                    // (On some of the selected tasks: neither on nor off.)
                    state = if (row.on) ToggleableState.On else if (row.trail != null) ToggleableState.Indeterminate else ToggleableState.Off,
                    enabled = add != null,
                    icon = { Dot(row.color, size = DotSize.Row) },
                ) { if (add != null) pick(row.tag, add) },
                joinedShape(i, count),
            )
        }
        if (m != null && m.canCreate) {
            item(key = "+") {
                PickRowView(
                    PickRow("tag-new", stringResource(R.string.page_add_tag, m.typed), icon = { Ico(LucidePaths.Plus, c.mutedForeground, 20.dp) }) { pick(m.typed, true) },
                    joinedShape(count - 1, count),
                )
            }
        }
    }
}

/** How high a list that scrolls by itself gets. */
private val LIST = 420.dp

/** Who in list [list] has it, [current] ticked; the last row takes them off it. A pick is done. */
// @feature:tasks.assign
fun assigneePage(screens: ScreenSource, list: String, current: String?, onAssign: (String?) -> Unit, many: Boolean = false): SheetPageBody = { nav ->
    val model by rememberCoreScreen(screens, AssigneesModel.key(list), "members", AssigneesModel::parse)
    val c = LocalColors.current
    val untitled = stringResource(R.string.untitled)
    val agent = stringResource(R.string.agents_unnamed)
    fun pick(id: String?) {
        onAssign(id)
        nav.done()
    }
    PickPage(stringResource(R.string.assignee_label), "assign-page", nav) {
        PickGroup(
            model?.people.orEmpty().map { (p, isAgent) ->
                val name = p.name.ifEmpty { if (isAgent) agent else untitled }
                PickRow(
                    "assign-" + p.id,
                    if (p.you) stringResource(R.string.assignee_you, name) else name,
                    checked = p.id == current,
                    icon = { PersonAvatar(p, 22.dp) },
                ) { pick(p.id) }
            },
        )
        PickGroup(
            listOf(
                PickRow("unassign", stringResource(R.string.page_unassigned), checked = current == null && !many, icon = { Ico(LucidePaths.UserRoundX, c.mutedForeground, 20.dp) }) { pick(null) },
            ),
        )
    }
}

/** The priorities to choose from, high to none, [current] ticked (null: none of them): [priorityPage]'s entries. */
@Composable
internal fun priorityEntries(current: Int?, onPick: (Int) -> Unit): List<CardMenuEntry> {
    val c = LocalColors.current
    return listOf(3, 2, 1, 0).map { p ->
        CardMenuEntry("priority-$p", priorityName(p), LucidePaths.Flag, tint = c.priority(p), checked = p == current, stays = true) { onPick(p) }
    }
}

/** The [priorities] (the card's entries, high to none), the last one, none, on its own. A pick is done. */
// @feature:tasks.priority
fun priorityPage(priorities: List<CardMenuEntry>): SheetPageBody = { nav ->
    val c = LocalColors.current
    PickPage(stringResource(R.string.batch_priority), "priority-page", nav) {
        val rows = priorities.map { p ->
            val none = p.id == "priority-0"
            PickRow(
                "menu-" + p.id,
                p.label,
                checked = p.checked,
                icon = { Ico(LucidePaths.Flag, p.tint?.takeUnless { none } ?: c.mutedForeground, 20.dp, fillAlpha = if (p.tint != null && !none) 1f else 0f) },
            ) {
                p.onClick()
                nav.done()
            }
        }
        PickGroup(rows.dropLast(1))
        PickGroup(rows.takeLast(1))
    }
}

/** What an entry offers to choose from ([entries], under its name): each closes the sheet, then [onPick] runs it. */
fun choicesPage(title: String, tag: String, entries: List<CardMenuEntry>, onPick: (CardMenuEntry) -> Unit): SheetPageBody = { nav ->
    val c = LocalColors.current
    PickPage(title, tag, nav) {
        PickGroup(entries.map { e -> PickRow("menu-" + e.id, e.label, note = e.note, icon = { Ico(e.icon, c.mutedForeground, 20.dp) }) { onPick(e) } })
    }
}

private enum class MovePage { Lists, Sections }

/**
 * Where the task goes: the lists, the Inbox first and then each area's in the core's Browse order,
 * its own ([list]) ticked. One with sections opens them as a page. [onPick] gets the list picked
 * and the section, null for none; that's done then, however deep it was. A [pinned] task is in no
 * section, not even in "No section": that's where it would go.
 *
 * Several selected tasks ([many]) go to a list as they are, in one tap: its sections aren't offered.
 */
// @feature:tasks.move
fun movePage(lists: BrowseModel, list: String?, section: String?, pinned: Boolean, many: Boolean = false, onPick: (list: String, section: String?) -> Unit): SheetPageBody = { nav ->
    var stack by rememberSaveable { mutableStateOf(listOf(MovePage.Lists)) }
    // The list whose sections are open; it stays while they slide out.
    var opened by rememberSaveable { mutableStateOf<String?>(null) }
    fun pick(to: String, into: String?) {
        onPick(to, into)
        nav.done()
    }
    SheetPages(stack, onBack = { stack = listOf(MovePage.Lists) }) { page ->
        val step = opened?.let(lists::place)
        if (page == MovePage.Sections && step != null) {
            PickPage(step.name, "move-sections", SheetNav({ stack = listOf(MovePage.Lists) }, nav.done, nav.close)) {
                val here = step.id == list
                PickGroup(
                    listOf(PickRow("move-to-" + step.id, stringResource(R.string.no_section), checked = here && section == null && !pinned) { pick(step.id, null) }) +
                        step.sections.map { s ->
                            PickRow("move-section-" + s.id, s.name.ifBlank { stringResource(R.string.untitled) }, checked = here && section == s.id) { pick(step.id, s.id) }
                        },
                )
            }
            return@SheetPages
        }
        PickPage(stringResource(R.string.move_to), "move-page", nav) {
            PickGroup(
                (listOfNotNull(lists.inbox) + lists.areas.flatMap { it.lists }).map { p ->
                    val here = p.id == list
                    val inbox = p.id == lists.inbox?.id
                    val sections = if (many) emptyList() else p.sections
                    PickRow(
                        "move-to-" + p.id,
                        p.name,
                        note = if (here) stringResource(R.string.page_now_here) else sections.size.takeIf { it > 0 }?.let { pluralStringResource(R.plurals.page_sections, it, it) },
                        checked = here,
                        opens = sections.isNotEmpty(),
                        icon = { ListMark(inbox = inbox, color = p.color, glyph = p.icon, size = 20.dp, mono = LocalColors.current.foreground.takeIf { inbox }) },
                    ) {
                        if (sections.isNotEmpty()) {
                            opened = p.id
                            stack = listOf(MovePage.Lists, MovePage.Sections)
                        } else if (here && !many) {
                            nav.done()
                        } else {
                            pick(p.id, null)
                        }
                    }
                },
            )
        }
    }
}

/** What happened to task [task]: the core's screen is watched only while the page shows. */
// @feature:tasks.activity
fun activityPage(screens: ScreenSource, task: String): SheetPageBody = { nav ->
    var limit by remember(task) { mutableIntStateOf(0) }
    val model by rememberCoreScreen(screens, taskActivityKey(task, limit), "activity", ActivityModel::parse)
    SheetHead(stringResource(R.string.history_tab), onBack = nav.back, tag = "activity-page")
    TaskActivityList(model) { limit = maxOf(limit, ActivityViewModel.STEP) + ActivityViewModel.STEP }
}
