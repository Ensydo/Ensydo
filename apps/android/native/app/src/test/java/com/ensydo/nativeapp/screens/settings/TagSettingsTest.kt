package com.ensydo.nativeapp.screens.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextReplacement
import com.ensydo.nativeapp.testing.composeRule
import com.ensydo.nativeapp.ui.Appearance
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.ColorChoice
import com.ensydo.nativeapp.ui.ColorPanel
import com.ensydo.nativeapp.ui.ColorPick
import com.ensydo.nativeapp.ui.ColorPicker
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.SwatchPick
import com.github.takahirom.roborazzi.captureScreenRoboImage
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Settings → Tags lists every tag with its colour and open count; one opens to rename, recolour or remove it. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class TagSettingsTest {
    private val compose = composeRule()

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

    private val heard = mutableListOf<String>()

    private val json = org.json.JSONObject(
        """{"screen":"settings","tags":[
             {"tag":"home","open":3.0,"color":"green","picked":true,"auto":"red"},
             {"tag":"work","open":1.0,"color":"blue","picked":false,"auto":"blue"},
             {"tag":"work/meetings","open":0.0,"color":"violet","picked":false,"auto":"violet"}]}""",
    )

    /** Three of the palette, the one stored on; a pick stores what it names. */
    private val colors = object : ColorPicker {
        override suspend fun pick(color: String?, change: ColorPick?): ColorChoice {
            val next = if (change is ColorPick.Swatch) change.color else color
            return ColorChoice(next, ColorPanel(next == null, listOf("red", "green", "blue").map { SwatchPick(it, it == next) }, null))
        }
    }

    private fun show(tags: List<TagSetting> = parseTagSettings(json)) = compose.setContent {
        val actions = TagSettingsActions(
            onRename = { from, to -> heard += "rename:$from:$to" },
            onRemove = { heard += "remove:$it" },
            onColor = { tag, color -> heard += "color:$tag:$color" },
        )
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) { TagSettingsSection(tags, actions, colors = colors) }
        }
    }

    // @feature:tags.settings
    @Test
    fun theCoresSettingsGiveEveryTag() {
        val m = parseTagSettings(json)
        assertEquals(
            listOf(TagSetting("home", 3, "green", true, "red"), TagSetting("work", 1, "blue", false), TagSetting("work/meetings", 0, "violet", false)),
            m,
        )
    }

    // @feature:tags.settings
    /** Each tag shows its colour as a small dot before its name, as on the web, not a tag icon. */
    @Test
    fun everyTagHasItsColourAsADot() {
        show()
        compose.waitForIdle()
        assertEquals(3, compose.onAllNodesWithTag("settings-tag-dot", useUnmergedTree = true).fetchSemanticsNodes().size)
    }

    // @feature:tags.settings
    @Test
    fun aTagOpensToBeRenamedOrRemoved() {
        show()
        compose.waitForIdle()
        assertEquals(3, compose.onAllNodesWithTag("settings-tag-row").fetchSemanticsNodes().size)
        compose.onAllNodesWithTag("settings-tag-row")[1].performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("settings-tag-name").performTextReplacement("job")
        compose.onNodeWithTag("settings-tag-save").performClick()
        compose.waitForIdle()
        compose.onAllNodesWithTag("settings-tag-row")[1].performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("settings-tag-remove").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("settings-tag-name").assertDoesNotExist()
        assertEquals(listOf("rename:work:job", "remove:work"), heard)
    }

    // @feature:tags.settings
    @Test
    fun saveClosesTheRow() {
        show()
        compose.waitForIdle()
        compose.onAllNodesWithTag("settings-tag-row")[0].performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("settings-tag-name").assertExists()
        compose.onNodeWithTag("settings-tag-save").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("settings-tag-name").assertDoesNotExist()
    }

    // @feature:tags.settings
    @Test
    fun aSwatchColoursTheTag() {
        show()
        compose.waitForIdle()
        compose.onAllNodesWithTag("settings-tag-row")[0].performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("color-red").performClick()
        compose.waitForIdle()
        assertEquals(listOf("color:home:red"), heard)
    }

    /** The first swatch is the tag's automatic colour: it takes the picked one away (HSqwpl8L). */
    // @feature:tags.settings
    @Test
    fun automaticTakesThePickedColourAway() {
        show()
        compose.waitForIdle()
        compose.onAllNodesWithTag("settings-tag-row")[0].performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("color-none").assertContentDescriptionEquals("Automatic").performClick()
        compose.waitForIdle()
        assertEquals(listOf("color:home:null"), heard)
    }

    // @feature:tags.settings
    @Test
    fun aQuickSecondPickBuildsOnTheFirst() {
        // Each pick says what colour it started from; the second must start from the first's answer.
        val asked = mutableListOf<String?>()
        val gate = kotlinx.coroutines.CompletableDeferred<Unit>()
        val slow = object : ColorPicker {
            override suspend fun pick(color: String?, change: ColorPick?): ColorChoice {
                if (change != null) {
                    asked += color
                    if (asked.size == 1) gate.await()
                }
                return colors.pick(color, change)
            }
        }
        compose.setContent {
            val actions = TagSettingsActions({ _, _ -> }, {}, { tag, color -> heard += "color:$tag:$color" })
            EnsydoTheme { TagSettingsSection(parseTagSettings(json), actions, colors = slow) }
        }
        compose.waitForIdle()
        compose.onAllNodesWithTag("settings-tag-row")[0].performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("color-red").performClick()
        compose.onNodeWithTag("color-blue").performClick()
        compose.waitForIdle()
        gate.complete(Unit)
        compose.waitForIdle()
        assertEquals(listOf("green", "red"), asked)
        assertEquals(listOf("color:home:red", "color:home:blue"), heard)
    }

    // @feature:tags.settings
    @Test
    fun noTagsSaysHowToGetOne() {
        show(emptyList())
        compose.waitForIdle()
        compose.onNodeWithTag("tags-empty").assertExists()
    }

    @Test
    fun screenshotLight() {
        show()
        compose.waitForIdle()
        compose.onAllNodesWithTag("settings-tag-row")[0].performClick()
        compose.waitForIdle()
        captureScreenRoboImage("screenshots/settings-tags-light.png")
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun screenshotDark() {
        show()
        compose.waitForIdle()
        compose.onAllNodesWithTag("settings-tag-row")[0].performClick()
        compose.waitForIdle()
        captureScreenRoboImage("screenshots/settings-tags-dark.png")
    }

    /**
     * Settings › Tags is the core's tags on the page (opening one asks the core's colour picker, not
     * loaded here: the section's own tests above open them); nothing before the core's settings.
     */
    // @feature:tags.settings
    @Test
    fun theTagsPageListsTheCoresTags() {
        var synced by mutableStateOf<SettingsModel?>(null)
        compose.setContent {
            EnsydoTheme {
                SettingsContent(Appearance(), synced, remember { Chrome() }, {}, page = "tags")
            }
        }
        compose.waitForIdle()
        compose.onNodeWithTag("tags-empty").assertDoesNotExist()
        compose.onNodeWithTag("settings-tags").assertDoesNotExist()
        synced = SettingsModel(tags = parseTagSettings(json))
        compose.waitForIdle()
        assertEquals(3, compose.onAllNodesWithTag("settings-tag-row").fetchSemanticsNodes().size)
    }

    /** A tag's row says whether it's open, and its name's field what it is (eTJgNVCf). */
    // @feature:tags.settings
    @Test
    fun aRowSaysItIsOpenAndItsFieldWhatItIsFor() {
        show()
        compose.waitForIdle()
        fun rows(state: String) = compose.onAllNodes(androidx.compose.ui.test.hasStateDescription(state)).fetchSemanticsNodes().size
        assertEquals(compose.onAllNodesWithTag("settings-tag-row").fetchSemanticsNodes().size, rows("collapsed"))
        compose.onAllNodesWithTag("settings-tag-row")[0].performClick()
        compose.waitForIdle()
        assertEquals(1, rows("expanded"))
        val field = compose.onNodeWithTag("settings-tag-name").fetchSemanticsNode().config
        assertEquals(listOf("Tag name"), field[androidx.compose.ui.semantics.SemanticsProperties.Text].map { it.text })
    }
}
