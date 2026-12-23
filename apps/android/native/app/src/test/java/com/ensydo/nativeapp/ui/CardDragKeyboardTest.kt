package com.ensydo.nativeapp.ui

import android.view.View
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The new task's card dragged by its grip while the keyboard is up: the drag closes the keyboard. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class CardDragKeyboardTest {
    private val compose = createComposeRule()

    // Robolectric needs the activity the compose rule starts known to the package manager.
    private val activity = object : ExternalResource() {
        override fun before() {
            val app = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>()
            org.robolectric.Shadows.shadowOf(app.packageManager)
                .addActivityIfNotPresent(android.content.ComponentName(app, androidx.activity.ComponentActivity::class.java))
        }
    }

    @get:Rule
    val chain: RuleChain = RuleChain.outerRule(activity).around(compose)

    private lateinit var view: View

    private fun keyboard(px: Int) {
        compose.runOnUiThread {
            val ime = WindowInsetsCompat.Builder().setInsets(WindowInsetsCompat.Type.ime(), Insets.of(0, 0, 0, px)).build()
            ViewCompat.dispatchApplyWindowInsets(view, ime)
        }
        compose.waitForIdle()
    }

    private fun show() {
        compose.setContent {
            EnsydoTheme {
                view = LocalView.current
                Box(Modifier.fillMaxSize()) {
                    TaskCardOverlay(
                        req = CardRequest(null, CardOrigin.Plus(Offset(1000f, 2500f))),
                        listName = "Inbox",
                        inInbox = true,
                        rowRect = { null },
                        onSave = {},
                        onRename = { _, _ -> },
                        onDone = {},
                        onCheckOff = {},
                        onUncheck = {},
                    )
                }
            }
        }
        compose.waitForIdle()
    }

    private fun grip() = compose.onNodeWithTag("card-grip", useUnmergedTree = true).fetchSemanticsNode().boundsInRoot.center

    // The keyboard closed under the drag and the card fell away from the finger with it.
    // @feature:tasks.add
    @Test
    fun theCardStaysUnderTheFingerAsTheDragClosesTheKeyboard() {
        show()
        val low = grip().y
        keyboard(900)
        val at = grip()
        assertTrue("on the keyboard: ${at.y}, without it $low", at.y < low - 400f)
        compose.onRoot().performTouchInput { down(at); moveBy(Offset(0f, -120f)) }
        compose.waitForIdle()
        val dragged = grip().y
        assertTrue(dragged < at.y)
        keyboard(0)
        assertEquals(dragged, grip().y, 1f)
        // Back down where it was, let go: it settles to its place without the keyboard.
        compose.onRoot().performTouchInput { moveBy(Offset(0f, 110f)); advanceEventTime(500); moveBy(Offset(0f, 1f)); up() }
        compose.waitForIdle()
        assertEquals(low, grip().y, 1f)
    }
}
