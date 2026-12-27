package com.ensydo.nativeapp.screens.onboarding

import android.app.Application
import android.os.Looper
import androidx.activity.BackEventCompat
import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.platform.LocalView
import androidx.lifecycle.ViewModelStore
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Nav
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.DevState
import com.ensydo.nativeapp.ui.DevSwitches
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalDev
import com.ensydo.nativeapp.ui.PageStack
import com.ensydo.nativeapp.ui.withoutBackStyles
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.Shadows.shadowOf

/** Get started on the page below, while the back gesture looks at it (PlCJoX50). */
// @feature:onboarding.get-started
class GetStartedBelowTest : NotesComposeTest() {
    private val app: Application = ApplicationProvider.getApplicationContext()
    private val keys = CopyOnWriteArrayList<JSONObject>()
    private val store = ViewModelStore()
    private val nav = Nav(Route.Today)
    private lateinit var activity: ComponentActivity

    private val screens = object : ScreenSource {
        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            keys += JSONObject(key)
            onChange()
            return AutoCloseable { }
        }

        override fun read(key: String) =
            """{"screen":"start","steps":[{"id":"task","state":"done"},{"id":"backup","state":"open"}],"done":1,"open":1,"hidden":false,"begun":true,"shown":true,"card":"backup","netDue":true,"tasks":12,"fresh":[],"blocked":false,"dateTask":null}"""

        override fun send(event: () -> JSONObject) = Unit
    }

    private fun open() = GetStartedViewModel(app, screens, MutableStateFlow(true), MutableStateFlow(false), StartHost({}, {}))
        .also { store.put("start-${System.nanoTime()}", it) }

    @After
    fun done() {
        store.clear()
        GetStartedViewModel.forgetSynced(app)
    }

    private fun until(what: String, done: () -> Boolean) {
        val end = System.currentTimeMillis() + 10_000
        while (!done()) {
            check(System.currentTimeMillis() < end) { "never: $what" }
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(5)
        }
    }

    /** Whether a start from here on counts the safety net as shown. */
    private fun netShown(): Boolean {
        keys.clear()
        open()
        until("asked again") { keys.isNotEmpty() }
        return keys.last().getBoolean("netShown")
    }

    @Test
    fun itsDrawnUnderTheGestureAndTakenAsSeenOnlyOnceBackThere() {
        val vm = open()
        until("the model") { vm.model.value?.netDue == true }
        val ui = Chrome().apply { start = vm }
        val drawn = mutableSetOf<Pair<Route, Boolean>>()
        nav.go(Route.List("garden"))
        rule.setContent {
            activity = LocalView.current.context as ComponentActivity
            EnsydoTheme {
                CompositionLocalProvider(LocalDev provides DevState().withoutBackStyles().with(DevSwitches.PredictiveBack, true)) {
                    val stack by nav.stack.collectAsState()
                    PageStack(stack, ui, onBack = { nav.back() }) { route, pageUi, _ ->
                        if (route == Route.Today) {
                            if (pageUi.start === vm) drawn += route to pageUi.below
                            GetStartedSlot(pageUi.start, pageUi.below)
                        }
                    }
                }
            }
        }
        rule.waitForIdle()
        assertTrue(drawn.isEmpty())

        fun event(p: Float) = BackEventCompat(p * 300f, 400f, p, BackEventCompat.EDGE_LEFT)
        rule.runOnUiThread { activity.onBackPressedDispatcher.dispatchOnBackStarted(event(0f)) }
        rule.runOnUiThread { activity.onBackPressedDispatcher.dispatchOnBackProgressed(event(0.6f)) }
        rule.waitForIdle()
        assertEquals("under the gesture, with the app's Get started", setOf(Route.Today to true), drawn)
        assertFalse("only looked at", netShown())

        rule.runOnUiThread { activity.onBackPressedDispatcher.onBackPressed() }
        rule.waitForIdle()
        assertEquals(listOf<Route>(Route.Today), nav.stack.value)
        assertTrue("on the page itself", (Route.Today to false) in drawn)
        assertTrue("seen", netShown())
    }
}
