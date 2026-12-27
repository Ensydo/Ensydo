package com.ensydo.nativeapp.screens.history

import android.content.res.Configuration
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AssistChip
import androidx.compose.material3.AssistChipDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.CardAssignee
import com.ensydo.nativeapp.DateFact
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.RowMark
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.Chip
import com.ensydo.nativeapp.screens.list.ChipIcon
import com.ensydo.nativeapp.screens.search.Ago
import com.ensydo.nativeapp.screens.search.HitMark
import com.ensydo.nativeapp.screens.updates.FeedActions
import com.ensydo.nativeapp.screens.updates.FeedCard
import com.ensydo.nativeapp.screens.updates.FeedLine
import com.ensydo.nativeapp.screens.updates.LineWhen
import com.ensydo.nativeapp.screens.updates.Said
import com.ensydo.nativeapp.screens.updates.feedCards
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EmptyState
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.ListMark
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.screens.list.EndsOnly
import com.ensydo.nativeapp.ui.Page
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.PersonAvatar
import com.ensydo.nativeapp.ui.PressBox
import com.ensydo.nativeapp.ui.SearchField
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.filterChipBorder
import com.ensydo.nativeapp.ui.lucide.Activity
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.List
import com.ensydo.nativeapp.ui.lucide.MapPin
import com.ensydo.nativeapp.ui.lucide.Sofa
import com.ensydo.nativeapp.ui.lucide.UserRound
import com.ensydo.nativeapp.ui.lucide.X
import com.ensydo.nativeapp.ui.menuItemColors
import com.ensydo.nativeapp.ui.tokens.Radii

/** What Activity's taps do: the feed's ([FeedActions]) and the filters'. */
class ActivityActions(
    val feed: FeedActions = FeedActions(),
    val onPerson: (String) -> Unit = {},
    val onList: (String) -> Unit = {},
    val onKind: (ActivityKind) -> Unit = {},
    /** "All" in a chip's menu: that filter's choices let go. */
    val onAll: (ActivityFilter) -> Unit = {},
    val onQuery: (String) -> Unit = {},
    val onClear: () -> Unit = {},
    /** "Show more". */
    val onMore: () -> Unit = {},
)

/** One of Activity's chips. */
enum class ActivityFilter { People, Lists, Kinds }

/** Activity, from its view model: the screen's state in, taps out. */
@Composable
fun ActivityScreen(vm: ActivityViewModel, ui: Chrome, actions: ActivityActions) {
    val state by vm.state.collectAsState()
    val filters by vm.filters.collectAsState()
    ActivityContent(state, filters.query, ui, rememberLazyListState(), actions)
}

/**
 * Activity (ActivityView.svelte): what happened in the user's lists, by them and the people they
 * share with, newest first, as cards per task and day ([feedCards]). On top the search field
 * (a task's title) and a chip per filter (people, lists, what happened), each opening its choices,
 * several at a time; Clear filters while any is on. Stateless, so previews and the screenshot
 * test draw it from a fixed model; [query] is the field's words as typed.
 */
// @feature:history.activity
@Composable
fun ActivityContent(state: ScreenState<ActivityModel>, query: String, ui: Chrome, listState: LazyListState, actions: ActivityActions) {
    val c = LocalColors.current
    val head = PageHead(stringResource(R.string.history_tab), LucidePaths.Activity, c.mutedForeground)
    // @feature:views.jump-menu
    Page(head, ui, listState, Modifier.testTag(Route.Activity.tag), more = false, jump = EndsOnly) {
        val model = (state as? ScreenState.Ready)?.model ?: return@Page
        if (model.any) {
            item(key = "filters", contentType = "filters") { Filters(model, query, actions) }
        }
        feedCards(model.cards, seenAt = null, fresh = false, ui = ui, actions = actions.feed)
        if (model.more) {
            item(key = "more", contentType = "more") {
                PressBox(
                    onClick = actions.onMore,
                    shape = RoundedCornerShape(Radii.radiusMd),
                    modifier = Modifier.padding(horizontal = 8.dp).testTag("history-more"),
                ) {
                    Txt(stringResource(R.string.history_show_more), Type.bodyMedium, c.primaryText, Modifier.padding(horizontal = 8.dp, vertical = 8.dp))
                }
            }
        }
        when (model.empty) {
            "filtered" -> item(key = "empty") { EmptyState(stringResource(R.string.history_empty_filtered)) }
            "nothing" -> item(key = "empty") { EmptyState(stringResource(R.string.history_empty)) }
        }
    }
}

