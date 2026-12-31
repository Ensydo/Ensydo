package com.ensydo.nativeapp.ui

import android.app.Application
import android.content.ComponentName
import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.View
import androidx.activity.ComponentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTextInputSelection
import androidx.compose.ui.test.requestFocus
import androidx.compose.ui.text.TextRange
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.testing.composeRule
import com.ensydo.nativeapp.testing.setContentStillCaret
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The cursor at the end of a text stands after its last letter, not on it (07mVP3vC). */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextInputTest {
    private val compose = composeRule()

    // Robolectric needs the activity the compose rule starts known to the package manager.
    private val activity = object : ExternalResource() {
        override fun before() {
            val app = ApplicationProvider.getApplicationContext<Application>()
            shadowOf(app.packageManager).addActivityIfNotPresent(ComponentName(app, ComponentActivity::class.java))
        }
    }

    @get:Rule
    val chain: RuleChain = RuleChain.outerRule(activity).around(compose)

    private lateinit var root: View

    private fun drawn(): IntArray {
        compose.waitForIdle()
        val shot = Bitmap.createBitmap(root.width, root.height, Bitmap.Config.ARGB_8888)
        compose.runOnUiThread { root.draw(Canvas(shot)) }
        return IntArray(shot.width * shot.height).also { shot.getPixels(it, 0, shot.width, 0, 0, shot.width, shot.height) }
    }

    @Test
    @Config(qualifiers = "w412dp-h400dp-420dpi")
    fun theCursorCoversNoLetter() {
        // (Longer than the ten letters' width Compose gives every field.)
        val words = listOf("Water the plants in the hall", "Paint it from the bottom", "Buy flour and some salt", "Send the photo to Marco")
        val text = mutableStateOf("")
        compose.setContentStillCaret {
            root = LocalView.current
            EnsydoTheme {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    TextInput(text.value, { text.value = it }, Modifier.testTag("field"), textStyle = Type.cardTitle, singleLine = true, decorationBox = { inner -> Box { inner() } })
                }
            }
        }
        val empty = drawn()
        val rest = words.associateWith { text.value = it; drawn() }
        val field = compose.onNodeWithTag("field")
        field.requestFocus()
        for (word in words) {
            compose.runOnIdle { text.value = word }
            field.performTextInputSelection(TextRange(word.length))
            val typing = drawn()
            val before = rest.getValue(word)
            assertTrue("no cursor after \"$word\"", typing.indices.any { typing[it] != before[it] })
            // Every letter's pixels are as without the cursor: it covers none, and none moved.
            assertEquals("the cursor on \"$word\"", 0, before.indices.count { before[it] != empty[it] && typing[it] != before[it] })
        }
    }

    /** Every field is a [TextInput]; the notes' has no decoration and draws a cursor of its own colour. */
    @Test
    fun everyFieldIsOurs() {
        val sources = File("src/main/java").walk().filter { it.extension == "kt" }.toList()
        assertTrue("no sources at ${File("src/main/java").absolutePath}", sources.size > 100)
        val own = sources.filter { "import androidx.compose.foundation.text.BasicTextField" in it.readText() }.map { it.name }.sorted()
        assertEquals(listOf("NotesEditor.kt", "TextInput.kt"), own)
    }
}
