package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R

/**
 * A page still waiting for the core's first frame (SMWFkjgF): a stock M3 spinner where its rows
 * will be. Never for a page that is really empty: that one has its frame.
 */
@Composable
fun PageLoading(modifier: Modifier = Modifier) {
    val label = stringResource(R.string.loading)
    Box(modifier.fillMaxWidth().padding(top = 48.dp).semantics { contentDescription = label }.testTag("page-loading"), contentAlignment = Alignment.TopCenter) {
        LoadingSpinner()
    }
}

/** The stock spinner. With animations off it stands still (a quarter ring), as an endless spin would never let the screen settle. */
@Composable
fun LoadingSpinner(modifier: Modifier = Modifier) {
    val c = LocalColors.current
    val sized = modifier.size(28.dp)
    if (LocalMotion.current.reduced) {
        CircularProgressIndicator({ 0.25f }, sized, color = c.primary, trackColor = c.border, strokeWidth = 3.dp)
    } else {
        CircularProgressIndicator(sized, color = c.primary, trackColor = c.border, strokeWidth = 3.dp)
    }
}
