package com.ensydo.nativeapp.ui

import androidx.compose.runtime.staticCompositionLocalOf
import com.ensydo.nativeapp.screens.bar.BarChoice
import com.ensydo.nativeapp.screens.bar.ChoiceKind

/**
 * The bottom bar trial ([DevSwitches.BarTrial]): Inbox, Today, Upcoming and Browse, the same for
 * everyone, with the + beside the pill ([BarShape.Beside]). Search is in every page's header
 * ([LocalPageSearch]) and at the top of Browse. Only here, not in the core: its bar screen has the
 * web's four slots (bar.rs `SLOT_COUNT`), and the trial leaves the stored ones as they are.
 */
object BarTrial {
    val PLACES = listOf(
        BarChoice("inbox", ChoiceKind.Inbox),
        BarChoice("today", ChoiceKind.View),
        BarChoice("upcoming", ChoiceKind.View),
    )
}

/** Opens search from a page's header; null: the header has no search button (the bar has Search). */
val LocalPageSearch = staticCompositionLocalOf<(() -> Unit)?> { null }
