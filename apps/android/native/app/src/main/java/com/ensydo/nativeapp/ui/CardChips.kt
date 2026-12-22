package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Row
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.contentDescription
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
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.ensydo.nativeapp.CardAssignee
import com.ensydo.nativeapp.ui.lucide.User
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
import com.ensydo.nativeapp.ui.tokens.TextSizes

/**
 * What's set on the task, over the card's band (`TaskDetailFooter.svelte` `chips`, phone): the
 * When chip, Pinned, the priority, the assignee, the tags and the comments, wrapping 6 apart. Nothing set:
 * nothing (no placeholders; unset things are in the band and ⋯).
 */
// @feature:tasks.open-details
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun CardChips(
    facts: CardFacts,
    modifier: Modifier = Modifier,
    onWhen: (() -> Unit)? = null,
    /** The tags chip: the tag sheet. */
    onTags: (() -> Unit)? = null,
    /** The assignee chip: the member picker (null where the list doesn't let the user assign). */
    onAssignee: (() -> Unit)? = null,
    /** The priority chip: the priority picker. */
    onPriority: (() -> Unit)? = null,
    /** The comments chip: to the first new one, else to the field to write in (the web's `jumpToComments`). */
    onComments: (() -> Unit)? = null,
) {
    val c = LocalColors.current
    val words = currentRowWords()
    // The icons are 14 px of a rem on the web, so they grow with the text size: sp, not dp.
    val icon = with(LocalDensity.current) { ICON.sp.toDp() }
    val face = with(LocalDensity.current) { AVATAR.sp.toDp() }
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
            Chip(bg, "when-chip", onWhen) { WhenParts(w, fg, words, icon) }
        }
        if (facts.pinned) {
            Chip(c.fillQuiet, "detail-pinned") {
                Ico(LucidePaths.Pin, c.mutedForeground, icon)
                Txt(stringResource(R.string.group_pinned), Type.body, c.foreground)
            }
        }
        c.priority(facts.priority)?.let { flag ->
            Chip(c.fillQuiet, "detail-priority", onPriority) {
                Ico(LucidePaths.Flag, flag, icon, fillAlpha = 1f)
                Txt(stringResource(priorityLabel(facts.priority)), Type.body, c.foreground)
            }
        }
        facts.assignee?.let { a ->
            Chip(c.fillQuiet, "detail-assignee", onAssignee) {
                MemberAvatar(a, face)
                // The core's name as is (none without a shared profile: the avatar alone).
                if (a.name.isNotEmpty()) Txt(a.name, Type.body, c.foreground, Modifier.weight(1f, fill = false))
            }
        }
        if (facts.tags.isNotEmpty()) {
            Chip(c.fillQuiet, "detail-tags", onTags) {
                Ico(LucidePaths.Tag, c.mutedForeground, icon)
                Txt(facts.tags.joinToString(" "), Type.body, c.foreground, Modifier.weight(1f, fill = false))
            }
        }
        if (facts.comments > 0) {
            // Tinted while some are new.
            val fg = if (facts.unread) c.primaryText else c.mutedForeground
            Chip(if (facts.unread) c.primary.copy(alpha = 0.12f) else c.fillQuiet, "comments-jump", onComments, stringResource(R.string.comments_show, facts.comments)) {
                Ico(LucidePaths.MessageSquare, fg, icon, fillAlpha = if (facts.unread) 1f else 0f)
                Txt(facts.comments.toString(), Type.body, if (facts.unread) c.primaryText else c.foreground)
            }
        }
    }
}

/** `DueEditor.svelte`'s trigger: the start (or Someday), "→" and the deadline, its repeat and bell. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun FlowRowScope.WhenParts(w: WhenChip, fg: Color, words: RowWords, icon: Dp) {
    val c = LocalColors.current
    val start = w.start
    when {
        start != null || w.someday -> {
            val said = start?.let { words.span(it, w.ends, w.lastDay) } ?: stringResource(R.string.view_someday)
            Said(if (start == null) LucidePaths.Sofa else LucidePaths.CalendarDays, said, fg, icon)
            w.deadline?.let { d ->
                Txt("→", Type.body, c.mutedForeground)
                Said(LucidePaths.Hourglass, words.deadline(d, w.left), fg, icon, "deadline")
            }
        }
        w.deadline != null -> {
            val said = words.deadline(w.deadline, w.left)
            Said(LucidePaths.Hourglass, if (w.dueBy) stringResource(R.string.due_by, said) else said, fg, icon)
        }
    }
    if (w.repeat) Ico(LucidePaths.RefreshCw, fg, icon)
    if (w.bell) Ico(LucidePaths.Bell, fg, icon)
}

/** An icon and its words, which stay on one line together when the chip's parts wrap. */
@Composable
private fun Said(glyph: List<String>, said: String, fg: Color, icon: Dp, tag: String = "start") {
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
        Ico(glyph, fg, icon, modifier = Modifier.testTag("when-glyph-$tag"))
        Txt(said, Type.body, fg, Modifier.weight(1f, fill = false).testTag("when-words-$tag"), maxLines = 2)
    }
}

/**
 * The phone chip (`chip(true)`): 32 tall at least, 12 + the border's 1 in, the pill's corners.
 * Its parts wrap inside it when they don't fit on a line (`flex-wrap whitespace-normal`).
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Chip(bg: Color, tag: String, onClick: (() -> Unit)? = null, label: String? = null, content: @Composable FlowRowScope.() -> Unit) {
    val shape = RoundedCornerShape(Radii.radiusPill)
    FlowRow(
        Modifier
            .heightIn(min = 32.dp)
            .then(if (onClick != null) Modifier.clip(shape).clickable(onClick = onClick) else Modifier)
            .background(bg, shape)
            .padding(horizontal = 13.dp, vertical = 5.dp)
            .testTag(tag)
            .then(if (label != null) Modifier.semantics { contentDescription = label } else Modifier),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp, Alignment.CenterVertically),
        itemVerticalAlignment = Alignment.CenterVertically,
        content = content,
    )
}

/** `MemberAvatar.svelte`: the picture, else the letters (10, semibold) on their colour, else the person glyph. */
@Composable
private fun MemberAvatar(a: CardAssignee, size: Dp) {
    val c = LocalColors.current
    val m = Modifier.size(size).clip(CircleShape)
    val picture = a.picture
    when {
        picture != null -> Image(picture, null, m, contentScale = ContentScale.Crop)
        a.letters.isNotEmpty() -> {
            val tone = c.tintTone(a.color)
            Box(m.background(tone.solid), contentAlignment = Alignment.Center) {
                Txt(a.letters, Type.label.copy(fontSize = TextSizes.textTiny, lineHeight = TextSizes.textTiny), tone.onText)
            }
        }
        else -> Box(m.background(c.fillQuiet), contentAlignment = Alignment.Center) { Ico(LucidePaths.User, c.mutedForeground, size * 0.6f) }
    }
}

private fun priorityLabel(p: Int) = when (p) {
    3 -> R.string.priority_high
    2 -> R.string.priority_medium
    else -> R.string.priority_low
}

/** The assignee's avatar (size-5): a rem too, so it grows with the text. */
private const val AVATAR = 20

/** The chips' icons (size-3.5). */
private const val ICON = 14
