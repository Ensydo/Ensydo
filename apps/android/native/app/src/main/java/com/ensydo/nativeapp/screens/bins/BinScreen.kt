package com.ensydo.nativeapp.screens.bins

import android.content.res.Configuration
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EmptyState
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.ListIcons
import com.ensydo.nativeapp.ui.ListMark
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.screens.list.EndsOnly
import com.ensydo.nativeapp.ui.Page
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.PressBox
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.Archive
import com.ensydo.nativeapp.ui.lucide.ArchiveRestore
import com.ensydo.nativeapp.ui.lucide.Trash2
import com.ensydo.nativeapp.ui.lucide.LogOut
import com.ensydo.nativeapp.ui.lucide.Undo2
import com.ensydo.nativeapp.ui.lucide.X
import kotlinx.coroutines.flow.StateFlow

/** The Archive or the Trash, from its view model: the screen's state in, taps out. */
@Composable
fun BinScreen(
    vm: BinViewModel,
    route: Route.Bin,
    ui: Chrome,
    onOpenList: (String) -> Unit,
    onRestore: (String) -> Unit,
    onRestoreTask: (String) -> Unit,
    purging: StateFlow<Set<String>>,
    onPurge: (kind: String, id: String) -> Unit,
    onEmpty: (tasks: List<String>, lists: List<String>) -> Unit,
) {
    val state by vm.state.collectAsState()
    val gone by purging.collectAsState()
    BinContent(route, state, ui, rememberLazyListState(), onOpenList, onRestore, onRestoreTask, gone, onPurge, onEmpty)
}

/**
 * The Archive's or the Trash's page for a state (ArchiveView.svelte, TrashView.svelte):
 * stateless, so previews and the screenshot test draw it from a fixed model. An archived list
 * opens on a tap; each row restores its list or task with its button. In the Trash, a row also
 * deletes it for good ([onPurge] `taskPurged`, `listPurged`) where the user may, or leaves a list
 * someone else owns (`listLeft`); Empty trash ([onEmpty]) deletes all it may at once; what [purging] names waits for its toast to go, unseen.
 */
// @feature:history.archive
// @feature:history.trash
@Composable
fun BinContent(
    route: Route.Bin,
    state: ScreenState<BinModel>,
    ui: Chrome,
    listState: LazyListState,
    onOpenList: (String) -> Unit,
    onRestore: (String) -> Unit,
    onRestoreTask: (String) -> Unit,
    purging: Set<String> = emptySet(),
    onPurge: (kind: String, id: String) -> Unit = { _, _ -> },
    onEmpty: (tasks: List<String>, lists: List<String>) -> Unit = { _, _ -> },
) {
    val c = LocalColors.current
    val trash = route == Route.Trash
    val head = if (trash) {
        PageHead(stringResource(R.string.view_trash), LucidePaths.Trash2, c.mutedForeground, subtitle = stringResource(R.string.view_history_subtitle))
    } else {
        PageHead(stringResource(R.string.view_archive), LucidePaths.Archive, c.mutedForeground, subtitle = stringResource(R.string.view_history_subtitle))
    }
    // @feature:views.jump-menu
    Page(head, ui, listState, Modifier.testTag(route.tag), more = false, jump = EndsOnly) {
        val model = (state as? ScreenState.Ready)?.model ?: return@Page
        // With everything on its way the Trash is empty already.
        val empty = model.lists.all { it.id in purging } && model.tasks.all { it.id in purging }
        if (empty) {
            item(key = "empty") {
                if (trash) {
                    EmptyState(stringResource(R.string.trash_empty))
                } else {
                    EmptyState(stringResource(R.string.empty_archive))
                }
            }
        }
        // @feature:history.trash
        if (trash && model.keepDays != null && !empty) {
            item(key = "note", contentType = "note") {
                Txt(
                    pluralStringResource(R.plurals.trash_note, model.keepDays, model.keepDays),
                    Type.body,
                    c.mutedForeground,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp).testTag("trash-note"),
                    maxLines = 3,
                )
            }
        }
        // The header's Empty trash of the web: what the user may delete for good, not what others own.
        // @feature:history.trash
        if (trash) {
            val tasks = model.emptyTasks - purging
            val lists = model.emptyLists - purging
            if (tasks.isNotEmpty() || lists.isNotEmpty()) {
                item(key = "empty-trash", contentType = "empty-trash") {
                    Box(Modifier.fillMaxWidth().padding(horizontal = 4.dp), contentAlignment = Alignment.CenterEnd) {
                        TextButton(onClick = { onEmpty(tasks, lists) }, modifier = Modifier.testTag("empty-trash")) { Text(stringResource(R.string.empty_trash)) }
                    }
                }
            }
        }
        items(model.lists, key = { it.id }, contentType = { "list" }) { l ->
            if (l.id in purging) return@items
            BinRow(
                l,
                trash,
                onOpen = if (trash) null else ({ onOpenList(l.id) }),
                onRestore = { onRestore(l.id) },
                onPurge = if (!trash) null else ({ onPurge(if (l.owned) "listPurged" else "listLeft", l.id) }),
            )
        }
        items(model.tasks, key = { "task-${it.id}" }, contentType = { "task" }) { t ->
            if (t.id in purging) return@items
            BinTaskRow(t, onRestore = { onRestoreTask(t.id) }, onPurge = if (t.canPurge) ({ onPurge("taskPurged", t.id) }) else null)
        }
    }
}

