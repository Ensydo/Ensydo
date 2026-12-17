package com.ensydo.nativeapp.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.interaction.collectIsDraggedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.TaskRow as Task
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.ui.lucide.CalendarCheck
import com.ensydo.nativeapp.ui.lucide.CalendarRange
import com.ensydo.nativeapp.ui.lucide.EllipsisVertical
import com.ensydo.nativeapp.ui.lucide.Inbox
import com.ensydo.nativeapp.ui.lucide.List
import com.ensydo.nativeapp.ui.lucide.Repeat
import com.ensydo.nativeapp.ui.lucide.Settings2
import kotlin.math.hypot
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Title, mark and colour of the page a place shows; a list with an emoji for its icon has [emoji]. */
data class PageHead(
    val title: String,
    val icon: List<String>,
    val color: Color,
    val emoji: String? = null,
    /** What a built-in view is, one line under its title (the web's PageHeader `view-subtitle`). */
    val subtitle: String? = null,
)

/** A list's page head: its name, and its icon in its colour as Browse and the web draw them (ListIcon). */
@Composable
fun listHead(name: String, glyph: ListGlyph?, color: String?): PageHead {
    val c = LocalColors.current
    val tint = if (color == null) c.foreground else c.tint(color)
    return when (val g = glyph ?: ListGlyph.Lucide(LucidePaths.List)) {
        is ListGlyph.Lucide -> PageHead(name, g.paths, tint)
        is ListGlyph.Emoji -> PageHead(name, LucidePaths.List, tint, g.emoji)
    }
}

@Composable
fun pageHead(state: UiState, place: Place): PageHead {
    val c = LocalColors.current
    return when (place) {
        // The Inbox (or, before the core named it, the account's space that stands for it), else
        // the open list, named as Browse names it.
        Place.Inbox -> if (state.spaceId == null || state.spaceId == state.inboxId || state.spaceId == state.session?.userId) {
            PageHead("Inbox", LucidePaths.Inbox, c.info)
        } else {
            val list = state.browse?.place(state.spaceId)
            listHead(list?.name ?: "List", list?.icon, list?.color)
        }
        Place.Today -> PageHead("Today", LucidePaths.CalendarCheck, c.amber500)
        Place.Upcoming -> PageHead("Upcoming", LucidePaths.CalendarRange, c.red500)
        Place.Routines -> PageHead("Routines", LucidePaths.Repeat, c.foreground)
    }
}

/** A list page (the Inbox, a list): its rows in the core's order, in a [Page]. */
@Composable
fun ListScreen(
    state: UiState,
    ui: Chrome,
    listState: LazyListState,
    place: Place,
    onSignIn: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Page(pageHead(state, place), ui, listState, modifier) {
        if (state.phase != Phase.Ready) {
            item(key = "signed-out") { SignedOut(onSignIn) }
        } else {
            // A signed-in list is the core's list screen (screens/list): this page only frames the rest.
            item(key = "not-yet") { NotYet() }
        }
    }
}

/**
 * A page: the large title (24/650) with ⋮ over [content] (44 dp task rows with no lines); past
 * 10 dp of scroll the title moves into a 52 dp header pill. Every top-level screen is one.
 */
