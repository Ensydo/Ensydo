package com.ensydo.nativeapp.screens.settings

import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.PILL_HEIGHT
import androidx.compose.runtime.snapshotFlow
import kotlinx.coroutines.flow.firstOrNull
import kotlinx.coroutines.flow.take

/**
 * The item of its page that holds a setting searching Settings finds (the core's `search`, by its
 * label's message name), for [ScrollToSetting]; `null`: the page's top shows it, or this app has
 * no such row yet.
 */
internal fun settingItem(label: String): String? = when (label) {
    "settings_theme" -> "theme"
    "settings_background" -> "background"
    "settings_density", "settings_text_size", "settings_animations" -> "layout"
    "settings_counts", "settings_progress", "settings_notes_view" -> "sidebar"
    "settings_swipe_right", "settings_swipe_left" -> "gestures"
    "settings_detail_actions" -> "detail-actions"
    "default_reminder", "nudge_setting" -> "reminders"
    "settings_activity" -> "activity"
    "settings_backup" -> "backup"
    "settings_export" -> "export"
    "local_delete_group" -> "local-delete"
    "settings_get_apps" -> "about-links"
    else -> null
}

/**
 * Brings the item [key] of a Settings page into view once it's there (search.ts `flashRow`, without
 * the flash): a found setting opens its page scrolled to it. The page scrolls down until the item
 * is laid out (the synced groups come once the core has answered), for its first few layouts,
 * and stops with the item's top clear of the header pill that floats over the page.
 */
@Composable
internal fun ScrollToSetting(state: LazyListState, key: String?) {
    val reduced = LocalMotion.current.reduced
    val status = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    val clear by rememberUpdatedState(with(LocalDensity.current) { (status + PILL_HEIGHT + 12.dp).roundToPx() })
    LaunchedEffect(state, key) {
        if (key == null) return@LaunchedEffect
        // Each new layout of the page: there, or a screen further down while there's more.
        snapshotFlow { state.layoutInfo }.take(LOOKS).firstOrNull { info ->
            val shown = info.visibleItemsInfo.firstOrNull { it.key == key }
            if (shown != null) {
                if (reduced) state.scrollToItem(shown.index, -clear) else state.animateScrollToItem(shown.index, -clear)
            } else if (state.canScrollForward) {
                state.scrollBy(info.viewportSize.height.toFloat())
            }
            shown != null
        }
    }
}

/** How many of the page's layouts [ScrollToSetting] looks through for its item. */
private const val LOOKS = 20
