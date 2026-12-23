package com.ensydo.nativeapp.screens.onboarding

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.CircleCheck

/**
 * An empty view in words (the web's EmptyState): the text's first sentence as its heading (no
 * full stop; a question keeps its mark), the rest as a muted line under it, then what to start
 * with. No picture. [success]: the heading green with a tick (Today's All done).
 */
@Composable
fun EmptyWords(text: String, tag: String, modifier: Modifier = Modifier, success: Boolean = false, content: @Composable ColumnScope.() -> Unit = {}) {
    val c = LocalColors.current
    val (head, more) = emptySplit(text)
    Column(
        modifier.fillMaxWidth().padding(top = 80.dp, bottom = 32.dp, start = 24.dp, end = 24.dp).testTag(tag),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (success) Ico(LucidePaths.CircleCheck, c.success, size = 32.dp)
        Txt(head, Type.rowSemibold, if (success) c.success else c.foreground, maxLines = 2, align = TextAlign.Center)
        if (more.isNotEmpty()) Txt(more, Type.body, c.mutedForeground, maxLines = 3, align = TextAlign.Center)
        content()
    }
}

/** The web's split: the first sentence (its full stop dropped) and the rest. */
internal fun emptySplit(text: String): Pair<String, String> {
    val at = Regex("(?<=[.!?]) ").find(text)?.range?.first
    val first = if (at == null) text else text.substring(0, at)
    val rest = if (at == null) "" else text.substring(at + 1)
    return first.removeSuffix(".") to rest
}

/**
 * A list without tasks (the web's EmptyList at phone width): the Inbox asks what's up next, any
 * other list says it has nothing yet (a notebook: no notes), and a line says where the + is.
 */
// @feature:onboarding.empty-states
@Composable
fun ListEmpty(inbox: Boolean, notebook: Boolean = false) {
    // A notebook (notes.notebook): no notes yet, + adds one.
    val words = when {
        inbox -> R.string.empty_list_inbox
        notebook -> R.string.empty_notes
        else -> R.string.empty_list
    }
    EmptyWords(stringResource(words), "empty-list") {
        Txt(
            stringResource(if (notebook) R.string.empty_plus_note else R.string.empty_plus_any),
            Type.body,
            LocalColors.current.mutedForeground,
            Modifier.testTag("empty-plus"),
            maxLines = 3,
            align = TextAlign.Center,
        )
    }
}

/**
 * An empty Today (the web's SmartEmpty): all done when something was ticked off today, in green;
 * else nothing planned, with New task, which opens a new task as the + does.
 */
// @feature:onboarding.empty-states
@Composable
fun TodayEmpty(allDone: Boolean, onNewTask: () -> Unit) {
    if (allDone) {
        EmptyWords(stringResource(R.string.empty_today_done), "empty-today-done", success = true)
        return
    }
    EmptyWords(stringResource(R.string.empty_today), "empty-view") {
        Box(Modifier.widthIn(max = 288.dp).fillMaxWidth()) {
            PrimaryButton(stringResource(R.string.new_task), "empty-new-task", onClick = onNewTask)
        }
    }
}

@Preview(widthDp = 412)
@Composable
private fun EmptyPreview() {
    EnsydoTheme { Column { ListEmpty(inbox = true); TodayEmpty(allDone = false) {}; TodayEmpty(allDone = true) {} } }
}
