package com.ensydo.nativeapp.screens.routines

import androidx.compose.runtime.Composable
import com.ensydo.nativeapp.ui.ColorPick
import com.ensydo.nativeapp.ui.ColorSwatches
import com.ensydo.nativeapp.ui.IconChooser
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.SheetGroup

/*
 * The routine's icon and colour (`HabitEditor.svelte`'s `chooser` on a phone): the colours
 * (`ColorSwatches.svelte`), then the icons or the emoji (`IconChooser.svelte`, `IconPicker.svelte`,
 * `EmojiPicker.svelte`). What's picked is a change the core applies; the catalogues are the app's
 * assets (`Icons`).
 */

/** The colours, then the icon: the editor's Icon and colour page. */
@Composable
fun IconAndColor(model: RoutineEditorModel, change: (EditorChange) -> Unit) {
    val ink = LocalColors.current.routineInk(model.draft.color)
    SheetGroup {
        ColorSwatches(model.colors) { pick ->
            change(
                when (pick) {
                    is ColorPick.Swatch -> EditorChanges.color(pick.color)
                    ColorPick.Custom -> EditorChanges.customColor()
                    is ColorPick.Hue -> EditorChanges.hue(pick.hue)
                    is ColorPick.Soft -> EditorChanges.soft(pick.soft)
                },
            )
        }
    }
    SheetGroup {
        IconChooser(model.draft.icon, ink.icon) { icon ->
            change(
                when {
                    icon == null -> EditorChanges.noIcon()
                    icon.startsWith("emoji:") -> EditorChanges.emoji(icon.removePrefix("emoji:"))
                    else -> EditorChanges.lucide(icon.removePrefix("lucide:"))
                },
            )
        }
    }
}
