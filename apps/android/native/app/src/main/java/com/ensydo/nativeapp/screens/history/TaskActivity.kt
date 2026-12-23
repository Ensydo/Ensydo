package com.ensydo.nativeapp.screens.history

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.rememberCoreScreen
import com.ensydo.nativeapp.screens.updates.DayHeading
import com.ensydo.nativeapp.screens.updates.LineView
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.PressBox
import com.ensydo.nativeapp.ui.SheetTitle
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.tokens.Radii
import org.json.JSONObject

/** A task's own Activity: the core's `activity` screen for that one task (`ScreenKey::Activity`'s `task`). */
internal fun taskActivityKey(task: String, limit: Int): String {
    val key = JSONObject().put("screen", "activity").put("task", task)
    if (limit > 0) key.put("limit", limit)
    return key.toString()
}

/**
 * A task's history (the web's TaskActivity.svelte, from its ⋯ menu): what happened to it, by
 * whom and when, newest first under each day, without its comments (the card shows those). The
 * core's screen is watched only while the sheet shows.
 */
// @feature:tasks.activity
@Composable
fun TaskActivitySheet(screens: ScreenSource, task: String, visible: Boolean, onDismiss: () -> Unit) {
    EnsydoSheet(visible = visible, onDismiss = onDismiss, half = true) {
        var limit by remember(task) { mutableIntStateOf(0) }
        val model by rememberCoreScreen(screens, taskActivityKey(task, limit), "activity", ActivityModel::parse)
        TaskActivityContent(model) { limit = maxOf(limit, ActivityViewModel.STEP) + ActivityViewModel.STEP }
    }
}

/** The sheet's inside, from a fixed model (previews, the screenshot test); null: not there yet. */
@Composable
fun TaskActivityContent(model: ActivityModel?, onMore: () -> Unit) {
    val c = LocalColors.current
    SheetTitle(stringResource(R.string.history_tab))
    LazyColumn(Modifier.fillMaxWidth().testTag("task-activity")) {
        val cards = model?.cards.orEmpty()
        cards.forEachIndexed { i, card ->
            if (card.firstOfDay) {
                item(key = "day:" + card.key, contentType = "day") {
                    Box(Modifier.padding(start = 4.dp, end = 4.dp)) { DayHeading(card, top = i > 0) }
                }
            }
            items(card.lines, key = { card.key + "/" + it.key }, contentType = { "line" }) { line ->
                Box(Modifier.padding(start = 20.dp, end = 20.dp, bottom = 12.dp)) { LineView(line, fresh = false) }
            }
        }
        if (model?.more == true) {
            item(key = "more", contentType = "more") {
                PressBox(
                    onClick = onMore,
                    shape = RoundedCornerShape(Radii.radiusMd),
                    modifier = Modifier.padding(horizontal = 12.dp).testTag("history-more"),
                ) {
                    Txt(stringResource(R.string.history_show_more), Type.bodyMedium, c.primaryText, Modifier.padding(horizontal = 8.dp, vertical = 8.dp))
                }
            }
        }
        if (model?.empty != null) {
            item(key = "empty") {
                Txt(
                    stringResource(R.string.history_task_empty),
                    Type.body,
                    c.mutedForeground,
                    Modifier.padding(horizontal = 20.dp, vertical = 8.dp).testTag("task-activity-empty"),
                    maxLines = 3,
                )
            }
        }
        item(key = "end") { Spacer(Modifier.size(8.dp)) }
    }
}
