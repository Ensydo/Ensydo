package com.ensydo.nativeapp.testing

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalCursorBlinkEnabled
import androidx.compose.ui.test.junit4.ComposeContentTestRule

/**
 * [ComposeContentTestRule.setContent] for a picture with a focused field: its caret is always
 * there. It blinks with the test's clock (500 ms on, 500 ms off), which every turn of a wait moves
 * on, so a busy machine took the picture without it (9E1dNVU9).
 */
fun ComposeContentTestRule.setContentStillCaret(content: @Composable () -> Unit) = setContent {
    CompositionLocalProvider(LocalCursorBlinkEnabled provides false, content = content)
}
