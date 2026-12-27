package com.ensydo.nativeapp.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.core.BrowseModel
import com.ensydo.nativeapp.screens.CardModel
import com.ensydo.nativeapp.screens.selection.BatchEvents
import com.ensydo.nativeapp.ui.dates.WhenEdit
import com.ensydo.nativeapp.ui.dates.whenPages

/**
 * What the sub-menus of the open card's ⋯ show and write: its [task]'s own, or a new task's
 * [picks]. [list] is where it is (or goes), [assigns] whether its people can be given it there, and
 * [onMove] takes it to another place (a new task goes where quick add puts it: no Move to).
 */
@Composable
internal fun taskPages(
    vm: AppViewModel,
    task: TaskRow?,
    picks: DraftPicks?,
    card: CardModel?,
    list: String?,
    lists: BrowseModel?,
    assigns: Boolean,
    onMove: (list: String, section: String?) -> Unit,
): CardPages {
    val shown = card ?: picks?.card
    val facts = shown?.facts
    val dates = shown?.dates
    val section = shown?.sectionId
    val move by rememberUpdatedState(onMove)
    val id = task?.id
    return remember(vm, id, picks, list, lists, assigns, facts, dates, section) {
        val ids = listOfNotNull(id)
        CardPages(
            tags = if (id != null) {
                tagsPage(vm.screens, ids, { tag, add -> BatchEvents.tag(vm.screens, ids, tag, add) })
            } else {
                picks?.let { tagsPage(vm.screens, emptyList(), it::tag, draft = facts?.tags.orEmpty()) }
            },
            assignee = if (!assigns || list == null) {
                null
            } else {
                assigneePage(vm.screens, list, facts?.assignee?.id, { who -> if (id != null) BatchEvents.assign(vm.screens, ids, who) else picks?.assign(who) })
            },
            dates = dates?.let { m ->
                { first -> whenPages(m, first, { edit: WhenEdit -> if (id != null) vm.editWhen(id, edit) else picks?.editWhen(edit) }, vm::readWhen, vm::reminderOther) }
            },
            move = if (id == null || lists == null) {
                null
            } else {
                { save ->
                    movePage(lists, list, section, facts?.pinned == true) { to, into ->
                        save()
                        move(to, into)
                    }
                }
            },
        )
    }
}
