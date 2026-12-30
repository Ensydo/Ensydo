package com.ensydo.nativeapp.ui

import kotlinx.coroutines.delay
import androidx.compose.runtime.setValue
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.animation.core.FiniteAnimationSpec
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyItemScope
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp

/*
 * What the pages' lists share: the room above a heading, how rows and whole sections glide, fade in
 * and leave, and the frame of a row that isn't a task's.
 */

/** The room above a heading, which sets it apart without a line (the web's mt-8 on touch). */
internal val SECTION_GAP = 32.dp

/**
 * The room above a heading. None above the page's [first] (VlLMJCWB): it parts one group from the
 * last, and the page's edge has its own 16 dp.
 */
internal fun above(first: Boolean = false): Dp = if (first) 0.dp else SECTION_GAP

/** Every item glides to its new place, so sections move as one when another folds, not their rows alone. [unfolded]: it's in a group just opened ([rememberUnfolded]). */
@Composable
fun LazyItemScope.groupGlide(landing: Boolean = false, unfolded: Boolean = false): Modifier =
    Modifier.animateItem(fadeInSpec = if (unfolded) oncePlaced() else null, placementSpec = rowGlides(landing), fadeOutSpec = null)

/** How a row glides to its new place; not where something else moves it: a drop [landing], or a new task's place it comes into ([PlusRoom]). */
@Composable
fun rowGlides(landing: Boolean = false): FiniteAnimationSpec<IntOffset>? =
    if (landing || LocalPlusHost.current?.landing != null) null else LocalMotion.current.tween(EnsydoTokens.duration.move, easing = Ease.Out)

/** The row of the task just added, and those of a group just [unfolded], show once what's below has made room, not on top of it; every other row is there at once. */
@Composable
fun rowArrives(ui: Chrome, id: String, unfolded: Boolean = false): FiniteAnimationSpec<Float>? =
    if (unfolded || (ui.landing == null && ui.adds.newest == id)) oncePlaced() else null

/** Fades in as the items below come to rest. */
@Composable
private fun oncePlaced(): FiniteAnimationSpec<Float> =
    LocalMotion.current.tween(EnsydoTokens.duration.fade, delayMillis = EnsydoTokens.duration.move - EnsydoTokens.duration.fade, easing = Ease.CssEaseOut)

/** Which of the [folded] groups were just opened, while their rows come in. */
@Composable
fun rememberUnfolded(folded: Set<String>): Set<String> {
    val last = remember { arrayOf(folded) }
    var opened by remember { mutableStateOf(emptySet<String>()) }
    if (folded != last[0]) {
        opened = last[0] - folded
        last[0] = folded
    }
    LaunchedEffect(folded) {
        // Not tied to the animations: rows a sync adds later are there at once.
        delay(2L * EnsydoTokens.duration.move)
        opened = emptySet()
    }
    return opened
}

/** [rememberUnfolded] for one block. */
@Composable
fun rememberUnfolded(folded: Boolean): Boolean = rememberUnfolded(if (folded) setOf("") else emptySet()).isNotEmpty()

/** The room for a row not read yet: a one-line task's [height]. */
@Composable
fun RowRoom(height: Dp, modifier: Modifier = Modifier) = Spacer(modifier.fillMaxWidth().height(height))

/** The frame of a row that isn't a task's (a routine's, an event's): 8 dp from the sides with the row's corners. */
fun Modifier.rowFrame(): Modifier = padding(horizontal = 8.dp).clip(RoundedCornerShape(EnsydoTokens.radius.row))
