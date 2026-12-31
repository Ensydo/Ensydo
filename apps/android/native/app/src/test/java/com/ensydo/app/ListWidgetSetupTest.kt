package com.ensydo.app

import android.app.Activity
import android.app.Application
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.reminders.ReminderActions
import com.ensydo.nativeapp.testing.composeRule
import com.ensydo.nativeapp.ui.Appearance
import com.ensydo.nativeapp.widget.GlanceChoices
import com.ensydo.nativeapp.widget.GlancePlace
import com.ensydo.nativeapp.widget.WidgetPlaces
import com.ensydo.shared.Vault
import com.github.takahirom.roborazzi.captureRoboImage
import javax.crypto.KeyGenerator
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The page that asks which list a widget shows. */
// @feature:capture.list-widget
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ListWidgetSetupTest {
    private val rule = composeRule()

    // Robolectric needs the activity the compose rule starts known to the package manager.
    private val activity = object : ExternalResource() {
        override fun before() {
            val app = ApplicationProvider.getApplicationContext<Application>()
            shadowOf(app.packageManager).addActivityIfNotPresent(ComponentName(app, ComponentActivity::class.java))
        }
    }

    @get:Rule
    val rules: RuleChain = RuleChain.outerRule(activity).around(rule)

    private val choices = GlanceChoices.parse(
        JSONObject(
            """{"screen":"glancePlaces","headings":true,"areas":[
            {"area":null,"shared":false,"lists":[{"id":"shop","name":"Groceries","icon":{"kind":"lucide","name":"shopping-cart"},"color":"green"},{"id":"home","name":"Home","icon":{"kind":"emoji","emoji":"🏠"},"color":null}]},
            {"area":"Work","shared":false,"lists":[{"id":"site","name":"Website","icon":{"kind":"lucide","name":"list"},"color":null}]},
            {"area":null,"shared":true,"lists":[{"id":"trip","name":"Trip to Rome","icon":{"kind":"lucide","name":"list"},"color":"blue"}]}]}""",
        ),
    )!!
    private val shop = GlancePlace(GlancePlace.Kind.List, "shop")
    private val picks = ArrayList<GlancePlace>()

    private fun show(page: SetupPage) = rule.setContent { Setup(Appearance(), page, null) { picks += it } }

    @Test
    fun aRowPicksItsPlace() {
        show(SetupPage.Ready(choices, null))
        for (value in listOf("inbox", "today", "upcoming", "trip")) rule.onNodeWithTag("slot-pick:$value").performScrollTo().performClick()
        assertEquals(
            listOf(GlancePlace(GlancePlace.Kind.Inbox), GlancePlace(GlancePlace.Kind.Today), GlancePlace(GlancePlace.Kind.Upcoming), GlancePlace(GlancePlace.Kind.List, "trip")),
            picks,
        )
    }

    @Test
    fun signedOutItSaysSo() {
        show(SetupPage.SignedOut)
        rule.onNodeWithText("Open the app to log in").assertIsDisplayed()
        rule.onNode(hasTestTag("slot-pick:inbox")).assertDoesNotExist()
    }

    @Test
    fun withoutTheListsYetTheOthersCanBeChosen() {
        show(SetupPage.Ready(null, null))
        rule.onNodeWithTag("slot-pick:today").performClick()
        assertEquals(listOf(GlancePlace(GlancePlace.Kind.Today)), picks)
        rule.onNodeWithText("Loading", substring = true).assertExists()
    }

    @Test
    fun theChoiceIsKeptAndTheWidgetPlaced() {
        val c = ApplicationProvider.getApplicationContext<Application>()
        Vault.testKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        off { DeviceKeys(c).save(Session("https://example.com", "anna@example.com", "anna", "token")) }
        // The app is open: the lists come from it.
        ReminderActions.live = object : ReminderActions.Live {
            override fun reminder(event: JSONObject) = Unit
        }
        try {
            val setup = Robolectric.buildActivity(ListWidgetSetup::class.java, ListWidgetSetup.intent(c, 7)).setup()
            rule.waitUntil(5_000) { rule.onAllNodes(hasTestTag("slot-pick:upcoming")).fetchSemanticsNodes().isNotEmpty() }
            rule.onNodeWithTag("slot-pick:upcoming").performClick()
            rule.waitUntil(10_000) {
                // (Waiting alone doesn't run what's posted to the main thread.)
                rule.waitForIdle()
                shadowOf(Looper.getMainLooper()).idle()
                setup.get().isFinishing
            }
            assertEquals(Activity.RESULT_OK, shadowOf(setup.get()).resultCode)
            assertEquals(7, shadowOf(setup.get()).resultIntent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, 0))
            assertEquals(GlancePlace(GlancePlace.Kind.Upcoming), off { WidgetPlaces.of(c, 7) })
        } finally {
            ReminderActions.live = null
            ReminderActions.liveClosed()
            off { WidgetPlaces.remove(c, intArrayOf(7)) }
        }
    }

    private fun <T> off(work: () -> T): T {
        var out: Result<T>? = null
        Thread { out = runCatching(work) }.apply { start() }.join()
        return out!!.getOrThrow()
    }

    private fun capture(name: String) {
        show(SetupPage.Ready(choices, shop))
        rule.onNodeWithTag("widget-setup").captureRoboImage("screenshots/$name.png")
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("widget-setup-light")

    @Test
    @Config(qualifiers = "de-w412dp-h915dp-night-xxhdpi", fontScale = 1.5f)
    fun darkLargeGerman() = capture("widget-setup-dark-large-de")
}
