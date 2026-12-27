package com.ensydo.nativeapp.screens.list

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.Stable
import androidx.compose.runtime.State
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.MenuRow
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.ListFilter
import com.ensydo.nativeapp.ui.lucide.X
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.StateFlow

/**
 * The web's pause in typing before a long page is matched again (`filter.svelte.ts`
 * `DEBOUNCE_MS`, from 5,000 tasks): matching every task takes the core a moment on each keystroke.
 */
private const val SLOW_PAUSE_MS = 150L

/**
 * The page filter of a page of tasks (the web's `TaskFilter.query` and its field in
 * `PageHeader.svelte`): whether its field is open and what's typed in it. What's typed goes to
 * the page's look (the core matches it); Back, × or emptying it after typing closes it and clears
 * it. Made by [rememberPageFilter].
 */
// @feature:views.page-filter
@Stable
class PageFilter internal constructor(
    private val shown: MutableState<Boolean>,
    private val typed: MutableState<String>,
    private val send: State<(String) -> Unit>,
) {
    val open: Boolean get() = shown.value
    val text: String get() = typed.value

    /** The field takes the focus when it next shows (it opened). */
    internal var focus by mutableStateOf(false)

    /** ⋮'s Filter tasks: the field opens, focused. */
    fun show() {
        shown.value = true
        focus = true
    }

    /** Typed: emptied after typing, it goes away (the web's `oninput`). */
    fun type(next: String) {
        val had = typed.value.isNotEmpty()
        typed.value = next
        if (had && next.isEmpty()) close()
    }

    /** Back, ×: closed, nothing typed, every task back at once. */
    fun close() {
        shown.value = false
        typed.value = ""
        focus = false
        send.value("")
    }
}

/**
 * The page filter of a page on screen: ⋮ offers Filter tasks while [available] ([Chrome.pageFilter]),
 * Back closes the field while it's open, and what's typed goes to [onQuery] at once, or after a
 * pause in typing when the page is [slow] (a long one, read by windows). [query] is what the
 * page's look holds now. Leaving the page ends it: its view model, and with it the look's query,
 * goes with the page.
 */
// @feature:views.page-filter
@Composable
fun rememberPageFilter(ui: Chrome, query: String, onQuery: (String) -> Unit, available: Boolean = true, slow: Boolean = false): PageFilter {
    val shown = rememberSaveable { mutableStateOf(query.isNotEmpty()) }
    val typed = rememberSaveable { mutableStateOf(query) }
    val send = rememberUpdatedState(onQuery)
    val filter = remember { PageFilter(shown, typed, send) }
    DisposableEffect(ui, filter, available) {
        val open: (() -> Unit)? = if (available) filter::show else null
        if (open != null) ui.pageFilter = open
        if (!available && filter.open) filter.close()
        onDispose { if (open != null && ui.pageFilter === open) ui.pageFilter = null }
    }
    BackHandler(enabled = filter.open) { filter.close() }
    val text = filter.text
    val sent by rememberUpdatedState(query)
    val pause by rememberUpdatedState(slow)
    LaunchedEffect(text) {
        if (text == sent) return@LaunchedEffect
        // Cleared: at once.
        if (pause && text.isNotBlank()) delay(SLOW_PAUSE_MS)
        send.value(text)
    }
    return filter
}

/**
 * [rememberPageFilter] for a page whose view model keeps its [look] (Today, Upcoming, the views):
 * what's typed is the look's filter's query.
 */
// @feature:views.page-filter
@Composable
fun rememberPageFilter(ui: Chrome, look: StateFlow<ListLook?>, onQuery: (String) -> Unit, slow: Boolean = false): PageFilter {
    val now by look.collectAsState()
    return rememberPageFilter(ui, now?.filter?.query.orEmpty(), onQuery, slow = slow)
}

/** The page filter's field while it's open, for a [com.ensydo.nativeapp.ui.Page]'s `underHead`; null while it's closed. */
// @feature:views.page-filter
fun PageFilter?.underHead(): (@Composable () -> Unit)? = this?.takeIf { it.open }?.let { f -> { PageFilterField(f) } }

/** Opened with the page scrolled down (its ⋮ stays in sight): the page goes to its top, where the field is. */
// @feature:views.page-filter
@Composable
fun PageFilterInSight(filter: PageFilter?, list: LazyListState) {
    val asked = filter?.focus == true
    LaunchedEffect(asked) { if (asked && list.firstVisibleItemIndex > 0) list.scrollToItem(0) }
}

/** ⋮'s Filter tasks (the web's `menu-filter`), while a page on screen offers it ([Chrome.pageFilter]); [onPicked] closes ⋮. */
// @feature:views.page-filter
@Composable
fun PageFilterMenuRow(ui: Chrome, onPicked: () -> Unit) {
    val open = ui.pageFilter ?: return
    MenuRow(LucidePaths.ListFilter, stringResource(R.string.filter_tasks), tag = "menu-filter") {
        onPicked()
        open()
    }
}

/** [content] (the page's description) under the page filter's field while it's open. */
// @feature:views.page-filter
@Composable
fun PageFilterAbove(filter: PageFilter?, content: @Composable () -> Unit) {
    Column {
        if (filter?.open == true) PageFilterField(filter)
        content()
    }
}

/**
 * The page filter's field (the web's `filter-input`): the filter icon, what's typed (Filter tasks
 * while empty) and × (`filter-close`). Focused, with the keyboard up, when it opens.
 */
// @feature:views.page-filter
@Composable
fun PageFilterField(filter: PageFilter, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    val focus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    val focusManager = LocalFocusManager.current
    Row(
        modifier
            .padding(horizontal = 16.dp, vertical = 4.dp)
            .fillMaxWidth()
            .background(c.fillQuiet, RoundedCornerShape(EnsydoTokens.radius.control))
            .padding(start = 12.dp, end = 2.dp)
            .testTag("filter-field"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Ico(LucidePaths.ListFilter, c.mutedForeground, 18.dp)
        Box(Modifier.weight(1f).padding(vertical = 11.dp)) {
            if (filter.text.isEmpty()) Txt(stringResource(R.string.filter_tasks), Type.input, c.mutedForeground, maxLines = 1)
            BasicTextField(
                value = filter.text,
                onValueChange = filter::type,
                singleLine = true,
                textStyle = Type.input.copy(color = c.foreground),
                cursorBrush = SolidColor(c.primary),
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, imeAction = ImeAction.Search),
                // Enter: the keyboard goes, the filter stays (the web's blur).
                keyboardActions = KeyboardActions(onSearch = {
                    keyboard?.hide()
                    focusManager.clearFocus()
                }),
                modifier = Modifier.fillMaxWidth().focusRequester(focus).testTag("filter-input"),
            )
        }
        HeadingIconButton(LucidePaths.X, stringResource(R.string.filter_close), "filter-close", c.mutedForeground, { filter.close() }, size = 16.dp)
    }
    LaunchedEffect(filter.focus) {
        if (filter.focus) {
            focus.requestFocus()
            keyboard?.show()
            filter.focus = false
        }
    }
}
