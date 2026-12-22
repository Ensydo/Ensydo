package com.ensydo.nativeapp.screens.list

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.res.stringResource
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.Chrome

/**
 * While a list that can get a section is on screen ([menus]; null: it can't), + held offers
 * Section: a new one at the list's end, its name to type in its heading (as a board's + Add
 * section, and the web's `listActions.addSection`).
 */
// @feature:tasks.add-hold-menu
@Composable
internal fun AddSectionHere(ui: Chrome, menus: SectionMenus?) {
    val name = stringResource(R.string.add_section)
    DisposableEffect(ui, menus, name) {
        val add: () -> Unit = { menus?.addAtEnd(name) }
        ui.addSection = if (menus != null) add else null
        onDispose { if (ui.addSection === add) ui.addSection = null }
    }
}
