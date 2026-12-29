package com.ensydo.nativeapp.screens.settings

import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.rememberCoreScreen
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalHeadSearch
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Page
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.SettingsFrame
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.announced
import com.ensydo.nativeapp.ui.lucide.Settings
import com.ensydo.nativeapp.ui.rememberHeadSearch
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * How a page of Settings finds settings and sections: the core matches ([screens]) what [synced] lists,
 * [plan] too where it is; [onOpen] opens a section's page (its id), at a found setting's item (SettingsFocus.kt).
 */
@Immutable
internal class SettingsSearch(val screens: ScreenSource, val synced: SettingsModel?, val plan: Boolean, val onOpen: (String, String?) -> Unit)

/** The search of the pages inside Settings, from its routes; null: they have none. */
internal val LocalSettingsSearch = staticCompositionLocalOf<SettingsSearch?> { null }

/**
 * A page of Settings: on grey, and its header's button searches Settings, on every page alike
 * (nlwTtpgs; Licenses, a list of its own, has no search). What's found stands in for the page while something is typed; × or Back brings
 * the page back as it was. [page]: the section it shows; what's found there closes the search
 * instead of opening the page once more, and the page scrolls to it.
 */
// @feature:settings.sections-nav
@Composable
internal fun SearchedPage(
    head: PageHead,
    ui: Chrome,
    list: LazyListState,
    tag: String,
    search: SettingsSearch?,
    page: String? = null,
    content: LazyListScope.() -> Unit,
) {
    val field = if (search == null) null else rememberHeadSearch(stringResource(R.string.settings_search), "settings-search")
    val query = field?.text.orEmpty()
    // The setting found on the page itself.
    var here by remember { mutableStateOf<FoundHere?>(null) }
    ScrollToFound(list, here)
    // What's found scrolls by itself, from its top for each query: the page keeps its place.
    val hits = rememberLazyListState()
    LaunchedEffect(query) { hits.scrollToItem(0) }
    // The app's words for what the core searches; the core matches and orders them.
    val labels = buildMap {
        for (entry in search?.synced?.search.orEmpty()) searchLabel(entry.label)?.let { put(entry.label, stringResource(it)) }
    }
    val noAccount = LocalNoAccount.current
    val words = buildMap {
        for (s in search?.synced?.sections.orEmpty()) {
            if (s.id == "plan" && search?.plan != true) continue
            val look = sectionLook(s.id, noAccount) ?: continue
            put(s.id, SectionWords(stringResource(look.label), look.desc?.let { stringResource(it) }.orEmpty()))
        }
    }
    val key by produceState<String?>(null, query, labels, words) {
        value = if (query.isBlank()) null else withContext(Dispatchers.Default) { SettingsHits.key(query, labels, words) }
    }
    val found = search?.let { rememberCoreScreen(it.screens, key, "settingsSearch", SettingsHits::parse).value }
    SettingsFrame {
        CompositionLocalProvider(LocalHeadSearch provides field) {
            val searching = search != null && field != null && query.isNotBlank()
            Page(head, ui, if (searching) hits else list, Modifier.testTag(tag), more = false, margin = false) {
                if (!searching) return@Page content()
                // A hit's title is its label in the app's words: back to the message name, then its item.
                val items = labels.entries.associate { (name, text) -> text to settingItem(name) }
                results(query, found) { hit ->
                    val item = if (hit.setting) items[hit.title] else null
                    if (hit.page == page) {
                        field.close()
                        here = FoundHere(item)
                    } else {
                        search.onOpen(hit.page, item)
                    }
                }
            }
        }
    }
}

/**
 * What matches ([found], the core's last answer): each setting under its section's name, then the
 * sections; or that nothing does, once the core has answered for this [query].
 */
private fun LazyListScope.results(query: String, found: SettingsHits?, onOpen: (SettingsHit) -> Unit) {
    val hits = found?.hits.orEmpty()
    item(key = "results", contentType = "group") {
        val c = LocalColors.current
        if (hits.isEmpty()) {
            if (found?.query != query) return@item
            Txt(
                stringResource(R.string.settings_search_none, query.trim()),
                Type.body,
                c.mutedForeground,
                Modifier.padding(horizontal = 24.dp).announced().testTag("settings-search-none"),
                maxLines = 3,
            )
        } else {
            Group(null, modifier = Modifier.padding(bottom = 24.dp).testTag("settings-results")) {
                hits.forEachIndexed { i, hit ->
                    val look = sectionLook(hit.page, LocalNoAccount.current)
                    val where = if (hit.setting) look?.let { stringResource(it.label) } else null
                    // @feature:settings.sections-nav
                    SectionRow(look?.icon ?: LucidePaths.Settings, hit.title, where, "settings-hit-$i") { onOpen(hit) }
                }
            }
        }
    }
}
