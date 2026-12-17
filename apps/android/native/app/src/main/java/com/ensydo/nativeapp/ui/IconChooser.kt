package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.lucide.RotateCcw
import com.ensydo.nativeapp.ui.lucide.Search
import com.ensydo.nativeapp.ui.tokens.TextSizes
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/*
 * Pick an icon: a Lucide icon or an emoji (`IconChooser.svelte`, `IconPicker.svelte`,
 * `EmojiPicker.svelte`), searched, recent, popular or by category. The catalogues are the app's
 * assets (`Icons`, written by `pnpm icons:android`); what's picked is `lucide:<name>` or
 * `emoji:<emoji>`, null for the default.
 */

@Composable
fun lucideSet(): LucideSet? {
    val context = LocalContext.current.applicationContext
    return produceState(Icons.lucideNow(), context) { value = Icons.lucide(context) }.value
}

@Composable
private fun emojiSet(): EmojiSet? {
    val context = LocalContext.current.applicationContext
    return produceState<EmojiSet?>(null, context) { value = Icons.emoji(context) }.value
}

/**
 * The icon picker: its title with a reset to the default, Icons or Emoji, then that picker. [ink]
 * draws the Lucide icons (the colour picked with it).
 */
@Composable
internal fun IconChooser(value: String?, ink: Color, onPick: (String?) -> Unit) {
    val c = LocalColors.current
    val context = LocalContext.current.applicationContext
    // This device's recents and skin tone.
    LaunchedEffect(Unit) { Icons.load(context) }
    // The tab tapped; until then, the one of the icon it has.
    var picked by rememberSaveable { mutableStateOf<String?>(null) }
    val tab = picked ?: if (value?.startsWith("emoji:") == true) "emoji" else "icons"
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Txt(stringResource(R.string.icon), Type.row, c.foreground, Modifier.weight(1f))
            val reset = stringResource(R.string.reset_default)
            IconButton(
                onClick = { onPick(null) },
                enabled = value != null,
                modifier = Modifier.testTag("icon-reset").semantics { contentDescription = reset },
            ) { Ico(LucidePaths.RotateCcw, if (value != null) c.foreground else c.mutedForeground.copy(alpha = 0.5f), 18.dp) }
        }
        Choice(listOf("icons", "emoji"), tab, "icon-type", label = {
            stringResource(if (it == "emoji") R.string.emoji else R.string.icons)
        }) { picked = it }
        Column(Modifier.height(PICKER), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (tab == "icons") {
                IconPicker(value?.takeIf { it.startsWith("lucide:") }?.removePrefix("lucide:"), ink) { onPick("lucide:$it") }
            } else {
                EmojiPicker(value?.takeIf { it.startsWith("emoji:") }?.removePrefix("emoji:")) { onPick("emoji:$it") }
            }
        }
    }
}

/** The picker's height (the web's `h-80`), the same for both, so switching doesn't move the page. */
private val PICKER = 320.dp

private const val RECENT = "recent"
private const val POPULAR = "popular"

