package com.ensydo.nativeapp.ui

import android.view.View
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.compose.ui.test.onNodeWithTag
import org.junit.Assert.assertEquals

/** With TalkBack a finger on the middle of [tag] finds it: nothing invisible lies over it ([overLayer]). */
fun ComposeTestRule.assertTouchFinds(view: View, tag: String) {
    val node = onNodeWithTag(tag).fetchSemanticsNode()
    assertEquals("what a finger on $tag finds", node.id, touched(view, node.boundsInRoot.center))
}

/**
 * The id of the node TalkBack's focus goes to for a finger at [at], null for none. Compose's own
 * answer for its [view] (`LocalView`), which it keeps internal.
 */
fun ComposeTestRule.touched(view: View, at: Offset): Int? {
    val delegate = view.javaClass.getDeclaredField("composeAccessibilityDelegate").apply { isAccessible = true }.get(view)!!
    val hit = delegate.javaClass.methods.single { it.name.startsWith("hitTestSemanticsAt") }
    return (runOnIdle { hit.invoke(delegate, at.x, at.y) } as Int).takeIf { it != Int.MIN_VALUE }
}
