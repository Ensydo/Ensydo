package com.ensydo.nativeapp.links

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.ui.Chrome

/**
 * What stands over the pages makes way for the place a link opened, which would open unseen behind
 * it: Browse and the bar's other cards, the menus and search at once; an open task card saves and
 * closes first ([shutCard]: whether it has to), unless the link leads to that very task. Then the
 * link's own task opens ([openTask]), or its routine's details (a routine's reminder). The link waits in [LinkOpener.arrival] until then, so a turned
 * phone or a later link meanwhile loses nothing. Sheets stay: they may hold something typed.
 */
// @feature:views.url-links
@Composable
internal fun LinkArrival(ui: Chrome, links: LinkOpener, shutCard: (Boolean) -> Unit, openTask: (TaskRow) -> Unit) {
    val arrival by links.arrival.collectAsState()
    LaunchedEffect(arrival) {
        if (arrival == null) return@LaunchedEffect
        ui.barCard = null
        ui.headerMenu = null
        ui.holdMenu = false
        ui.searchLifted = false
    }
    // Asked to shut: a card opened by the closing one closes too, also the link's own task's, and opens again.
    var waits by remember { mutableStateOf(false) }
    LaunchedEffect(arrival, ui.card?.nonce) {
        val link = arrival
        val open = ui.card
        // (A card that's closing already is waited for, also the link's own task's.)
        val shown = open != null && open.task?.id == link?.task?.id && link?.task != null && !open.hand.leaving && !waits
        waits = link != null && open != null && !shown
        shutCard(waits)
        if (link == null || (open != null && !shown)) return@LaunchedEffect
        if (open == null) link.task?.let(openTask)
        // @feature:habits.reminders
        link.routine?.let { ui.openRoutine = it }
        links.arrived(link)
    }
}