/** Any Lucide icon: search, or the recent, popular or a category's, on chips under the search. */
// @feature:tasks.emoji-icons
@Composable
private fun IconPicker(value: String?, ink: Color, onPick: (String) -> Unit) {
    val c = LocalColors.current
    val context = LocalContext.current.applicationContext
    val scope = rememberCoroutineScope()
    val set = lucideSet()
    val lang = LocalConfiguration.current.locales[0].language
    val recentNames by Icons.recentIcons.picked.collectAsState()
    var query by rememberSaveable { mutableStateOf("") }
    var category by rememberSaveable { mutableStateOf(POPULAR) }
    Search(
        query,
        { query = it },
        if (set != null) stringResource(R.string.icons_search_n, set.size) else stringResource(R.string.icons_search),
        "icon-search",
    )
    if (set == null) {
        Txt(stringResource(R.string.icons_loading), Type.row, c.mutedForeground, Modifier.padding(vertical = 32.dp).fillMaxWidth())
        return
    }
    val recent = remember(set, recentNames) { recentNames.map(set::current).distinct().filter { set.paths(it) != null } }
    val chips = remember(set, lang, recent.isEmpty()) { (if (recent.isEmpty()) emptyList() else listOf(RECENT)) + POPULAR + set.categories(lang) }
    Chips(chips, if (query.isBlank()) category else null, "icon-categories", { iconCategoryLabel(it) }) {
        category = it
        query = ""
    }
    // A search walks every icon: off the main thread, the last results shown until it's done.
    val found by produceState(Found<String>(), set, query) { this.value = Found(query, withContext(Dispatchers.Default) { set.search(query) }) }
    val shown = when {
        query.isNotBlank() -> found.list
        category == RECENT -> recent
        category == POPULAR -> set.popular
        else -> set.category(category)
    }
    val selected = value?.let(set::current)
    if (shown.isEmpty() && (query.isBlank() || found.query == query)) {
        Txt(stringResource(R.string.icons_none), Type.row, c.mutedForeground, Modifier.padding(vertical = 32.dp))
        return
    }
    LazyVerticalGrid(GridCells.Adaptive(TILE), Modifier.fillMaxWidth().testTag("icon-grid")) {
        items(shown, key = { it }) { name ->
            Tile(name, name == selected, "icon-$name", {
                scope.launch { Icons.recentIcons.use(context, name) }
                onPick(name)
            }) { set.paths(name)?.let { Ico(it, ink, 24.dp) } }
        }
    }
}

private val TILE = 44.dp

/** A search's results, with the query they're for. */
@Immutable
private data class Found<T>(val query: String = "", val list: List<T> = emptyList())

/** An icon's or emoji's button in a grid; the picked one on the accent. */
@Composable
private fun Tile(label: String, on: Boolean, tag: String, onClick: () -> Unit, content: @Composable () -> Unit) {
    val c = LocalColors.current
    val shape = RoundedCornerShape(EnsydoTokens.radius.control)
    Box(
        Modifier
            .size(TILE)
            .clip(shape)
            .then(if (on) Modifier.background(c.accent, shape).border(1.dp, c.foreground.copy(alpha = 0.2f), shape) else Modifier)
            .clickable(onClick = onClick)
            .testTag(tag)
            .semantics {
                contentDescription = label
                selected = on
            },
        contentAlignment = Alignment.Center,
    ) { content() }
}

/** Every emoji: search, recents, skin tones and the categories as chips that jump to theirs. */
// @feature:tasks.emoji-icons
@Composable
private fun EmojiPicker(value: String?, onPick: (String) -> Unit) {
    val c = LocalColors.current
    val context = LocalContext.current.applicationContext
    val scope = rememberCoroutineScope()
    val set = emojiSet()
    val recentBase by Icons.recentEmoji.picked.collectAsState()
    val skin by Icons.skin.collectAsState()
    var query by rememberSaveable { mutableStateOf("") }
    val pick = { e: String ->
        // Kept without its skin tone: the recents show in the tone picked now (the web keeps ids).
        scope.launch { Icons.recentEmoji.use(context, set?.find(e)?.native ?: e) }
        onPick(e)
    }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Box(Modifier.weight(1f)) { Search(query, { query = it }, stringResource(R.string.emoji_search), "emoji-search") }
        SkinTone(skin) { scope.launch { Icons.setSkin(context, it) } }
    }
    if (set == null) return
    val recent = remember(set, recentBase, skin) { recentBase.map { set.find(it)?.tone(skin) ?: it } }
    val ids = remember(set, recent.isEmpty()) { (if (recent.isEmpty()) emptyList() else listOf(RECENT)) + set.categories.map { it.id } }
    // Where each category's heading is in the grid, for the chips to jump to and follow.
    val starts = remember(set, recent) {
        var at = 0
        ids.associateWith { id ->
            val start = at
            at += 1 + (if (id == RECENT) recent.size else set.categories.first { it.id == id }.emojis.size)
            start
        }
    }
    val grid = rememberLazyGridState()
    val current by remember(starts) {
        derivedStateOf { starts.entries.lastOrNull { it.value <= grid.firstVisibleItemIndex }?.key ?: ids.first() }
    }
    if (query.isBlank()) {
        Chips(ids, current, "emoji-categories", { emojiCategoryLabel(it) }) { id ->
            scope.launch { grid.scrollToItem(starts.getValue(id)) }
        }
    }
    // A search walks every emoji: off the main thread, the last results shown until it's done.
    val found by produceState(Found<String>(), set, query, skin) {
        this.value = Found(query, withContext(Dispatchers.Default) { set.search(query).map { it.tone(skin) } })
    }
    if (query.isNotBlank() && found.query == query && found.list.isEmpty()) {
        Txt(stringResource(R.string.emoji_none), Type.row, c.mutedForeground, Modifier.padding(vertical = 32.dp))
        return
    }
    LazyVerticalGrid(GridCells.Adaptive(TILE), Modifier.fillMaxWidth().testTag("emoji-grid"), state = grid) {
        if (query.isNotBlank()) {
            emojis(found.list, value, pick)
        } else {
            ids.forEach { id ->
                item(key = "head-$id", span = { GridItemSpan(maxLineSpan) }, contentType = "head") {
                    Box(Modifier.padding(top = 8.dp, bottom = 4.dp)) {
                        Txt(emojiCategoryLabel(id), Type.xs, c.mutedForeground)
                    }
                }
                val list = if (id == RECENT) recent else set.categories.first { it.id == id }.emojis.map { it.tone(skin) }
                emojis(list, value, pick, id)
            }
        }
    }
}

