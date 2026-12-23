package com.ensydo.nativeapp.screens.list

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import com.ensydo.nativeapp.ui.LocalMotion

/**
 * The section whose name is being typed in its heading (a new one from + held's Section, at the
 * list's end, or a Rename) scrolled into sight, once: it may come with the core's next model.
 * [inset] is how much of the list's top the header covers. (A board's columns scroll themselves.)
 */
// @feature:sections.manage
@Composable
internal fun SectionInSight(model: ListModel?, folded: Set<String>, menus: SectionMenus?, listState: LazyListState, inset: Int) {
    val renaming = menus?.renaming
    val motion = LocalMotion.current
    val insetNow by rememberUpdatedState(inset)
    var shownFor by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(renaming, model, folded) {
        if (renaming == null || model == null || model.board || shownFor == renaming) return@LaunchedEffect
        val at = headingIndex(model, folded, "sec:$renaming") ?: return@LaunchedEffect
        shownFor = renaming
        if (listState.layoutInfo.visibleItemsInfo.any { it.index == at }) return@LaunchedEffect
        if (motion.reduced) listState.scrollToItem(at, -insetNow) else listState.animateScrollToItem(at, -insetNow)
    }
}
