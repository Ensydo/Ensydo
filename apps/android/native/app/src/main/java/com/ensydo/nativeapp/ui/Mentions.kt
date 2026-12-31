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
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.rememberCoreScreen

/** What links to task [task] (the web's MentionedIn.svelte), a page of its ⋯ menu; a row opens that task. */
// @feature:tasks.mentioned-in
fun mentionsPage(screens: ScreenSource, task: String): SheetPageBody = { nav ->
    val model by rememberCoreScreen(screens, MentionsModel.key(task), "mentions", MentionsModel::parse)
    SheetHead(stringResource(R.string.mentioned_in), onBack = nav.back, tag = "mentions-page")
    // (When the last one goes, so does its entry, and the sheet goes back from here.)
    val rows = model?.tasks
    LazyColumn(
        Modifier.fillMaxWidth().heightIn(max = MENTIONS).testTag("mentions"),
        contentPadding = PaddingValues(start = 12.dp, end = 12.dp, bottom = 16.dp),
        verticalArrangement = Arrangement.spacedBy(PICK_GAP),
    ) {
        itemsIndexed(rows.orEmpty(), key = { _, t -> t.id }) { i, t ->
            val kind = if (t.note) stringResource(R.string.note) else if (t.done) stringResource(R.string.search_done) else null
            val said = if (kind == null) Modifier else Modifier.semantics { contentDescription = kind }
            PickRowView(
                PickRow(
                    "mention",
                    t.title.ifBlank { stringResource(R.string.untitled) },
                    note = t.listName,
                    icon = { if (t.note) NoteMark(priority = 0, said) else TaskBox(filled = t.done, priority = 0, modifier = said) },
                ) { nav.openTask(t.id) },
                joinedShape(i, rows.orEmpty().size),
            )
        }
    }
}

/** What the page shows before it scrolls. */
private val MENTIONS = 420.dp
