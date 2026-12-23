package com.ensydo.nativeapp.screens.onboarding

import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.Banner
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.lucide.Sparkles

/**
 * At the top of a tour's first list (the web's ShowcaseBanner, one design with every other
 * banner): End the tour puts its area, every list of it and its filter in the trash in one tap,
 * with Undo ([onEnd], the core's `endTour`).
 */
// @feature:onboarding.tour
@Composable
fun TourBanner(onEnd: () -> Unit) {
    Banner(
        title = stringResource(R.string.showcase_remove_desc),
        detail = null,
        onClose = null,
        modifier = Modifier.padding(horizontal = 16.dp).padding(bottom = 12.dp).testTag("showcase-banner"),
        action = stringResource(R.string.showcase_remove) to onEnd,
        offer = true,
        icon = LucidePaths.Sparkles,
    )
}
