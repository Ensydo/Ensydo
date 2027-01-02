package com.ensydo.nativeapp.testing

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.junit4.ComposeContentTestRule
import androidx.compose.ui.test.onNodeWithTag
import com.ensydo.nativeapp.notes.await
import com.github.takahirom.roborazzi.captureRoboImage

/**
 * Pictures [content] once [there] is on the screen, and fails when it never comes. For what reads
 * its model through the core (`rememberCoreScreen`, on another thread): `captureRoboImage(path) { }`
 * doesn't wait for that and sometimes pictured the page without its rows (aANPPMy5).
 */
fun ComposeContentTestRule.pictureOnce(there: SemanticsMatcher, path: String, content: @Composable () -> Unit) {
    setContent { Box(Modifier.testTag("pictured")) { content() } }
    await { onAllNodes(there).fetchSemanticsNodes().isNotEmpty() }
    onNodeWithTag("pictured").captureRoboImage(path)
}