private fun LazyGridScope.emojis(list: List<String>, value: String?, pick: (String) -> Unit, section: String = "found") {
    items(list, key = { "$section-$it" }, contentType = { "emoji" }) { e ->
        Tile(e, e == value, "emoji-$e", { pick(e) }) { Txt(e, TextStyle(fontSize = TextSizes.textXl), Color.Unspecified) }
    }
}

/** The skin tone: the waving hand in the one picked, a menu of the six. */
@Composable
private fun SkinTone(tone: Int, onPick: (Int) -> Unit) {
    val c = LocalColors.current
    var open by remember { mutableStateOf(false) }
    val label = stringResource(R.string.skin_tone)
    Box {
        IconButton(onClick = { open = true }, modifier = Modifier.testTag("emoji-skin").semantics { contentDescription = label }) {
            Txt(WAVE[tone], TextStyle(fontSize = TextSizes.textXl), Color.Unspecified)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }, containerColor = c.popover) {
            Row(Modifier.padding(horizontal = 4.dp)) {
                WAVE.forEachIndexed { t, hand ->
                    val name = stringResource(R.string.skin_tone_n, t + 1)
                    Tile(name, t == tone, "emoji-skin-$t", {
                        open = false
                        onPick(t)
                    }) { Txt(hand, TextStyle(fontSize = TextSizes.textXl), Color.Unspecified) }
                }
            }
        }
    }
}

/** 👋 in each skin tone (none, then the five). */
private val WAVE = listOf("👋", "👋🏻", "👋🏼", "👋🏽", "👋🏾", "👋🏿")

/** The search field of a picker. */
@Composable
private fun Search(query: String, onQuery: (String) -> Unit, placeholder: String, tag: String) {
    val c = LocalColors.current
    OutlinedTextField(
        value = query,
        onValueChange = onQuery,
        modifier = Modifier.fillMaxWidth().testTag(tag),
        placeholder = { Txt(placeholder, Type.body, c.mutedForeground) },
        leadingIcon = { Ico(LucidePaths.Search, c.mutedForeground, 16.dp) },
        singleLine = true,
    )
}