/** What's left of something in the trash: "Deleted for good in 30 days". */
@Composable
private fun leftLine(days: Int): String = if (days <= 1) {
    stringResource(R.string.trash_purge_day)
} else {
    pluralStringResource(R.plurals.trash_purge_days, days, days)
}

/** One trashed task: its title, its list and what's left of it, and its restore button. */
@Composable
private fun BinTaskRow(task: BinTask, onRestore: () -> Unit, onPurge: (() -> Unit)?) {
    val c = LocalColors.current
    val where = stringResource(R.string.trash_in_list, task.list ?: stringResource(R.string.trash_a_list)) + " · " + leftLine(task.daysLeft)
    val label = stringResource(R.string.restore_task)
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 8.dp).testTag("bin-task-${task.id}")
            .padding(start = 38.dp, end = 4.dp).heightIn(min = 56.dp).padding(vertical = 6.dp), // under the lists' names, past their 20dp mark
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.Center) {
            Txt(task.title.ifEmpty { stringResource(R.string.untitled) }, Type.rowTitle, c.foreground, maxLines = 12)
            Txt(where, Type.body, c.mutedForeground, maxLines = 2)
        }
        IconButton(onClick = onRestore, modifier = Modifier.testTag("restore-${task.id}").semantics { contentDescription = label }) {
            Ico(LucidePaths.Undo2, c.mutedForeground)
        }
        if (onPurge != null) PurgeButton(task.id, stringResource(R.string.purge_task), onPurge)
    }
}

/** A row's Delete forever: the web's ✕ in the destructive colour. */
@Composable
private fun PurgeButton(id: String, label: String, onPurge: () -> Unit) {
    IconButton(onClick = onPurge, modifier = Modifier.testTag("purge-$id").semantics { contentDescription = label }) {
        Ico(LucidePaths.X, LocalColors.current.destructive)
    }
}

/** One list: its mark, name and what's left of it, and its restore button. */
@Composable
private fun BinRow(list: BinList, trash: Boolean, onOpen: (() -> Unit)?, onRestore: () -> Unit, onPurge: (() -> Unit)? = null) {
    val c = LocalColors.current
    val tasks = pluralStringResource(R.plurals.task_count, list.tasks, list.tasks)
    val line = when {
        !trash -> if (list.tasks > 0) tasks else null
        else -> stringResource(R.string.trash_list_with, tasks) + " · " + leftLine(list.daysLeft ?: 0)
    }
    val label = stringResource(if (trash) R.string.restore_list else R.string.unarchive_list)
    val body: @Composable () -> Unit = {
        Row(
            // The mark under the headings, the name where a task's title starts.
            Modifier.padding(start = 8.dp, end = 4.dp).heightIn(min = 56.dp).padding(vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            ListMark(inbox = false, color = list.color, glyph = list.icon)
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.Center) {
                Txt(list.name.ifEmpty { stringResource(R.string.untitled) }, Type.rowTitle, c.foreground)
                if (line != null) Txt(line, Type.body, c.mutedForeground, maxLines = 2)
            }
            IconButton(onClick = onRestore, modifier = Modifier.testTag("restore-${list.id}").semantics { contentDescription = label }) {
                Ico(if (trash) LucidePaths.Undo2 else LucidePaths.ArchiveRestore, c.mutedForeground)
            }
            // Only its owner deletes a list for good; the others leave it.
            if (onPurge != null && list.owned) {
                PurgeButton(list.id, stringResource(R.string.purge_list), onPurge)
            } else if (onPurge != null) {
                val leave = stringResource(R.string.share_leave)
                IconButton(onClick = onPurge, modifier = Modifier.testTag("leave-${list.id}").semantics { contentDescription = leave }) {
                    Ico(LucidePaths.LogOut, c.mutedForeground)
                }
            }
        }
    }
    val modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp).testTag("bin-list-${list.id}")
    if (onOpen != null) {
        PressBox(onClick = onOpen, modifier = modifier, shape = RoundedCornerShape(EnsydoTokens.radius.item), contentAlignment = Alignment.CenterStart) {
            body()
        }
    } else {
        Row(modifier) { body() }
    }
}

/** An Archive and a Trash with a few lists, for previews and the screenshot test. */
internal val sampleArchive = BinModel(
    listOf(
        BinList("l1", "Garden", ListGlyph.Lucide(ListIcons.byName.getValue("leaf")), "green", 3, null),
        BinList("l2", "Trip to Lisbon", ListGlyph.Emoji("✈️"), null, 0, null),
    ),
)

internal val sampleTrash = BinModel(
    listOf(
        BinList("l3", "Old projects", null, "blue", 12, 30, owned = true),
        BinList("l4", "", null, null, 1, 1),
    ),
    listOf(
        BinTask("t1", "Call the plumber about the kitchen sink", "Home", 29, canPurge = true),
        BinTask("t2", "", null, 1),
    ),
    keepDays = 30,
    emptyTasks = listOf("t1"),
    emptyLists = listOf("l3"),
)

@Preview(name = "Light", widthDp = 412, heightDp = 915, showBackground = true)
@Preview(name = "Dark", widthDp = 412, heightDp = 915, showBackground = true, uiMode = Configuration.UI_MODE_NIGHT_YES)
@Composable
private fun TrashPreview() {
    EnsydoTheme {
        BinContent(Route.Trash, ScreenState.Ready(sampleTrash), remember { Chrome() }, rememberLazyListState(), {}, {}, {})
    }
}