/** The search field and the chips (`history-filters`). */
@Composable
private fun Filters(model: ActivityModel, query: String, actions: ActivityActions) {
    Column(Modifier.fillMaxWidth().padding(top = 4.dp, bottom = 8.dp).testTag("history-filters")) {
        SearchField(query, actions.onQuery, stringResource(R.string.history_search), "history-search", Modifier.padding(horizontal = 16.dp))
        Row(
            Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = 12.dp, vertical = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (model.filtering) {
                // (It does something, so it isn't a filter's chip, which TalkBack says is on or off.)
                AssistChip(
                    onClick = actions.onClear,
                    label = { Txt(stringResource(R.string.history_clear), Type.body, LocalColors.current.mutedForeground) },
                    leadingIcon = { ChipIcon(LucidePaths.X, false) },
                    shape = CircleShape,
                    colors = AssistChipDefaults.assistChipColors(containerColor = Color.Transparent),
                    border = filterChipBorder(false),
                    modifier = Modifier.heightIn(min = 32.dp).testTag("history-clear"),
                )
            }
            if (model.people.isNotEmpty()) {
                val you = stringResource(R.string.comment_you)
                val someone = stringResource(R.string.comment_someone)
                val name = { p: PersonChoice -> if (p.person.you) you else p.person.name.ifEmpty { someone } }
                ChipMenu(
                    stringResource(R.string.history_people),
                    LucidePaths.UserRound,
                    model.people.map { p -> Choice(p.person.id, name(p), p.chosen) { PersonAvatar(p.person, 18.dp) } },
                    "history-people",
                    onPick = actions.onPerson,
                    onAll = { actions.onAll(ActivityFilter.People) },
                )
            }
            if (model.lists.isNotEmpty()) {
                val inbox = stringResource(R.string.list_inbox)
                val untitled = stringResource(R.string.untitled)
                val personal = stringResource(R.string.area_default)
                val sharedWithYou = stringResource(R.string.area_shared_with_you)
                ChipMenu(
                    stringResource(R.string.history_lists),
                    LucidePaths.List,
                    model.lists.map { l ->
                        val label = when (l.`is`) {
                            ListIs.Inbox -> inbox
                            ListIs.Personal -> personal
                            ListIs.SharedWithYou -> sharedWithYou
                            ListIs.List, ListIs.Area -> l.name.ifEmpty { untitled }
                        }
                        Choice(l.id, label, l.chosen, l.depth) {
                            val m = l.mark
                            if (m != null) ListMark(m.inbox, m.color, m.glyph, size = 16.dp)
                        }
                    },
                    "history-lists",
                    onPick = actions.onList,
                    onAll = { actions.onAll(ActivityFilter.Lists) },
                )
            }
            ChipMenu(
                stringResource(R.string.history_kinds),
                LucidePaths.Activity,
                model.kinds.map { k -> Choice(k.kind.wire, stringResource(kindLabel(k.kind)), k.chosen) },
                "history-kinds",
                onPick = { id -> ActivityKind.of(id)?.let(actions.onKind) },
                onAll = { actions.onAll(ActivityFilter.Kinds) },
            )
        }
    }
}

/** A choice in a chip's menu: [depth] 1 under its area. */
private class Choice(val id: String, val label: String, val chosen: Boolean, val depth: Int = 0, val icon: (@Composable () -> Unit)? = null)

/**
 * One filter as one chip (FilterChipMenu.svelte): its name until something is chosen, then the
 * first chosen ("Ana +2"). It opens its choices as a menu that stays open, several at a time,
 * "All" on top to let them all go.
 */
@Composable
private fun ChipMenu(label: String, icon: List<String>, choices: List<Choice>, tag: String, onPick: (String) -> Unit, onAll: () -> Unit) {
    var open by rememberSaveable { mutableStateOf(false) }
    val chosen = choices.filter { it.chosen }
    val first = chosen.firstOrNull()
    Box {
        Chip(
            first?.let { if (chosen.size > 1) "${it.label} +${chosen.size - 1}" else it.label } ?: label,
            first != null,
            tag,
            { open = true },
            menu = true,
            icon = { ChipIcon(icon, first != null) },
        )
        DropdownMenu(expanded = open, onDismissRequest = { open = false }, shape = RoundedCornerShape(Radii.radiusXl), modifier = Modifier.testTag("$tag-menu")) {
            MenuChoice(stringResource(R.string.filter_all), first == null, "$tag-all", onAll)
            for (choice in choices) {
                MenuChoice(choice.label, choice.chosen, "$tag-${choice.id}", { onPick(choice.id) }, choice.depth, choice.icon)
            }
        }
    }
}

