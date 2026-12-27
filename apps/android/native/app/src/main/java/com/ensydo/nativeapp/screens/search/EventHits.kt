package com.ensydo.nativeapp.screens.search

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.calendar.EventSheet
import com.ensydo.nativeapp.screens.calendar.clock
import com.ensydo.nativeapp.screens.calendar.heldEvent
import com.ensydo.nativeapp.screens.routines.dayLabel
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.PressBox
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.EnsydoTokens

/** When it is (`eventWhen`): "Tomorrow 09:00", "Friday", "3 Dec" (all-day ones without a time). */
@Composable
internal fun eventWhen(e: EventHit): String {
    val day = dayLabel(e.date, e.days, e.thisYear)
    return e.start?.let { "$day ${clock(it)}" } ?: day
}

/** A found event: its calendar's dot, its title and when; a tap opens its details. */
// @feature:search.events
@Composable
internal fun EventHitRow(e: EventHit, onOpen: () -> Unit) {
    val c = LocalColors.current
    val tone = c.tone(e.color) ?: c.tone("blue")!!
    PressBox(
        onClick = onOpen,
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("search-event"),
        shape = RoundedCornerShape(EnsydoTokens.radius.row),
        contentAlignment = Alignment.CenterStart,
    ) {
        Row(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(20.dp), contentAlignment = Alignment.Center) { Box(Modifier.size(8.dp).background(tone.fill, CircleShape)) }
            Spacer(Modifier.width(12.dp))
            Txt(e.title.ifEmpty { stringResource(R.string.untitled) }, Type.row, c.foreground, Modifier.weight(1f))
            Spacer(Modifier.width(8.dp))
            Txt(eventWhen(e), Type.xs.copy(fontFeatureSettings = "tnum"), c.mutedForeground)
        }
    }
}

/** The details of the event a search opened, in their sheet over whatever is under the search. */
// @feature:search.events
@Composable
fun SearchEventSheet(search: SearchViewModel) {
    val open by search.openEvent.collectAsState()
    EventSheet(open, { key -> heldEvent(key, search.events::hold, search.events::release) }, search.events::makeTask, onDismiss = search::closeEvent)
}
