package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.runtime.Immutable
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
import org.json.JSONObject

/** A task or note that links to the one asked about. */
@Immutable
data class Mention(val id: String, val title: String, val note: Boolean, val done: Boolean, val listName: String)

/** What links to a task (the core's `mentions` screen, screens/mentions.rs), in its order. */
@Immutable
data class MentionsModel(val tasks: List<Mention>) {
    companion object {
        fun key(task: String): String = JSONObject().put("screen", "mentions").put("task", task).toString()

        fun parse(json: JSONObject): MentionsModel {
            val tasks = json.getJSONArray("tasks")
            return MentionsModel(
                List(tasks.length()) { i ->
                    val t = tasks.getJSONObject(i)
                    Mention(t.getString("id"), t.getString("title"), t.getBoolean("note"), t.getBoolean("done"), t.getString("listName"))
                },
            )
        }
    }
}

/** What links to task [task] (the web's MentionedIn.svelte), a page of its ⋯ menu; a row opens that task. */
// @feature:tasks.mentioned-in
fun mentionsPage(screens: ScreenSource, task: String): SheetPageBody = { nav ->
    val model by rememberCoreScreen(screens, MentionsModel.key(task), "mentions", MentionsModel::parse)
    SheetHead(stringResource(R.string.mentioned_in), onBack = nav.back, tag = "mentions-page")
    val c = LocalColors.current
    val rows = model?.tasks
    if (rows != null && rows.isEmpty()) {
        // (The last one went while this was open.)
        Txt(stringResource(R.string.mentioned_in_none), Type.body, c.mutedForeground, Modifier.padding(horizontal = 28.dp, vertical = 14.dp), maxLines = Int.MAX_VALUE)
    } else {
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
}

/** What the page shows before it scrolls. */
private val MENTIONS = 420.dp
