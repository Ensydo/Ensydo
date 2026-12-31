package com.ensydo.nativeapp.screens.view

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.rememberChipTaps
import com.ensydo.nativeapp.screens.list.rememberPageFilter
import com.ensydo.nativeapp.screens.smart.SmartViewCard
import com.ensydo.nativeapp.screens.tickAtDayEnd
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.HeaderMenu
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.lucide.NotebookText

/** The Notes view's head: its name by its icon in the web's colour (`VIEW_COLOURS.notes`), and what it is. */
// @feature:notes.view
@Composable
fun notesHead(): PageHead = PageHead(stringResource(R.string.view_notes), LucidePaths.NotebookText, LocalColors.current.view("notes"), subtitle = stringResource(R.string.view_notes_subtitle))

/**
 * The Notes view (the web's `notes` view): every open note of every list, grouped and sorted by
 * View options (by when they changed at first; by list, tag or none once chosen), kept on this
 * device. A note opens in its card ([onOpenTask]). When the oldest of This week turns a week old,
 * the core is ticked, so it moves to Earlier.
 */
// @feature:notes.view
@Composable
fun NotesViewScreen(vm: ViewPageViewModel, screens: ScreenSource, tag: String, ui: Chrome, onOpenTask: (TaskRow) -> Unit, onCheck: (TaskRow, Boolean) -> Unit) {
    val state by vm.state.collectAsState()
    LaunchedEffect(vm) { tickAtDayEnd(screens, snapshotFlow { (vm.state.value as? ScreenState.Ready)?.model?.nextChangeAt }) }
    // @feature:views.page-filter
    val pageFilter = rememberPageFilter(ui, vm.look, vm::setQuery, slow = (state as? ScreenState.Ready)?.model?.windowed == true)
    // @feature:tags.filter
    val chips = rememberChipTaps(vm.look, vm::cycleDone, vm::resetFilter, vm::setFilter, vm::allTags)
    Box(Modifier.fillMaxSize()) {
        ViewPageContent(
            state, notesHead(), stringResource(R.string.empty_notes_view), tag, ui, rememberLazyListState(), onOpenTask, onCheck, vm::window,
            onView = { ui.headerMenu = HeaderMenu.View },
            chips = chips,
            pageFilter = pageFilter,
            folded = vm.folds.folded.collectAsState().value,
            onToggleFold = vm.folds::toggle,
        )
        // @feature:views.options
        SmartViewCard(ui, (state as? ScreenState.Ready)?.model?.options, vm::setView)
    }
}
