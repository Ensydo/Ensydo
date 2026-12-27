package com.ensydo.nativeapp.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.CardFacts
import com.ensydo.nativeapp.CardChecklist
import com.ensydo.nativeapp.CardComments
import com.ensydo.nativeapp.Progress
import com.ensydo.nativeapp.CardAttachment
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.LinkedTask
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.NotYet
import com.ensydo.nativeapp.ui.Page
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.CalendarRange
import com.ensydo.nativeapp.ui.lucide.List
import com.ensydo.nativeapp.ui.lucide.Repeat
import com.ensydo.nativeapp.ui.dates.WhenModel
import org.json.JSONObject

/**
 * A top-level screen that isn't built yet: its page and [NotYet]. A screen's worker replaces its
 * branch in [com.ensydo.nativeapp.ui.Destination] with the real screen (AGENTS.md, "How to build
 * a screen").
 */
@Composable
fun StubScreen(route: Route, ui: Chrome) {
    val c = LocalColors.current
    val head = when (route) {
        Route.Routines -> PageHead(stringResource(R.string.view_habits), LucidePaths.Repeat, c.foreground)
        else -> PageHead("", LucidePaths.List, c.foreground)
    }
    Page(head, ui, rememberLazyListState(), Modifier.testTag(route.tag), more = false) {
        item(key = "not-yet") { NotYet() }
    }
}

/** What the card stub shows of the core's task card (crates/ensydo-core/src/screens/task.rs `TaskCard`). */
@Immutable
data class CardModel(
    val title: String,
    val body: String,
    val linked: List<LinkedTask> = emptyList(),
    val facts: CardFacts = CardFacts(),
    /** Its dates, for the When chip and picker. */
    val dates: WhenModel? = null,
    /** Its subtasks, open ones first, and how many of them are done. */
    val subtasks: List<TaskRow> = emptyList(),
    val subtaskProgress: Progress? = null,
    /** Its checklist: the lines, whether it's on, and whether it can be. */
    val checklist: CardChecklist = CardChecklist(),
    /** Its files, oldest first. */
    val attachments: List<CardAttachment> = emptyList(),
    /** Its comments, and up to when they're read once shown. */
    val comments: CardComments = CardComments(),
    /** Its section's name; null: in none, or pinned. */
    val section: String? = null,
    /** The user follows it (its comments and completion are told). */
    val following: Boolean = false,
    /** Its list is shared with the user to look at only. */
    val viewOnly: Boolean = false,
    /** Its section's ID; null: in none, or pinned. */
    val sectionId: String? = null,
) {
    /** Task [id] as this card knows it (the one it's under, or one it links to), so that it opens as a card too; null: neither. */
    fun known(id: String): TaskRow? =
        facts.parent?.takeIf { it.id == id }?.let { TaskRow(id, it.title, it.done, it.listId) }
            ?: linked.firstOrNull { it.id == id }?.let { TaskRow(id, it.title, it.done, it.listId) }

    companion object {
        /** The core's task card. */
        fun parse(json: JSONObject) = CardModel(
            json.getJSONObject("row").getString("title"),
            json.optString("body"),
            json.optJSONArray("linked")?.let { a ->
                List(a.length()) { i ->
                    a.getJSONObject(i).let {
                        LinkedTask(it.getString("code"), it.getString("id"), it.getString("title"), it.getBoolean("done"), it.optString("listId").ifEmpty { null })
                    }
                }
            } ?: emptyList(),
            CardFacts.parse(json),
            WhenModel.parse(json),
            json.optJSONArray("subtasks")?.let { a -> List(a.length()) { TaskRow.parse(a.getJSONObject(it)) } } ?: emptyList(),
            json.optJSONObject("subtaskProgress")?.let { Progress(it.optInt("done"), it.optInt("total")) },
            CardChecklist.parse(json),
            CardAttachment.parseAll(json),
            CardComments.parse(json),
            json.optJSONObject("section")?.optString("name"),
            json.optBoolean("following"),
            json.optBoolean("viewOnly"),
            json.optJSONObject("section")?.optString("id"),
        )
    }
}

/** The card route's view model: the core's `{"screen":"task","id":…}`. */
class CardViewModel(screens: ScreenSource, route: Route.Card) : ScreenViewModel<CardModel>(screens, route.coreKey) {
    override fun parse(json: JSONObject) = CardModel.parse(json)
}

/**
 * A task's card as a full screen: the stub the notes editor (AhwwSInz) builds on. Title and the
 * notes as plain text, read-only, from the core's task card; back closes it (PageStack).
 */
@Composable
fun CardScreen(vm: CardViewModel) {
    val c = LocalColors.current
    val state by vm.state.collectAsState()
    val status = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    Column(
        Modifier
            .fillMaxSize()
            .background(c.background)
            .padding(start = 20.dp, end = 20.dp, top = status + 16.dp)
            .testTag(Route.Card("").tag),
    ) {
        when (val s = state) {
            is ScreenState.Ready -> {
                Txt(s.model.title, Type.title, c.foreground, Modifier.testTag("card-title"), maxLines = 3)
                if (s.model.body.isNotEmpty()) Txt(s.model.body, Type.body, c.mutedForeground, Modifier.padding(top = 12.dp), maxLines = 40)
            }
            ScreenState.Loading, ScreenState.Missing, ScreenState.Failed -> Unit
        }
    }
}
