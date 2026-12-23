package com.ensydo.nativeapp.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.lucide.ChartColumn

/**
 * The question whether to share anonymous usage statistics (pYYOGHqD; the web's
 * `usage-stats.svelte.ts` `#ask`), once the core says it's due (`Call::Usage`'s `ask`): Share is a
 * yes, its × a no. [onAnswer] gets which.
 */
@Immutable
data class UsageOfferView(val onAnswer: (Boolean) -> Unit)

/** The usage statistics' question a [Page] shows under its title; null: none. */
val LocalUsageOffer = compositionLocalOf<UsageOfferView?> { null }

// @feature:onboarding.usage-stats-offer
@Composable
fun UsageOffer(view: UsageOfferView, modifier: Modifier = Modifier) {
    Banner(
        stringResource(R.string.usage_offer),
        stringResource(R.string.usage_offer_detail),
        onClose = { view.onAnswer(false) },
        modifier = modifier.testTag("usage-offer"),
        action = stringResource(R.string.usage_offer_share) to { view.onAnswer(true) },
        offer = true,
        icon = LucidePaths.ChartColumn,
    )
}
