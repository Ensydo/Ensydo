package com.ensydo.nativeapp.screens.updates

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.ui.Choice
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.lucide.Bell
import com.ensydo.nativeapp.ui.lucide.Sparkles

/** The Updates tool's tabs (MainPane.svelte's `updates-tabs`): For you, Reminders. */
enum class UpdatesTab(val id: String, val route: Route) {
    ForYou("updates", Route.Updates),
    Reminders("reminders", Route.Reminders),
}

/** The tabs over each of the Updates tool's pages (`updates-tabs-<id>`); another tab takes this one's place. */
// @feature:updates.for-you
@Composable
fun UpdatesTabs(on: UpdatesTab, onTab: (UpdatesTab) -> Unit) {
    val c = LocalColors.current
    val forYou = stringResource(R.string.updates_for_you)
    val reminders = stringResource(R.string.tool_reminders)
    Box(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)) {
        Choice(
            options = UpdatesTab.entries.map { it.id },
            on = on.id,
            tag = "updates-tabs",
            label = { if (it == UpdatesTab.ForYou.id) forYou else reminders },
            icon = { (if (it == UpdatesTab.ForYou.id) LucidePaths.Sparkles else LucidePaths.Bell) to c.mutedForeground },
            onPick = { id -> UpdatesTab.entries.firstOrNull { it.id == id }?.let(onTab) },
        )
    }
}
