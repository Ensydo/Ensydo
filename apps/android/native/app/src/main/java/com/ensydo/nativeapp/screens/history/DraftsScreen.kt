package com.ensydo.nativeapp.screens.history

import android.content.res.Configuration
import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Button
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.Ease
import com.ensydo.nativeapp.ui.EmptyState
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.OutlinedButton
import com.ensydo.nativeapp.screens.list.EndsOnly
import com.ensydo.nativeapp.ui.Page
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.freshFlash
import com.ensydo.nativeapp.ui.lucide.FilePen
import com.ensydo.nativeapp.ui.momentText
import com.ensydo.nativeapp.ui.rowLight
import kotlinx.coroutines.delay

/** History's Drafts, from its view model: the screen's state in, Restore and Let go out. */
@Composable
fun DraftsScreen(vm: DraftsViewModel, ui: Chrome) {
    val state by vm.state.collectAsState()
    DraftsContent(state, ui, rememberLazyListState(), vm::restore, vm::letGo)
}

/**
 * History's Drafts (DraftsView.svelte): what this device kept of tasks deleted for good or moved
 * away elsewhere meanwhile, newest first: what it was, what happened to it, when it was changed
 * here and how, each with Restore (a task again, in its list or the Inbox) and Let go.
 */
// @feature:history.drafts
@Composable
fun DraftsContent(
    state: ScreenState<DraftsModel>,
    ui: Chrome,
    listState: LazyListState,
    onRestore: (String, String) -> Unit,
    onLetGo: (String) -> Unit,
) {
    val c = LocalColors.current
    val model = (state as? ScreenState.Ready)?.model
    val head = PageHead(
        stringResource(R.string.drafts_tab),
        LucidePaths.FilePen,
        c.mutedForeground,
        subtitle = stringResource(R.string.view_drafts_subtitle),
    )
    RevealDraft(ui, model, listState)
    // @feature:views.jump-menu
    Page(head, ui, listState, Modifier.testTag(Route.Drafts.tag), more = false, jump = EndsOnly) {
        if (model == null) return@Page
        if (model.drafts.isEmpty()) {
            item(key = "empty") { EmptyState(stringResource(R.string.drafts_empty)) }
            return@Page
        }
        item(key = "note", contentType = "note") {
            Txt(
                stringResource(R.string.drafts_note),
                Type.body,
                c.mutedForeground,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp).testTag("drafts-note"),
                maxLines = 6,
            )
        }
        items(model.drafts, key = { it.id }, contentType = { "draft" }) { d ->
            DraftRow(d, ui, onRestore = model.inbox?.let { inbox -> { onRestore(d.id, inbox) } }, onLetGo = { onLetGo(d.id) })
        }
    }
}

@Composable
private fun listName(l: DraftList?): String = when {
    l == null -> stringResource(R.string.trash_a_list)
    l.inbox -> stringResource(R.string.list_inbox)
    else -> l.name.ifEmpty { stringResource(R.string.untitled) }
}

/** "Ben deleted it for good", "Moved to Work, which you can't edit" (`draftFateText`). */
@Composable
private fun fateText(f: DraftFate): String {
    val name = f.by?.ifEmpty { stringResource(R.string.comment_someone) }
    val to = f.to?.let { listName(it) }
    return when {
        f.gone -> stringResource(R.string.drafts_gone)
        f.lost -> stringResource(R.string.ask_why_gone)
        !f.moved -> if (name != null) stringResource(R.string.drafts_deleted_by, name) else stringResource(R.string.drafts_deleted)
        to != null -> if (name != null) stringResource(R.string.drafts_moved_to_by, name, to) else stringResource(R.string.drafts_moved_to, to)
        else -> if (name != null) stringResource(R.string.drafts_moved_by, name) else stringResource(R.string.drafts_moved)
    }
}

/** A change's words (`draftChanges`). */
@Composable
private fun changeText(ch: DraftChange): String = when (ch.what) {
    "title" -> stringResource(R.string.history_renamed)
    "body" -> if (ch.text.isNotEmpty()) stringResource(R.string.drafts_body_added, ch.text) else stringResource(R.string.history_set_body)
    "checklist" -> pluralStringResource(R.plurals.drafts_checklist, ch.count, ch.count)
    "files" -> pluralStringResource(R.plurals.drafts_files, ch.count, ch.count)
    "completed" -> stringResource(R.string.history_completed)
    "reopened" -> stringResource(R.string.history_reopened)
    "dates" -> stringResource(R.string.history_set_due)
    "tags" -> stringResource(R.string.history_set_tags)
    "priority" -> stringResource(R.string.history_set_priority)
    "comments" -> pluralStringResource(R.plurals.drafts_comments, ch.count, ch.count)
    "subtasks" -> pluralStringResource(R.plurals.drafts_subtasks, ch.count, ch.count)
    "comment" -> stringResource(R.string.drafts_comment, ch.text)
    else -> stringResource(R.string.drafts_other)
}

