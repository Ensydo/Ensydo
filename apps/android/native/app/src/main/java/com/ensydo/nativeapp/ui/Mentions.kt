package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.rememberCoreScreen
import com.ensydo.nativeapp.ui.lucide.Circle
import com.ensydo.nativeapp.ui.lucide.CircleCheck
import com.ensydo.nativeapp.ui.lucide.StickyNote

/** What links to task [task] (the web's MentionedIn.svelte), a page of its ⋯ menu; a row opens that task. */
// @feature:tasks.mentioned-in
fun mentionsPage(screens: ScreenSource, task: String): SheetPageBody = { nav ->
    val model by rememberCoreScreen(screens, MentionsModel.key(task), "mentions", MentionsModel::parse)
    SheetHead(stringResource(R.string.mentioned_in), onBack = nav.back, tag = "mentions-page")
    val c = LocalColors.current
    // (When the last one goes, so does its entry, and the sheet goes back from here.)
    val rows = model?.tasks
    LazyColumn(
        Modifier.fillMaxWidth().heightIn(max = MENTIONS).testTag("mentions"),
        contentPadding = PaddingValues(start = 12.dp, end = 12.dp, bottom = 16.dp),
        verticalArrangement = Arrangement.spacedBy(PICK_GAP),
    ) {
        itemsIndexed(rows.orEmpty(), key = { _, t -> t.id }) { i, t ->
            val icon = if (t.note) LucidePaths.StickyNote else if (t.done) LucidePaths.CircleCheck else LucidePaths.Circle
            val done = if (t.done && !t.note) stringResource(R.string.search_done) else null
            PickRowView(
                PickRow(
                    "mention",
                    t.title.ifBlank { stringResource(R.string.untitled) },
                    note = t.listName,
                    icon = { Ico(icon, c.mutedForeground, 20.dp, description = done) },
                ) { nav.openTask(t.id) },
                joinedShape(i, rows.orEmpty().size),
            )
        }
    }
}

/** What the page shows before it scrolls. */
private val MENTIONS = 420.dp
