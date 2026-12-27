package com.ensydo.nativeapp.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.lerp
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import androidx.compose.ui.graphics.lerp as mix

/**
 * Where a [ViewTabs]' pill is. Held by the place, not by the row, where a view change draws another
 * page with a row of its own: the pill then goes on from where it was.
 */
@Stable
internal class TabGlide {
    /** The part it's at or on its way to; -1 before the first. */
    private var to by mutableIntStateOf(-1)

    /** Where it left from: its left and its width in px, and how much each word had of the chosen one's ink. */
    private var from by mutableStateOf(Offset.Zero)
    private var inks: List<Float> = emptyList()

    private val way = Animatable(1f)
    private val words = Animatable(1f)

    /** Each part's left and width in px, as laid out. */
    var parts by mutableStateOf(emptyList<Offset>())

    /** Its left and width now; null: not laid out yet. */
    fun at(): Offset? = parts.getOrNull(to)?.let { lerp(from, it, way.value) }

    /** How much of the chosen word's ink the word [i] has now, 0 to 1. */
    fun ink(i: Int): Float {
        val end = if (i == to) 1f else 0f
        return end + ((inks.getOrNull(i) ?: end) - end) * (1f - words.value)
    }

    /** At [part] from the start, before anything was drawn. */
    fun start(part: Int) {
        if (to < 0) to = part
    }

    /** On to [part], from wherever it is. */
    suspend fun go(part: Int, motion: Motion) {
        if (part != to) {
            // (Not laid out yet: it's there at once.)
            val left = at()
            inks = parts.indices.map { ink(it) }
            to = part
            from = left ?: return
            way.snapTo(0f)
            words.snapTo(0f)
        }
        coroutineScope {
            launch { way.animateTo(1f, motion.tween(EnsydoTokens.duration.open, easing = Ease.Menu)) }
            launch { words.animateTo(1f, motion.tween(EnsydoTokens.duration.menuIn, easing = Ease.CssEaseOut)) }
        }
    }
}

/**
 * A place's views under its header: their [names], the [chosen] one on a pill that slides to the next
 * (XZb9lxV5), without a track. Upcoming's switch and Routines' (6zRmgfRH). [tag] is the row's test tag,
 * [tags] its parts'. Each part is as wide as its word and an equal share of the room left; words
 * too wide together (large text) get smaller together.
 */
@Composable
internal fun ViewTabs(names: List<String>, chosen: Int, tag: String, tags: List<String>, glide: TabGlide = remember { TabGlide() }, onPick: (Int) -> Unit) {
    val c = LocalColors.current
    val t = LocalFilterGround.current
    val tones = remember(t, c) { switchTones(t, c) }
    val motion = LocalMotion.current
    remember(glide) { glide.apply { start(chosen) } }
    LaunchedEffect(glide, chosen) { glide.go(chosen, motion) }
    BoxWithConstraints(Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = if (t == null) 0.dp else 6.dp, bottom = 8.dp)) {
        // (All of them as one line, which has a margin of its own.)
        val (style) = fitWords(listOf(names.joinToString("")), Type.rowMedium, maxWidth - PART_PAD * 2 * names.size)
        Layout(
            {
                names.forEachIndexed { i, name ->
                    Box(
                        Modifier
                            .heightIn(min = 38.dp)
                            // (To the finger it's 48 dp high: Compose widens a smaller target.)
                            .selectable(selected = i == chosen, interactionSource = null, indication = FocusRing, role = Role.Tab) { onPick(i) }
                            .testTag(tags[i]),
                        contentAlignment = Alignment.Center,
                    ) {
                        // (Its ink is read while drawing: a glide lays nothing out again.)
                        BasicText(name, style = style, maxLines = 1, color = { mix(tones.quiet, tones.ink, glide.ink(i)) })
                    }
                }
            },
            Modifier.fillMaxWidth().selectableGroup().testTag(tag).drawBehind {
                val (left, width) = glide.at() ?: return@drawBehind
                val at = Offset(left, 0f)
                val pill = Size(width, size.height)
                drawLift(tones.shadow, at, pill, tones.lift)
                drawRoundRect(tones.pill, at, pill, CornerRadius(size.height / 2f))
            },
        ) { words, k ->
            val pad = PART_PAD.roundToPx()
            val own = words.map { it.maxIntrinsicWidth(Constraints.Infinity) + pad * 2 }
            val spare = k.maxWidth - own.sum()
            // (To whole pixels, which add up to the row's width.)
            val ends = own.runningFold(0) { sum, w -> sum + w }.mapIndexed { i, sum -> sum + spare * i / own.size }
            val placed = words.mapIndexed { i, w -> w.measure(Constraints.fixedWidth((ends[i + 1] - ends[i]).coerceAtLeast(0))) }
            glide.parts = placed.indices.map { Offset(ends[it].toFloat(), placed[it].width.toFloat()) }
            layout(k.maxWidth, placed.maxOf { it.height }) { placed.forEachIndexed { i, p -> p.place(ends[i], 0) } }
        }
    }
}

/** A [ViewTabs]' colours: its [pill] with [lift] of the islands' [shadow], the word on it and those beside it. */
@Immutable
internal class SwitchTones(val pill: Color, val lift: Float, val shadow: List<ShadowLayer>, val ink: Color, val quiet: Color)

/** The switch's colours on the header [t], whose chosen filters have the same ground; null: on the page. */
internal fun switchTones(t: HeaderTones?, c: EnsydoColors): SwitchTones =
    if (t == null) SwitchTones(c.muted, 0f, c.shadowIsland, c.foreground, c.mutedForeground)
    else SwitchTones(t.chosen, t.chosenLift, c.shadowIsland, t.ink.readOn(t.chosen, c.foreground), t.quiet)

/** Beside a word in its part, at least. */
private val PART_PAD = 8.dp
