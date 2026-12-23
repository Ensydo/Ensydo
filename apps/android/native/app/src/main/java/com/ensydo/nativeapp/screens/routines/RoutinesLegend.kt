package com.ensydo.nativeapp.screens.routines

import androidx.annotation.StringRes
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.EnsydoColors
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.SheetTitle
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.Flame
import com.ensydo.nativeapp.ui.lucide.SkipForward
import com.ensydo.nativeapp.ui.tokens.FontWeights

/**
 * What the Routines page's marks mean (the web's `RoutinesLegend.svelte`, its phone sheet): the
 * days' fills, Avoid's days, the kinds, the streak and the check. The days are drawn with the
 * page's own [DayMark], in a sample routine colour, so the legend can't drift from what it explains.
 */
// @feature:habits.sidebar
@Composable
internal fun RoutinesLegendSheet(visible: Boolean, onDismiss: () -> Unit) {
    val nav = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
    EnsydoSheet(visible = visible, onDismiss = onDismiss) {
        Column(Modifier.verticalScroll(rememberScrollState()).testTag("routines-legend-sheet")) {
            SheetTitle(stringResource(R.string.routines_legend))
            RoutinesLegend(Modifier.padding(horizontal = 20.dp))
            Spacer(Modifier.height(nav + 12.dp))
        }
    }
}

/** A sample day, as the legend draws it. */
private enum class Sample(val state: String, val today: Boolean = false, val pie: Int? = null) {
    Done("done"),

    // Two of three: 240°.
    Partial("partial", pie = 240),
    Missed("missed"),
    Skipped("skipped"),
    Off("off"),
    Today("open", today = true),
    Kept("kept"),
    Slip("slip"),
    Over("over"),
}

/** The legend itself: stateless, for the sheet, previews and the screenshot test. */
@Composable
internal fun RoutinesLegend(modifier: Modifier = Modifier) {
    val c = LocalColors.current
    // A sample routine colour, so fills and pies show (the web's blue).
    val ink = c.routineInk("blue")
    Column(modifier.fillMaxWidth().testTag("routines-legend"), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Part(R.string.routines_legend_days) {
            Day(Sample.Done, R.string.routines_legend_done, ink, c)
            Day(Sample.Partial, R.string.routines_legend_partial, ink, c)
            Day(Sample.Missed, R.string.routines_legend_missed, ink, c)
            Day(Sample.Skipped, R.string.routines_legend_skipped, ink, c)
            Day(Sample.Off, R.string.routines_legend_off, ink, c)
            Day(Sample.Today, R.string.routines_legend_today, ink, c)
            Txt(stringResource(R.string.routines_legend_tap), Type.xs, c.mutedForeground, maxLines = 3)
        }
        Part(R.string.routines_legend_avoid) {
            Day(Sample.Kept, R.string.routines_legend_kept, ink, c)
            Day(Sample.Slip, R.string.routines_legend_slip, ink, c)
            Day(Sample.Over, R.string.routines_legend_over, ink, c)
        }
        Part(R.string.routines_legend_kinds) {
            for ((kind, text) in KINDS) {
                val color = c.kindColor(kind)
                val label = kindLabel(kind)
                val rest = stringResource(text)
                Line({ Ico(kindIcon(kind), color, 16.dp) }) {
                    BasicText(
                        buildAnnotatedString {
                            withStyle(SpanStyle(color = color, fontWeight = FontWeights.fontMedium)) { append(label) }
                            withStyle(SpanStyle(color = c.foreground)) { append(" · $rest") }
                        },
                        style = Type.body,
                    )
                }
            }
        }
        Part(R.string.routines_legend_more) {
            Line({ Ico(LucidePaths.Flame, c.warning, 16.dp) }) { Words(R.string.routines_legend_streak, c) }
            // Today's check, as a card draws it before it's ticked.
            Line({ Box(Modifier.size(24.dp).border(2.dp, ink.mark, CircleShape)) }) { Words(R.string.routines_legend_check, c) }
        }
    }
}

private val KINDS = listOf(
    "build" to R.string.routines_legend_build,
    "avoid" to R.string.routines_legend_avoid_kind,
    "chore" to R.string.routines_legend_chore,
)

@Composable
private fun Part(@StringRes title: Int, rows: @Composable () -> Unit) {
    val c = LocalColors.current
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Txt(stringResource(title), Type.label, c.mutedForeground, Modifier.semantics { heading() })
        rows()
    }
}

/** A row: its mark in a 24 dp box, then its words. */
@Composable
private fun Line(mark: @Composable () -> Unit, words: @Composable () -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Box(Modifier.size(24.dp), contentAlignment = Alignment.Center) { mark() }
        Box(Modifier.weight(1f)) { words() }
    }
}

@Composable
private fun Words(@StringRes text: Int, c: EnsydoColors) = Txt(stringResource(text), Type.body, c.foreground, maxLines = 3)

@Composable
private fun Day(s: Sample, @StringRes text: Int, ink: RoutineInk, c: EnsydoColors) {
    val kind = if (s == Sample.Kept || s == Sample.Slip || s == Sample.Over) "avoid" else "build"
    Line({
        DayMark(RoutineDay("", s.state, s.pie), s.today, kind, ink, c, 24.dp, DayShape) {
            when (s) {
                Sample.Skipped -> Ico(LucidePaths.SkipForward, c.subtleForeground, 13.dp, stroke = 2.25f)
                Sample.Done -> Ico(LucidePaths.Check, ink.on, 14.dp, stroke = 3f)
                else -> Unit
            }
        }
    }) { Words(text, c) }
}