@Composable
private fun MenuChoice(label: String, on: Boolean, tag: String, onClick: () -> Unit, depth: Int = 0, icon: (@Composable () -> Unit)? = null) {
    val c = LocalColors.current
    DropdownMenuItem(
        text = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (depth > 0) Spacer(Modifier.size((16 * depth).dp))
                Text(label, maxLines = atLarge(2))
            }
        },
        leadingIcon = icon?.let { { Box(Modifier.size(18.dp), contentAlignment = Alignment.Center) { it() } } },
        trailingIcon = { if (on) Ico(LucidePaths.Check, c.foreground, 18.dp) else Spacer(Modifier.size(18.dp)) },
        onClick = onClick,
        colors = menuItemColors(),
        modifier = Modifier.semantics { if (on) selected = true }.testTag(tag),
    )
}

private fun kindLabel(k: ActivityKind): Int = when (k) {
    ActivityKind.Created -> R.string.history_kind_created
    ActivityKind.Completed -> R.string.history_kind_completed
    ActivityKind.Edited -> R.string.history_kind_edited
    ActivityKind.Assigned -> R.string.history_kind_assigned
    ActivityKind.Moved -> R.string.history_kind_moved
    ActivityKind.Deleted -> R.string.history_kind_deleted
    ActivityKind.Comment -> R.string.history_kind_comment
}

@Preview(widthDp = 412, heightDp = 900)
@Preview(widthDp = 412, heightDp = 900, uiMode = Configuration.UI_MODE_NIGHT_YES)
@Composable
private fun ActivityPreview() {
    EnsydoTheme {
        ActivityContent(ScreenState.Ready(sampleActivity), "", remember { Chrome() }, rememberLazyListState(), ActivityActions())
    }
}

/** Activity with people, lists and a day of changes, for previews and the screenshot test. */
internal val sampleActivity: ActivityModel by lazy {
    val me = CardAssignee("u1", "Chris", true, "amber", "C")
    val ana = CardAssignee("u2", "Ana Lima", false, "violet", "AL")
    val today = DateFact("2026-12-15", null, 0, "today")
    val yesterday = DateFact("2026-12-14", null, -1, "yesterday")
    val home = RowMark(ListGlyph.Lucide(LucidePaths.Sofa), "teal", false)
    fun task(id: String, title: String, done: Boolean = false) =
        TaskRow(id, title, done, listId = "l1", listName = "Home", listMark = home)
    fun line(key: String, by: CardAssignee?, says: List<Said>, ago: Ago?, time: String, today: Boolean = true) =
        FeedLine(key, says.first().said, by, false, says, null, false, null, LineWhen(ago, today, time), says.sumOf { it.count })
    ActivityModel(
        any = true,
        people = listOf(PersonChoice(me, false), PersonChoice(ana, false)),
        lists = listOf(
            ListChoice("l1", ListIs.List, "Home", 0, HitMark(ListGlyph.Lucide(LucidePaths.Sofa), "teal", false), false),
            ListChoice("l2", ListIs.List, "Trip to Lisbon", 0, HitMark(ListGlyph.Lucide(LucidePaths.MapPin), "sky", false), false),
        ),
        kinds = ActivityKind.entries.map { KindChoice(it, false) },
        filtering = false,
        cards = listOf(
            FeedCard(
                "c1", "t1", today, true, task("t1", "Paint the garden fence", done = true), null, null, false,
                listOf(
                    line("e1", ana, listOf(Said("completed")), Ago(12, Ago.Unit.Minute), "11:48"),
                    line("e2", me, listOf(Said("setDue"), Said("setTags", count = 2)), Ago(2, Ago.Unit.Hour), "10:00"),
                ),
                0, 0,
            ),
            FeedCard(
                "c2", "t2", yesterday, true, task("t2", "Book the plumber"), null, null, false,
                listOf(line("e3", me, listOf(Said("created")), null, "17:02", today = false)),
                0, 0,
            ),
        ),
        more = false,
        empty = null,
    )
}
