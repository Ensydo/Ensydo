package com.ensydo.nativeapp.screens.routines

import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.EmptyState
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PressBox
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.Plus
import com.ensydo.nativeapp.ui.tokens.FontWeights
import com.ensydo.nativeapp.ui.tokens.Radii

/** A routine to start from: its name and how often in words, and what the editor starts with. */
@Immutable
private data class RoutineIdea(
    val id: String,
    @StringRes val name: Int,
    @StringRes val often: Int,
    val icon: String,
    val color: String,
    val times: GivenTimes,
)

private val IDEAS = listOf(
    RoutineIdea("read", R.string.routine_idea_read, R.string.goal_label_daily, "book-open", "blue", GivenTimes(1, "day")),
    RoutineIdea("plants", R.string.routine_idea_plants, R.string.often_twice_week, "sprout", "green", GivenTimes(2, "week")),
    RoutineIdea("stretch", R.string.routine_idea_stretch, R.string.goal_label_daily, "dumbbell", "violet", GivenTimes(1, "day")),
)

/**
 * The Routines page without any (behind DevSwitches.BarTrial): what routines are, and three to
 * start from. A tap opens the editor filled in with one ([onPick]); it's made once it's saved.
 */
// @feature:habits.create
@Composable
internal fun RoutineIdeas(onPick: (RoutineGiven) -> Unit) {
    val c = LocalColors.current
    Column(Modifier.fillMaxWidth().testTag("routine-ideas")) {
        EmptyState(stringResource(R.string.habits_none), stringResource(R.string.habits_none_text))
        Column(Modifier.padding(start = 12.dp, end = 12.dp, top = 64.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            for (idea in IDEAS) {
                val name = stringResource(idea.name)
                PressBox(
                    onClick = { onPick(RoutineGiven(name, idea.icon, idea.color, idea.times)) },
                    modifier = Modifier.fillMaxWidth().heightIn(min = 60.dp).testTag("routine-idea-${idea.id}"),
                    shape = RoundedCornerShape(Radii.radiusCard),
                    fill = c.muted,
                ) {
                    Row(
                        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(14.dp),
                    ) {
                        RoutineIcon("lucide:${idea.icon}", c.routineInk(idea.color).icon, 24.dp)
                        Column(Modifier.weight(1f)) {
                            Txt(name, Type.rowTitle.copy(fontWeight = FontWeights.fontMedium), c.foreground, maxLines = 2)
                            Txt(stringResource(idea.often), Type.meta, c.mutedForeground, maxLines = 2)
                        }
                        Ico(LucidePaths.Plus, c.foreground, 24.dp)
                    }
                }
            }
        }
    }
}