@Composable
fun Page(
    head: PageHead,
    ui: Chrome,
    listState: LazyListState,
    modifier: Modifier = Modifier,
    /** The list's View button (beside ⋮), when the page has View options. */
    onView: (() -> Unit)? = null,
    /** A menu the View button opens, anchored to it (a `DropdownMenu` its caller keeps open). */
    viewMenu: (@Composable () -> Unit)? = null,
    /** Drawn over the rows, under the header pill (a list's sticky section heading). */
    overlay: @Composable BoxScope.() -> Unit = {},
    content: LazyListScope.() -> Unit,
) {
    val motion = LocalMotion.current
    val c = LocalColors.current
    val density = LocalDensity.current
    val status = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    val nav = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()

    val dragged by listState.interactionSource.collectIsDraggedAsState()
    LaunchedEffect(dragged) { ui.listDragging = dragged }

    // The header pill: on past 10 dp of scroll, off again under 3 dp.
    var pill by remember { mutableStateOf(false) }
    LaunchedEffect(listState) {
        val on = with(density) { 10.dp.toPx() }
        val off = with(density) { 3.dp.toPx() }
        snapshotFlow { if (listState.firstVisibleItemIndex > 0) Int.MAX_VALUE else listState.firstVisibleItemScrollOffset }
            .collect { y ->
                if (!pill && y > on) pill = true else if (pill && y < off) pill = false
            }
    }
    val pillT by animateFloatAsState(if (pill) 1f else 0f, motion.tween(EnsydoTokens.duration.wash, easing = Ease.CssEaseInOut), label = "pill")
    val pillFade by animateFloatAsState(if (pill) 1f else 0f, motion.tween(EnsydoTokens.duration.fade, easing = Ease.CssEaseInOut), label = "pillFade")

    Box(modifier.fillMaxSize()) {
        LazyColumn(
            state = listState,
            modifier = Modifier.fillMaxSize().testTag("tasks"),
            contentPadding = PaddingValues(bottom = 180.dp + nav),
        ) {
            item(key = "header") {
                Column(
                    Modifier
                        .fillMaxWidth()
                        .padding(start = 16.dp, end = 4.dp, top = 12.dp + status),
                ) {
                    Row(Modifier.height(44.dp), verticalAlignment = Alignment.CenterVertically) {
                        Row(
                            Modifier.weight(1f).graphicsLayer { alpha = 1f - pillT },
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Box(Modifier.size(32.dp), contentAlignment = Alignment.CenterStart) {
                                GlyphMark(head.emoji?.let { ListGlyph.Emoji(it) } ?: ListGlyph.Lucide(head.icon), head.color, 24.dp)
                            }
                            Spacer(Modifier.width(8.dp))
                            Txt(head.title, Type.title, c.foreground, Modifier.testTag("list-title"))
                        }
                        if (onView != null) HeaderButton(LucidePaths.Settings2, "View", "view-options", if (pill) null else viewMenu, onView)
                        HeaderButton(LucidePaths.EllipsisVertical, "More", "more") { ui.headerMenu = HeaderMenu.More }
                    }
                    if (head.subtitle != null) {
                        Txt(
                            head.subtitle,
                            Type.xs,
                            c.mutedForeground,
                            Modifier
                                .padding(start = 40.dp, end = 12.dp)
                                .offset(y = (-6).dp)
                                .graphicsLayer { alpha = 1f - pillT }
                                .testTag("view-subtitle"),
                        )
                    }
                    Spacer(Modifier.height(8.dp))
                }
            }

            content()
        }

        overlay()

        // The header pill: 52 dp, 12 dp from the sides, 6 dp under the status bar, radius 26.
        if (pillFade > 0f) {
            Box(
                Modifier
                    .padding(start = 12.dp, end = 12.dp, top = status + 6.dp)
                    .fillMaxWidth()
                    .height(52.dp)
                    .graphicsLayer {
                        alpha = pillFade
                        val s = 0.94f + 0.06f * pillT
                        scaleX = s
                        scaleY = s
                    }
                    .drawBehind {
                        drawShadowLayers(c.shadowIsland, Offset.Zero, size, 26.dp.toPx())
                    }
                    .background(c.island, RoundedCornerShape(EnsydoTokens.radius.island))
                    .tap(role = null) { },
            ) {
                Row(
                    Modifier.fillMaxSize().padding(start = 20.dp, end = 4.dp).offset(y = 1.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Txt(
                        head.title,
                        Type.pillTitle,
                        c.foreground,
                        Modifier.weight(1f).graphicsLayer { translationX = 24.dp.toPx() * (1f - pillT) },
                    )
                    if (onView != null) HeaderButton(LucidePaths.Settings2, "View", "pill-view-options", if (pill) viewMenu else null, onView)
                    HeaderButton(LucidePaths.EllipsisVertical, "More", "pill-more") { ui.headerMenu = HeaderMenu.More }
                }
            }
        }
    }
}

/** A header button; [menu], when it has one, drops from it (the header's or the pill's, whichever shows). */
@Composable
private fun HeaderButton(icon: List<String>, label: String, tag: String, menu: (@Composable () -> Unit)? = null, onClick: () -> Unit) {
    val c = LocalColors.current
    Box {
        PressBox(
            onClick = onClick,
            modifier = Modifier
                .size(44.dp)
                .testTag(tag)
                .semantics { contentDescription = label },
            shape = CircleShape,
        ) {
            Ico(icon, c.foreground, 20.dp)
        }
        menu?.invoke()
    }
}

@Composable
private fun SignedOut(onSignIn: () -> Unit) {
    val c = LocalColors.current
    Column(
        Modifier.fillMaxWidth().padding(top = 80.dp, start = 24.dp, end = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Txt("Sign in to see your tasks", Type.rowSemibold, c.foreground)
        PressBox(
            onClick = onSignIn,
            modifier = Modifier.padding(top = 8.dp).widthIn(min = 200.dp).height(48.dp).testTag("signin-open"),
            shape = CircleShape,
            fill = c.primary,
            pressed = Ok.mix(Color.Black, c.primary, 0.1f),
        ) {
            Txt("Sign in", Type.rowSemibold, c.onPrimary)
        }
    }
}

@Composable
fun EmptyState(heading: String, text: String) {
    val c = LocalColors.current
    Column(
        Modifier.fillMaxWidth().padding(top = 80.dp, start = 24.dp, end = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Txt(heading, Type.rowSemibold, c.foreground)
        Txt(text, Type.body, c.mutedForeground, maxLines = 3, align = androidx.compose.ui.text.style.TextAlign.Center)
    }
}

/** The quiet line a destination with no data in the native app yet shows. */
@Composable
fun NotYet() {
    Box(Modifier.fillMaxWidth().padding(top = 80.dp, start = 24.dp, end = 24.dp), contentAlignment = Alignment.Center) {
        Txt(NOT_YET, Type.body, LocalColors.current.mutedForeground, Modifier.testTag("not-yet"), maxLines = 2, align = androidx.compose.ui.text.style.TextAlign.Center)
    }
}
