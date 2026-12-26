package com.ensydo.nativeapp.screens.list

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import com.ensydo.nativeapp.ui.LocalRowFold
import com.ensydo.nativeapp.ui.RowFold

/** What a tap on a row's subtask count does with the task's id ([ListViewModel.toggleSubtasks]); none: the count doesn't fold. */
// @feature:tasks.subtask-fold
val LocalFoldSubtasks = staticCompositionLocalOf<((String) -> Unit)?> { null }

/** [content] (the row of [row]) with its subtasks' fold, where it has subtasks and the page folds them (SubtaskRows.svelte). */
@Composable
internal fun FoldsOf(row: PartRow, content: @Composable () -> Unit) {
    val toggle = LocalFoldSubtasks.current
    val folded = row.fold
    if (toggle == null || folded == null) return content()
    val id = row.task.id
    val fold = remember(id, folded, toggle) { RowFold(folded) { toggle(id) } }
    CompositionLocalProvider(LocalRowFold provides fold, content = content)
}

/** The folded tasks' ids as kept ([ListStore.foldedSubtasks], a JSON array as the web keeps it); none when unset or unreadable. */
internal fun subtaskFolds(kept: String?): List<String> {
    val a = kept?.let { runCatching { org.json.JSONArray(it) }.getOrNull() } ?: return emptyList()
    return (0 until a.length()).mapNotNull { a.optString(it).takeIf(String::isNotEmpty) }.distinct()
}