/** A row of chips (stock M3 filter chips), [on] the one picked. */
@Composable
private fun Chips(ids: List<String>, on: String?, tag: String, label: @Composable (String) -> String, onPick: (String) -> Unit) {
    val c = LocalColors.current
    val listState = androidx.compose.foundation.lazy.rememberLazyListState()
    // The picked chip in view, also when chips come before it (Recent, once something's picked).
    LaunchedEffect(on, ids) {
        val i = ids.indexOf(on)
        if (i >= 0) listState.animateScrollToItem(i)
    }
    LazyRow(
        state = listState,
        modifier = Modifier.fillMaxWidth().testTag(tag),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        contentPadding = PaddingValues(horizontal = 1.dp),
    ) {
        items(ids, key = { it }) { id ->
            FilterChip(
                selected = id == on,
                onClick = { onPick(id) },
                label = { Txt(label(id), Type.row, if (id == on) c.stateForeground else c.foreground) },
                modifier = Modifier.testTag("$tag-$id"),
                colors = FilterChipDefaults.filterChipColors(selectedContainerColor = c.state),
            )
        }
    }
}

@Composable
private fun emojiCategoryLabel(id: String): String = stringResource(
    when (id) {
        RECENT -> R.string.recently_used
        "nature" -> R.string.emoji_nature
        "foods" -> R.string.emoji_foods
        "activity" -> R.string.emoji_activity
        "places" -> R.string.emoji_places
        "objects" -> R.string.emoji_objects
        "symbols" -> R.string.emoji_symbols
        "flags" -> R.string.emoji_flags
        else -> R.string.emoji_people
    },
)

/** A chip's name: Recent, Popular or a Lucide category (`categoryLabel`). */
@Composable
private fun iconCategoryLabel(id: String): String {
    val res = when (id) {
        RECENT -> R.string.icons_recent
        POPULAR -> R.string.icons_popular
        else -> ICON_CATEGORIES[id]
    }
    // A category a newer Lucide added: from its ID ("food-beverage" → "Food & beverage").
    return res?.let { stringResource(it) } ?: id.replaceFirst("-", " & ").replace('-', ' ').replaceFirstChar { it.uppercase() }
}

private val ICON_CATEGORIES = mapOf(
    "accessibility" to R.string.icons_cat_accessibility,
    "account" to R.string.icons_cat_account,
    "ai" to R.string.icons_cat_ai,
    "animals" to R.string.icons_cat_animals,
    "arrows" to R.string.icons_cat_arrows,
    "buildings" to R.string.icons_cat_buildings,
    "charts" to R.string.icons_cat_charts,
    "communication" to R.string.icons_cat_communication,
    "connectivity" to R.string.icons_cat_connectivity,
    "cursors" to R.string.icons_cat_cursors,
    "design" to R.string.icons_cat_design,
    "development" to R.string.icons_cat_development,
    "devices" to R.string.icons_cat_devices,
    "education" to R.string.icons_cat_education,
    "emoji" to R.string.icons_cat_emoji,
    "files" to R.string.icons_cat_files,
    "finance" to R.string.icons_cat_finance,
    "food-beverage" to R.string.icons_cat_food_beverage,
    "gaming" to R.string.icons_cat_gaming,
    "home" to R.string.icons_cat_home,
    "layout" to R.string.icons_cat_layout,
    "letters-digits" to R.string.icons_cat_letters_digits,
    "logistics" to R.string.icons_cat_logistics,
    "mail" to R.string.icons_cat_mail,
    "math" to R.string.icons_cat_math,
    "medical" to R.string.icons_cat_medical,
    "multimedia" to R.string.icons_cat_multimedia,
    "nature" to R.string.icons_cat_nature,
    "navigation" to R.string.icons_cat_navigation,
    "notifications" to R.string.icons_cat_notifications,
    "people" to R.string.icons_cat_people,
    "photography" to R.string.icons_cat_photography,
    "science" to R.string.icons_cat_science,
    "security" to R.string.icons_cat_security,
    "shapes" to R.string.icons_cat_shapes,
    "shopping" to R.string.icons_cat_shopping,
    "social" to R.string.icons_cat_social,
    "sports" to R.string.icons_cat_sports,
    "sustainability" to R.string.icons_cat_sustainability,
    "text" to R.string.icons_cat_text,
    "time" to R.string.icons_cat_time,
    "tools" to R.string.icons_cat_tools,
    "transportation" to R.string.icons_cat_transportation,
    "travel" to R.string.icons_cat_travel,
    "weather" to R.string.icons_cat_weather,
)

