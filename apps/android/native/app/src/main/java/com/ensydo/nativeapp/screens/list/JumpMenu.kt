package com.ensydo.nativeapp.screens.list

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MenuDefaults
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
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
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.bar.BarChoice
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
import com.ensydo.nativeapp.ui.rememberHaptics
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
 * What a page's jump menu goes by, from the button and from the pill's section row alike: its
 * [sections] (asked as a menu opens; [count] is how many), the list item a section's heading is
 * ([indexOf]), how much of the list's top the header covers ([inset]) and the section you're in
 * ([current]). [bar] is what Browse slid left offers; null: nothing of this page's.
 */
@Stable
class PageJump(
    val count: Int = 0,
    val inset: Int = 0,
    val current: () -> String? = { null },
    val indexOf: (String) -> Int? = { null },
    val bar: List<BarChoice>? = null,
    val sections: @Composable () -> List<JumpSection> = { emptyList() },
)

/** The jump menu of a page without sections: to the top and to the bottom. */
val EndsOnly = PageJump()

/**
 * The jump menu (feature `views.jump-menu`, the web's `JumpMenu.svelte`): one small round button,
 * there while the page is scrolled or more of it lies below. A tap opens the [JumpPanel]: the
 * page's sections with their open counts (a tap scrolls to one, or hold the button, slide and let
 * go), then to the top and to the bottom.
 */
// @feature:views.jump-menu
@Composable
fun JumpMenu(jump: PageJump, listState: LazyListState, ui: Chrome, modifier: Modifier = Modifier) {
    val shows by remember(listState) { derivedStateOf { listState.canScrollBackward || listState.canScrollForward } }
    val hold = remember { JumpHold() }
    val motion = LocalMotion.current
    // Fades and grows in and out as the web's does (at once with Animations off).
    val seen = animateFloatAsState(if ((shows && !ui.messageUp) || hold.open) 1f else 0f, motion.tween(EnsydoTokens.duration.move, easing = Ease.Out), label = "jump")
    val scope = rememberCoroutineScope()
    WatchLongScroll(listState, jump.count)
    fun go(index: Int, offset: Int = 0) {
        hold.close()
        scope.launch {
            if (motion.reduced) listState.scrollToItem(index, offset) else listState.animateScrollToItem(index, offset)
        }
    }
    val now by rememberUpdatedState(jump)
    fun goTo(key: String) {
        now.indexOf(key)?.let { go(it, -now.inset) } ?: hold.close()
    }
    // Browse slid left (views.phone-bar): the same sections, scrolled to as from here (whether or
    // not the button shows: a list that fits has its sections too).
    DisposableEffect(ui, jump.bar) {
        val mine = jump.bar?.let { BarSections(it, ::goTo) }
        if (mine != null) ui.barSections = mine
        onDispose { if (mine != null && ui.barSections === mine) ui.barSections = null }
    }
    // Read as on or off only: the fade is drawn, not composed.
    val there by remember { derivedStateOf { seen.value > 0f } }
    if (!there) return
    var at by remember { mutableStateOf(Rect.Zero) }
    Box(modifier.onGloballyPositioned { at = it.boundsInWindow() }.tipAnchor(Tips.JUMP)) {
        val back = steppedBack(ui)
        JumpButton({ seen.value }, stringResource(R.string.jump_menu), LucidePaths.ChevronsUpDown, { back.value }, hold)
        // The keys of the rows on screen, for what a tap on one goes to.
        val keys = remember { mutableListOf<String>() }
        JumpPanel(
            hold,
            { at },
            {
                val sections = jump.sections()
                keys.clear()
                keys.addAll(sections.map { it.key })
                jumpEntries(sections)
            },
            { now.current()?.let { k -> keys.indexOf(k).takeIf { it >= 0 } } },
            { i ->
                Tips.learned("go-sections")
                keys.getOrNull(i)?.let(::goTo)
            },
            toTop(listState) { go(0) },
            toBottom(listState) { go(it) },
        )
    }
}

@Composable
private fun jumpEntries(sections: List<JumpSection>): List<JumpEntry> {
    val untitled = stringResource(R.string.untitled)
    val completed = stringResource(R.string.view_completed)
    return sections.map { s -> JumpEntry("jump-section-${s.key}", s.name?.ifEmpty { untitled } ?: completed, s.count) }
}

@Composable
private fun toTop(list: LazyListState, go: () -> Unit) =
    JumpEnd(LucidePaths.ArrowUpToLine, stringResource(R.string.scroll_to_top), "jump-top", { list.canScrollBackward }, go)

@Composable
private fun toBottom(list: LazyListState, go: (Int) -> Unit) =
    JumpEnd(LucidePaths.ArrowDownToLine, stringResource(R.string.scroll_to_bottom), "jump-bottom", { list.canScrollForward }) { go(maxOf(0, list.layoutInfo.totalItemsCount - 1)) }

/** The jump menu's round button ([hold]: a tap opens its panel, a finger held on it slides through it), faded and grown in by [seen] (0 to 1, read as it's drawn), stepped back by [back] ([steppedBack]), named [label] for screen readers. */
@Composable
internal fun JumpButton(seen: () -> Float, label: String, icon: List<String>, back: () -> Float = { 1f }, hold: JumpHold) {
    val c = LocalColors.current
    val haptics = rememberHaptics()
    val place = remember { arrayOfNulls<LayoutCoordinates>(1) }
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
            // (A keyboard's or TalkBack's click; a finger is the hold's.)
            .tap(onClick = hold::toggle)
            .onGloballyPositioned { place[0] = it }
            .pointerInput(hold) { holdToJump(hold, haptics) { place[0] } },
        contentAlignment = Alignment.Center,
    ) {
        Ico(icon, c.mutedForeground, 18.dp)
    }
}

/**
 * The jump menu dropped from the pill's section row (C3b, 3KkysFsI), while [open]: the page's
 * sections (a tap scrolls to one), the one you're in marked, then to the top and to the bottom.
 */
@Composable
fun SectionJumpMenu(jump: PageJump, listState: LazyListState, open: Boolean, onClose: () -> Unit) {
    val c = LocalColors.current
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
        val sections = jump.sections()
        val here = jump.current()
        jumpEntries(sections).forEachIndexed { i, e ->
            val on = sections[i].key == here
            DropdownMenuItem(
                text = { Txt(e.name, if (on) Type.rowSemibold else Type.row, c.foreground) },
                trailingIcon = { Txt(e.count.toString(), Type.count, c.mutedForeground) },
                onClick = { jump.indexOf(sections[i].key)?.let { go(it, -jump.inset) } ?: onClose() },
                // Closer together than a menu's 48, as the web's entries; 44, the touch size.
                modifier = Modifier
                    .height(44.dp)
                    .testTag(e.tag)
                    .semantics { selected = on }
                    .then(if (on) Modifier.background(c.capsule) else Modifier),
                contentPadding = MenuDefaults.DropdownMenuItemContentPadding,
            )
        }
        JumpEnds(toTop(listState) { go(0) }, toBottom(listState) { go(it) }, modifier = Modifier.padding(8.dp))
    }
}
