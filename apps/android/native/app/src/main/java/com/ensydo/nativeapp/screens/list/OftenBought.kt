package com.ensydo.nativeapp.screens.list

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AssistChip
import androidx.compose.material3.AssistChipDefaults
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.Plus
import com.ensydo.nativeapp.ui.tokens.Radii

/**
 * "You often buy" under a shopping list (the web's `OftenBought.svelte`): what was ticked here
 * again and again and isn't on the list now ([titles], the core's), one tap puts it back.
 */
// @feature:lists.shopping
@Composable
internal fun OftenBought(titles: List<String>, onAdd: (String) -> Unit, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    Column(modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 24.dp, bottom = 8.dp).testTag("often-bought")) {
        Txt(stringResource(R.string.often_bought), Type.label, c.mutedForeground, Modifier.padding(bottom = 4.dp).semantics { heading() })
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for (title in titles) {
                val spoken = stringResource(R.string.often_bought_add, title)
                AssistChip(
                    onClick = { onAdd(title) },
                    label = { Txt(title, Type.row, c.foreground, Modifier.clearAndSetSemantics { contentDescription = spoken }) },
                    leadingIcon = { Ico(LucidePaths.Plus, c.mutedForeground, 16.dp) },
                    modifier = Modifier.testTag("often-$title"),
                    shape = RoundedCornerShape(Radii.radiusControl),
                    border = null,
                    colors = AssistChipDefaults.assistChipColors(containerColor = c.fillQuiet),
                )
            }
        }
    }
}
