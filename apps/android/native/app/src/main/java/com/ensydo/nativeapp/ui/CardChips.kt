package com.ensydo.nativeapp.ui

import androidx.compose.ui.draw.clip
import androidx.compose.foundation.clickable
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.FlowRowScope
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.CardFacts
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.WhenChip
import com.ensydo.nativeapp.ui.lucide.Bell
import com.ensydo.nativeapp.ui.lucide.CalendarDays
import com.ensydo.nativeapp.ui.lucide.Flag
import com.ensydo.nativeapp.ui.lucide.Hourglass
import com.ensydo.nativeapp.ui.lucide.MessageSquare
import com.ensydo.nativeapp.ui.lucide.Pin
import com.ensydo.nativeapp.ui.lucide.RefreshCw
import com.ensydo.nativeapp.ui.lucide.Sofa
import com.ensydo.nativeapp.ui.lucide.Tag
import com.ensydo.nativeapp.ui.tokens.Radii

/**
 * What's set on the task, over the card's band (`TaskDetailFooter.svelte` `chips`, phone): the
 * When chip, Pinned, the priority, the tags and the comments, wrapping 6 apart. Nothing set:
 * nothing (no placeholders; unset things are in the band and ⋯).
 */
// @feature:tasks.open-details
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun CardChips(facts: CardFacts, modifier: Modifier = Modifier, onWhen: (() -> Unit)? = null) {
    val c = LocalColors.current
    val words = currentRowWords()
    FlowRow(
        modifier.testTag("detail-chips"),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        facts.whenChip?.let { w ->
            // Its colours are fixed whatever the accent: red when late, blue when it starts today.
            val (fg, bg) = when (facts.tone) {
                "late" -> c.destructive to c.destructive.copy(alpha = 0.10f)
                "now" -> c.info to c.info.copy(alpha = 0.10f)
                else -> c.mutedForeground to c.fillQuiet
            }
            Chip(bg, "when-chip", onWhen) { WhenParts(w, fg, words) }
        }
        if (facts.pinned) {
            Chip(c.fillQuiet, "detail-pinned") {
                Ico(LucidePaths.Pin, c.mutedForeground, ICON.dp)
                Txt(stringResource(R.string.group_pinned), Type.body, c.foreground)
            }
        }
        c.priority(facts.priority)?.let { flag ->
            Chip(c.fillQuiet, "detail-priority") {
                Ico(LucidePaths.Flag, flag, ICON.dp, fillAlpha = 1f)
                Txt(stringResource(priorityLabel(facts.priority)), Type.body, c.foreground)
            }
        }
        if (facts.tags.isNotEmpty()) {
            Chip(c.fillQuiet, "detail-tags") {
                Ico(LucidePaths.Tag, c.mutedForeground, ICON.dp)
                Txt(facts.tags.joinToString(" "), Type.body, c.foreground, Modifier.weight(1f, fill = false))
            }
        }
        if (facts.comments > 0) {
            // Tinted while some are new.
            val fg = if (facts.unread) c.primaryText else c.mutedForeground
            Chip(if (facts.unread) c.primary.copy(alpha = 0.12f) else c.fillQuiet, "comments-jump") {
                Ico(LucidePaths.MessageSquare, fg, ICON.dp, fillAlpha = if (facts.unread) 1f else 0f)
                Txt(facts.comments.toString(), Type.body, if (facts.unread) c.primaryText else c.foreground)
            }
        }
    }
}

/** `DueEditor.svelte`'s trigger: the start (or Someday), "→" and the deadline, its repeat and bell. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun FlowRowScope.WhenParts(w: WhenChip, fg: Color, words: RowWords) {
    val c = LocalColors.current
    val start = w.start
    when {
        start != null || w.someday -> {
            Ico(if (start == null) LucidePaths.Sofa else LucidePaths.CalendarDays, fg, ICON.dp)
            Txt(start?.let { words.span(it, w.ends, w.lastDay) } ?: stringResource(R.string.view_someday), Type.body, fg, maxLines = 2)
            w.deadline?.let { d ->
                Txt("→", Type.body, c.mutedForeground)
                Ico(LucidePaths.Hourglass, fg, ICON.dp)
                Txt(words.deadline(d, w.left), Type.body, fg, maxLines = 2)
            }
        }
        w.deadline != null -> {
            Ico(LucidePaths.Hourglass, fg, ICON.dp)
            val said = words.deadline(w.deadline, w.left)
            Txt(if (w.dueBy) stringResource(R.string.due_by, said) else said, Type.body, fg, maxLines = 2)
        }
    }
    if (w.repeat) Ico(LucidePaths.RefreshCw, fg, ICON.dp)
    if (w.bell) Ico(LucidePaths.Bell, fg, ICON.dp)
}

/**
 * The phone chip (`chip(true)`): 32 tall at least, 12 + the border's 1 in, the pill's corners.
 * Its parts wrap inside it when they don't fit on a line (`flex-wrap whitespace-normal`).
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Chip(bg: Color, tag: String, onClick: (() -> Unit)? = null, content: @Composable FlowRowScope.() -> Unit) {
    val shape = RoundedCornerShape(Radii.radiusPill)
    FlowRow(
        Modifier
            .heightIn(min = 32.dp)
            .then(if (onClick != null) Modifier.clip(shape).clickable(onClick = onClick) else Modifier)
            .background(bg, shape)
            .padding(horizontal = 13.dp, vertical = 5.dp)
            .testTag(tag),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp, Alignment.CenterVertically),
        itemVerticalAlignment = Alignment.CenterVertically,
        content = content,
    )
}

private fun priorityLabel(p: Int) = when (p) {
    3 -> R.string.priority_high
    2 -> R.string.priority_medium
    else -> R.string.priority_low
}

/** The chips' icons (size-3.5). */
private const val ICON = 14
