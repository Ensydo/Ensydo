package com.ensydo.nativeapp.ui

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import com.ensydo.nativeapp.R

/** ⋮'s Shopping list, checked while the list is one ([on]): what's added goes under its group of the shop. */
// @feature:lists.shopping
@Composable
internal fun ShoppingListRow(on: Boolean, onSet: (Boolean) -> Unit) {
    MenuRow(
        ListIcons.byName["shopping-cart"],
        stringResource(R.string.shopping_list),
        tag = "list-shopping",
        modifier = Modifier.semantics { toggleableState = ToggleableState(on) },
        end = if (on) ({ PickedCheck() }) else null,
    ) { onSet(!on) }
}
