package com.ensydo.nativeapp.screens.list

import android.app.Application
import android.content.ComponentName
import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.activity.BackEventCompat
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedDispatcher
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.testing.composeRule
import com.ensydo.nativeapp.ui.BarCardState
import com.ensydo.nativeapp.ui.BarLayer
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.DevState
import com.ensydo.nativeapp.ui.DevSwitches
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalAppBehind
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalDev
import com.ensydo.nativeapp.ui.LocalPageGround
import com.ensydo.nativeapp.ui.LookPreset
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.blurs
import com.ensydo.nativeapp.ui.glassSource
import com.ensydo.nativeapp.ui.lucide.List
import com.ensydo.nativeapp.ui.rememberGlassSource
import com.github.takahirom.roborazzi.captureRoboImage
import com.github.takahirom.roborazzi.captureScreenRoboImage
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@Composable
private fun Rows(ui: Chrome) = ListContent(
    ScreenState.Ready(sampleDoneList),
    emptySet(),
    ui,
    PageHead("Work", LucidePaths.List, LocalColors.current.info),
    "route-list",
    rememberLazyListState(3, 20),
    {}, { _, _ -> }, {}, {}, {}, {}, {},
    sections = SectionActions({ _, _ -> }, { _, _ -> }, {}),
)

private const val RENDER = "robolectric.pixelCopyRenderMode"

/** The looks to try (6XKp4yOX) on a scrolled list with the bar over it: every preset and way to set islands apart, light and dark. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class LooksToTryScreenshotTest {
    // The blur is the hardware renderer's.
    @Before
    fun hardware() {
        System.setProperty(RENDER, "hardware")
    }

    @After
    fun asBefore() {
        System.clearProperty(RENDER)
    }

    private fun capture(name: String, on: Set<String>, theme: String) = captureRoboImage("screenshots/looks-$name-$theme.png") {
        CompositionLocalProvider(LocalDev provides DevState(on = on)) {
            EnsydoTheme {
                val ui = remember { Chrome() }
                val pages = rememberGlassSource((DevSwitches.GlassIslands.name in on) && blurs())
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    Box(Modifier.fillMaxSize().glassSource(pages)) {
                        CompositionLocalProvider(LocalPageGround provides ui.ground) {
                            Rows(ui)
                        }
                    }
                    val scope = rememberCoroutineScope()
                    BarLayer(
                        ui = ui,
                        cards = remember { BarCardState(scope) },
                        current = 0,
                        barAlpha = 1f,
                        barSink = 0f,
                        onPlace = { _, _ -> },
                        onSearchAgain = {},
                        onNewTask = {},
                        onHoldPick = {},
                        browse = {},
                        search = {},
                        behind = pages,
                    )
                }
            }
        }
    }

    private fun all(theme: String) {
        for (p in LookPreset.all) capture(p.key, p.on, theme)
        for (look in DevSwitches.Islands.options) capture("islands-${look.lowercase()}", setOf("islands=$look"), theme)
        for (look in DevSwitches.HeaderThrough.options) capture("through-${look.lowercase()}", setOf("list-header=F", "list-header-through=$look", "glass-clear=60"), theme)
        capture("glass-islands", setOf("list-header=D", "glass-islands", "glass-clear=60"), theme)
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = all("light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = all("dark")
}

/** Glass on a sheet, a window of its own: it shows the page as it was when it opened. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class GlassSheetScreenshotTest {
    private val rule = composeRule()

    // Robolectric needs the activity the compose rule starts known to the package manager.
    private val activity = object : ExternalResource() {
        override fun before() {
            System.setProperty(RENDER, "hardware")
            val app = ApplicationProvider.getApplicationContext<Application>()
            shadowOf(app.packageManager).addActivityIfNotPresent(ComponentName(app, ComponentActivity::class.java))
        }

        override fun after() {
            System.clearProperty(RENDER)
        }
    }

    @get:Rule
    val chain: RuleChain = RuleChain.outerRule(activity).around(rule)

    /** A glass sheet over the list. */
    private fun sheet(name: String, theme: String, vararg more: String, held: Boolean = false) {
        lateinit var backs: OnBackPressedDispatcher
        var open by mutableStateOf(false)
        rule.setContent {
            CompositionLocalProvider(LocalDev provides DevState(on = setOf("list-groups=D", "glass-sheets", *more))) {
                EnsydoTheme {
                    val app = rememberGlassSource(blurs())
                    CompositionLocalProvider(LocalAppBehind provides app) {
                        Box(Modifier.fillMaxSize().background(LocalColors.current.background).glassSource(app)) {
                            Rows(remember { Chrome() })
                            EnsydoSheet(open, {}) {
                                backs = LocalOnBackPressedDispatcherOwner.current!!.onBackPressedDispatcher
                                for (t in listOf("Oat milk", "Coffee beans", "Rye bread", "Dish soap", "Lemons", "Olive oil", "Rice")) Txt(t, Type.row, LocalColors.current.foreground, Modifier.padding(16.dp))
                            }
                        }
                    }
                }
            }
        }
        // (The page is drawn first, as on a phone: what the sheet blurs is a picture of it.)
        rule.runOnIdle {
            val page = (rule.onRoot().fetchSemanticsNode().root as ViewRootForTest).view
            page.draw(Canvas(Bitmap.createBitmap(page.width, page.height, Bitmap.Config.ARGB_8888)))
        }
        open = true
        rule.waitForIdle()
        if (held) {
            for (progress in listOf(0f, 1f)) {
                val e = BackEventCompat(0f, 100f, progress, BackEventCompat.EDGE_LEFT)
                rule.runOnUiThread { if (progress == 0f) backs.dispatchOnBackStarted(e) else backs.dispatchOnBackProgressed(e) }
                rule.waitForIdle()
            }
        }
        captureScreenRoboImage("screenshots/looks-$name-$theme.png")
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun sheetLight() = sheet("glass-sheet", "light")

    /** Without blur (Android 11 and older too) the whole sheet still has its surface. */
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun sheetUnblurred() = sheet("glass-sheet-unblurred", "light", "glass-blur=0")

    /** Shrunk by the back gesture, what shows through it still lies where the page has it, to its edges. */
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun sheetHeld() = sheet("glass-sheet-held", "light", "back-sheets=B", "glass-blur=3", "glass-clear=80", held = true)

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun sheetDark() = sheet("glass-sheet", "dark")
}