/**
 * The draft a new draft's note shows ([Chrome.revealDraft], the web's `revealTask`): once the
 * drafts are read the page scrolls to it if it's out of sight, and it lights up.
 */
// @feature:tasks.unsaved-drafts
@Composable
private fun RevealDraft(ui: Chrome, model: DraftsModel?, listState: LazyListState) {
    val id = ui.revealDraft
    val motion = LocalMotion.current
    val now by rememberUpdatedState(model)
    LaunchedEffect(id, model == null) {
        if (id == null || model == null) return@LaunchedEffect
        val i = now?.drafts?.indexOfFirst { it.id == id } ?: -1
        if (i >= 0) {
            // After the page's header and the note.
            val at = i + 2
            withFrameNanos { }
            val info = listState.layoutInfo
            val seen = info.visibleItemsInfo.any { it.index == at && it.offset >= info.viewportStartOffset && it.offset + it.size <= info.viewportEndOffset - info.afterContentPadding }
            val to = -info.viewportSize.height / 5
            if (!seen) if (motion.reduced) listState.scrollToItem(at, to) else listState.animateScrollToItem(at, to)
            ui.flash = id to System.nanoTime()
        }
        ui.revealDraft = null
    }
}

@Composable
private fun DraftRow(d: DraftRowModel, ui: Chrome, onRestore: (() -> Unit)?, onLetGo: () -> Unit) {
    val c = LocalColors.current
    val motion = LocalMotion.current
    // Lit up when its note's Show brought it here, as a revealed task's row.
    val flashed by remember(ui, d.id) { derivedStateOf { ui.flash?.takeIf { it.first == d.id } } }
    val flash = remember(flashed) { Animatable(if (ui.freshFlash(flashed)) 1f else 0f) }
    LaunchedEffect(flash) {
        flashed?.let {
            ui.flashSeen = it.second
            // Without motion it's lit and then not, for as long.
            if (motion.reduced) {
                delay(EnsydoTokens.duration.flash.toLong())
                flash.snapTo(0f)
            }
            flash.animateTo(0f, motion.tween(EnsydoTokens.duration.flash, easing = Ease.CssEaseOut))
        }
    }
    val untitled = stringResource(R.string.untitled)
    val title = if (d.comment) stringResource(R.string.drafts_comment_on, d.title.ifEmpty { untitled }) else d.title.ifEmpty { untitled }
    val fate = fateText(d.fate)
    val where = if (d.own || d.fate.gone) fate else stringResource(R.string.trash_in_list, listName(d.list)) + " · " + fate
    val changed = stringResource(R.string.drafts_changed_at, momentText(d.day, d.time))
    val changes = d.changes.map { changeText(it) }.joinToString(" · ")
    Column(
        Modifier
            .fillMaxWidth()
            .drawBehind { if (flash.value > 0f) drawRect(c.rowLight(flash.value)) }
            .padding(horizontal = 16.dp, vertical = 10.dp)
            .testTag("draft-${d.id}"),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Txt(title, Type.rowTitle, c.foreground, Modifier.testTag("draft-title"), maxLines = 3)
        Txt(where, Type.body, c.mutedForeground, Modifier.testTag("draft-where"), maxLines = 3)
        Txt(changed, Type.body, c.mutedForeground, maxLines = atLarge())
        if (changes.isNotEmpty()) Txt(changes, Type.body, c.foreground, Modifier.testTag("draft-changes"), maxLines = atLarge(4, 2))
        FlowRow(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (onRestore != null) {
                Button(onClick = onRestore, modifier = Modifier.testTag("draft-restore-${d.id}")) { Text(stringResource(R.string.restore)) }
            }
            OutlinedButton(onClick = onLetGo, modifier = Modifier.testTag("draft-let-go-${d.id}")) { Text(stringResource(R.string.drafts_let_go)) }
        }
    }
}

/** Two drafts, for previews and the screenshot test. */
internal val sampleDrafts = DraftsModel(
    inbox = "inbox",
    drafts = listOf(
        DraftRowModel(
            "t1", false, "Plan the trip to Lisbon", DraftList(false, "Home"), DraftFate(false, "Ben", null),
            "2026-12-16", 0, true, "09:41",
            listOf(DraftChange("title"), DraftChange("body", text = "Book the flights"), DraftChange("checklist", 2)),
        ),
        DraftRowModel(
            "c1", true, "Quarterly report", DraftList(false, "Work"), DraftFate(true, null, DraftList(false, "Finance")),
            "2026-12-14", -2, true, "17:05",
            listOf(DraftChange("comment", text = "Numbers look good")),
        ),
    ),
)

@Preview(name = "Light", widthDp = 412, heightDp = 915, showBackground = true)
@Preview(name = "Dark", widthDp = 412, heightDp = 915, showBackground = true, uiMode = Configuration.UI_MODE_NIGHT_YES)
@Composable
private fun DraftsPreview() {
    EnsydoTheme {
        DraftsContent(ScreenState.Ready(sampleDrafts), remember { Chrome() }, rememberLazyListState(), { _, _ -> }, {})
    }
}
