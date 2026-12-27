package com.ensydo.nativeapp.screens.list

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MenuDefaults
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.bar.BarChoice
import com.ensydo.nativeapp.screens.bar.ChoiceKind
import com.ensydo.nativeapp.ui.BarSections
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.Ease
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.drawShadowLayers
import com.ensydo.nativeapp.ui.islandLook
import com.ensydo.nativeapp.ui.lucide.ArrowDownToLine
import com.ensydo.nativeapp.ui.lucide.ArrowUpToLine
import com.ensydo.nativeapp.ui.lucide.ChevronsUpDown
import com.ensydo.nativeapp.ui.tap
import com.ensydo.nativeapp.ui.steppedBack
import com.ensydo.nativeapp.ui.tokens.Radii
import kotlinx.coroutines.launch
import com.ensydo.nativeapp.tips.Tips
import com.ensydo.nativeapp.tips.WatchLongScroll
import com.ensydo.nativeapp.tips.tipAnchor

/** A row of the jump menu (the web's `sectionItems`): a part's [key], its heading's [name] (null: Completed) and its open [count], as the core counted them. */
@Immutable
data class JumpSection(val key: String, val name: String?, val count: Int)

/** The jump menu's rows: the list's sections (an area's: its lists), then Completed while it shows as a section (the web's `sections`, from the core's parts). */
internal fun jumpSections(model: ListModel): List<JumpSection> = model.parts.mapNotNull { p ->
    when (val h = p.head) {
        is PartHead.Section -> JumpSection(p.key, h.name, p.open)
        // An area's lists (@feature:areas.page).
        is PartHead.Sublist -> JumpSection(p.key, h.name, p.open)
        PartHead.Completed -> JumpSection(p.key, null, p.open)
        else -> null
    }
}

/** The list item part [key]'s heading is, as the page lays the parts out; null when it has none. */
internal fun headingIndex(model: ListModel, folded: Set<String>, key: String): Int? {
    var found: Int? = null
    walk(model, folded) { part, i -> if (part.key == key && part.head != null) found = i }
    return found
}

/**
 * The jump menu (feature `views.jump-menu`, the web's `JumpMenu.svelte`): one small round button,
 * there while the list is scrolled or more of it lies below. A tap opens a stock Material 3 menu:
 * the list's sections with their open counts (a tap scrolls to one), then to the top and to the
 * bottom (greyed when there's nowhere to go). [inset] is how much of the list's top the header covers.
 */
// @feature:views.jump-menu
@Composable
fun JumpMenu(model: ListModel, folded: Set<String>, listState: LazyListState, inset: Int, ui: Chrome, modifier: Modifier = Modifier) {
    val shows by remember(listState) { derivedStateOf { listState.canScrollBackward || listState.canScrollForward } }
    var open by remember { mutableStateOf(false) }
    val motion = LocalMotion.current
    // Fades and grows in and out as the web's does (at once with Animations off).
    val seen = animateFloatAsState(if ((shows && !ui.messageUp) || open) 1f else 0f, motion.tween(EnsydoTokens.duration.move, easing = Ease.Out), label = "jump")
    val scope = rememberCoroutineScope()
    val sections = remember(model) { jumpSections(model) }
    WatchLongScroll(listState, sections.size)
    fun go(index: Int, offset: Int = 0) {
        open = false
        scope.launch {
            if (motion.reduced) listState.scrollToItem(index, offset) else listState.animateScrollToItem(index, offset)
        }
    }
    // Browse slid left (views.phone-bar): the same sections, scrolled to as from here (whether or
    // not the button shows: a list that fits has its sections too).
    val insetNow by rememberUpdatedState(inset)
    val goNow by rememberUpdatedState<(Int, Int) -> Unit> { i, o -> go(i, o) }
    DisposableEffect(ui, model, folded) {
        val mine = BarSections(sections.map { BarChoice(it.key, ChoiceKind.Section, it.name) }) { key ->
            headingIndex(model, folded, key)?.let { goNow(it, -insetNow) }
        }
        ui.barSections = mine
        onDispose { if (ui.barSections === mine) ui.barSections = null }
    }
    // Read as on or off only: the fade is drawn, not composed.
    val there by remember { derivedStateOf { seen.value > 0f } }
    if (!there) return
    val label = stringResource(R.string.jump_menu)
    // The section at the top when it opens: marked (the web's `here`).
    val here = if (open) {
        val top = listState.firstVisibleItemIndex
        sections.lastOrNull { s -> headingIndex(model, folded, s.key)?.let { it <= top } == true }?.key
    } else {
        null
    }
    Box(modifier.tipAnchor(Tips.JUMP)) {
        val back = steppedBack(ui)
        JumpButton({ seen.value }, label, LucidePaths.ChevronsUpDown, { back.value }) { open = !open }
        DropdownMenu(
            expanded = open,
            onDismissRequest = { open = false },
            shape = RoundedCornerShape(Radii.radiusXl),
            modifier = Modifier.testTag("jump-menu"),
        ) {
            JumpItems(sections, here, listState, { s ->
                Tips.learned("go-sections")
                headingIndex(model, folded, s.key)?.let { go(it, -inset) } ?: run { open = false }
            }, { go(it) })
        }
    }
}

