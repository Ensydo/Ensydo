package com.ensydo.nativeapp.tips

import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.QuietAction
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import kotlin.math.abs
import kotlinx.coroutines.cancel

/**
 * A card of Settings › Help › Tips (the web's `help-cards.ts`): a faster way, and Try it, which
 * closes Settings and points the bubble at the real button ([anchor]). A card with [tip] counts
 * that tip as learned once tried.
 */
@Immutable
data class HelpCard(val id: String, @param:StringRes val title: Int, @param:StringRes val text: Int, val anchor: String, val tip: String? = null)

/** The phone's cards (the web's `helpCards` with the bar and touch): the mouse's aren't here. */
val helpCards: List<HelpCard> = listOf(
    HelpCard("add-drag", R.string.help_card_add_drag, R.string.help_card_add_drag_text, Tips.PLUS, "add-drag"),
    HelpCard("bar-slide", R.string.help_card_bar_slide, R.string.help_card_bar_slide_text, Tips.BROWSE, "bar-slide"),
    HelpCard("swipe", R.string.help_card_swipe, 0, Tips.TASK, "swipe"),
    HelpCard("long-press", R.string.help_card_long_press, R.string.help_card_long_press_text, Tips.TASK),
    HelpCard("quick-add", R.string.help_card_quick_add, R.string.help_card_quick_add_text, Tips.PLUS, "quick-add"),
)

/** A card's text (Swipe's says what each direction does now, then where to change it). */
@Composable
internal fun cardText(card: HelpCard): String =
    if (card.id == "swipe") swipeText() + " " + stringResource(R.string.help_card_swipe_more) else stringResource(card.text)

/** Settings › Help's Tips: a card per faster way, each with Try it ([Tips.point]). */
// @feature:onboarding.help-tips
internal fun LazyListScope.helpTips() {
    helpCards.forEachIndexed { i, card ->
        item(key = "help-card-${card.id}", contentType = "group") {
            HelpTipCard(card, if (i == 0) stringResource(R.string.help_tips) else null)
        }
    }
}

@Composable
private fun HelpTipCard(card: HelpCard, title: String?) {
    val c = LocalColors.current
    Group(title, modifier = Modifier.padding(bottom = 12.dp).testTag("help-card-${card.id}")) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Txt(stringResource(card.title), Type.rowMedium, c.foreground, maxLines = 2)
            Txt(cardText(card), Type.meta, c.mutedForeground, maxLines = Int.MAX_VALUE)
            QuietAction(stringResource(R.string.help_try), "help-try-${card.id}", modifier = Modifier.padding(top = 6.dp)) { Tips.point(card) }
        }
    }
}

/**
 * A long list with sections (4 and more) scrolled through a lot on one visit, three screens and
 * more: the jump menu would have gone there (the slow way of `go-sections`).
 */
@Composable
fun WatchLongScroll(state: LazyListState, sections: Int) {
    if (sections < 4) return
    LaunchedEffect(state) {
        var moved = 0
        var last: Int? = null
        snapshotFlow { state.firstVisibleItemIndex }.collect { i ->
            moved += abs(i - (last ?: i))
            last = i
            val screen = state.layoutInfo.visibleItemsInfo.size.coerceAtLeast(1)
            if (moved >= screen * 3) {
                Tips.slow("go-sections")
                cancel()
            }
        }
    }
}
