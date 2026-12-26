package com.ensydo.nativeapp.plan

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.Banner

/**
 * The plan's banners under a page's title (the web's `plan-notices.ts`, as its Play build shows
 * them: no prices, no link to pay), in the core's order. [onClose] gets a banner's key (its ✕),
 * [onOffer] the free trial's offer's button.
 */
@Immutable
data class PlanBannersView(
    val notices: List<PlanNotice>,
    val onClose: (String) -> Unit,
    val onOffer: () -> Unit,
) {
    /**
     * The banners on the screen (the web's `feedback.banners`, TtOIKumj): every problem, but only
     * one offer, the first; the next shows once it's closed.
     */
    val shown: List<PlanNotice> get() = notices.firstOrNull { it.offer }.let { first -> notices.filter { !it.offer || it === first } }

    /** One of them is an offer: the plan's goes before any other offer (where the account stands, `account`). */
    val offers: Boolean get() = notices.any { it.offer }
}

/** The plan's banners a [com.ensydo.nativeapp.ui.Page] shows under its title; null: none. */
val LocalPlanBanners = compositionLocalOf<PlanBannersView?> { null }

// @feature:billing.plan-notices
@Composable
fun PlanBanners(view: PlanBannersView, modifier: Modifier = Modifier) {
    if (view.notices.isEmpty()) return
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (n in view.shown) {
            val offer = n.action == "trial"
            Banner(
                said(n.message),
                said(n.detail).ifEmpty { null },
                onClose = { view.onClose(n.key) },
                modifier = Modifier.testTag("plan-notice-${n.key}"),
                // @feature:billing.trial
                action = if (offer) stringResource(R.string.notice_sync_offer_action) to view.onOffer else null,
                offer = n.offer,
            )
        }
    }
}