/** The jump menu's round button, faded and grown in by [seen] (0 to 1, read as it's drawn), stepped back by [back] ([steppedBack]), named [label] for screen readers. */
@Composable
internal fun JumpButton(seen: () -> Float, label: String, icon: List<String>, back: () -> Float = { 1f }, onTap: () -> Unit) {
    val c = LocalColors.current
    val look = islandLook()
    Box(
        Modifier
            .graphicsLayer {
                val s = seen()
                alpha = s * back()
                scaleX = 0.8f + 0.2f * s
                scaleY = 0.8f + 0.2f * s
            }
            // (48 dp to the finger around the 40 dp circle)
            .minimumInteractiveComponentSize()
            .size(40.dp)
            .drawBehind { drawShadowLayers(look.shadow, Offset.Zero, size, 20.dp.toPx()) }
            .background(look.color, CircleShape)
            .testTag("jump-menu-button")
            .semantics { contentDescription = label }
            .tap(onClick = onTap),
        contentAlignment = Alignment.Center,
    ) {
        Ico(icon, c.mutedForeground, 18.dp)
    }
}

/**
 * The jump menu dropped from the pill's section row (C3b, 3KkysFsI): the page's [sections] (a tap
 * scrolls to [indexOf] its heading, [inset] under the top), [current] marked, then to the top and
 * to the bottom, while [open]. ([sections] are worked out only then: a closed menu costs nothing.)
 */
@Composable
fun SectionJumpMenu(sections: @Composable () -> List<JumpSection>, indexOf: (String) -> Int?, listState: LazyListState, inset: Int, current: String?, open: Boolean, onClose: () -> Unit) {
    val motion = LocalMotion.current
    val scope = rememberCoroutineScope()
    fun go(index: Int, offset: Int = 0) {
        onClose()
        scope.launch { if (motion.reduced) listState.scrollToItem(index, offset) else listState.animateScrollToItem(index, offset) }
    }
    DropdownMenu(
        expanded = open,
        onDismissRequest = onClose,
        shape = RoundedCornerShape(Radii.radiusXl),
        modifier = Modifier.testTag("island-section-menu"),
    ) {
        JumpItems(sections(), current, listState, { s -> indexOf(s.key)?.let { go(it, -inset) } ?: onClose() }, { go(it) })
    }
}

/** The jump menu's rows: the sections ([here] marked), then to the top and to the bottom. */
@Composable
private fun JumpItems(sections: List<JumpSection>, here: String?, listState: LazyListState, onSection: (JumpSection) -> Unit, onIndex: (Int) -> Unit) {
    val c = LocalColors.current
    val untitled = stringResource(R.string.untitled)
    val completed = stringResource(R.string.view_completed)
    for (s in sections) {
        DropdownMenuItem(
            text = { Txt(s.name?.ifEmpty { untitled } ?: completed, if (s.key == here) Type.rowSemibold else Type.row, c.foreground) },
            trailingIcon = { Txt(s.count.toString(), Type.count, c.mutedForeground) },
            onClick = { onSection(s) },
            // Closer together than a menu's 48, as the web's entries; 44, the touch size.
            modifier = Modifier
                .height(44.dp)
                .testTag("jump-section-${s.key}")
                .semantics { selected = s.key == here }
                .then(if (s.key == here) Modifier.background(c.capsule) else Modifier),
            contentPadding = MenuDefaults.DropdownMenuItemContentPadding,
        )
    }
    if (sections.isNotEmpty()) HorizontalDivider()
    // Side by side, filling the width, icons only (the web's `jump-arrows`).
    Row(Modifier.fillMaxWidth().padding(4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Arrow(LucidePaths.ArrowUpToLine, stringResource(R.string.scroll_to_top), "jump-top", listState.canScrollBackward) { onIndex(0) }
        Arrow(LucidePaths.ArrowDownToLine, stringResource(R.string.scroll_to_bottom), "jump-bottom", listState.canScrollForward) {
            onIndex(maxOf(0, listState.layoutInfo.totalItemsCount - 1))
        }
    }
}

/** To the top or the bottom, its icon only (named for screen readers): greyed with nowhere to go. */
@Composable
internal fun RowScope.Arrow(icon: List<String>, label: String, tag: String, enabled: Boolean, onClick: () -> Unit) {
    IconButton(
        onClick = onClick,
        enabled = enabled,
        modifier = Modifier
            .weight(1f)
            .height(44.dp)
            .semantics { contentDescription = label }
            .testTag(tag),
    ) {
        Ico(icon, LocalContentColor.current, 16.dp)
    }
}
