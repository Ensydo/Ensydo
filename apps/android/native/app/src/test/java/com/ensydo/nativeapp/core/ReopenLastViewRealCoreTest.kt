package com.ensydo.nativeapp.core

import android.app.Application
import android.os.Bundle
import android.os.Looper
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModelStore
import androidx.test.core.app.ApplicationProvider
import androidx.work.testing.WorkManagerTestInitHelper
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.guide.Guide
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.nav.RouteCode
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.ListViewModel
import com.ensydo.nativeapp.screens.list.PrefsListStore
import com.ensydo.nativeapp.screens.RealCore
import com.ensydo.nativeapp.tips.Tips
import com.ensydo.shared.Vault
import javax.crypto.spec.SecretKeySpec
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/**
 * A cold start opens the view shown last, a smart view too, as the web's start does (`ensydo:view`),
 * on the real core (`-PrustLib`, skipped without it).
 */
@RunWith(RobolectricTestRunner::class)
class ReopenLastViewRealCoreTest {
    private val app: Application = ApplicationProvider.getApplicationContext()
    private var store = ViewModelStore()
    private val prefs get() = app.getSharedPreferences("ensydo", 0)

    @Before
    fun setUp() {
        Vault.testKey = SecretKeySpec(ByteArray(32) { 7 }, "AES")
        WorkManagerTestInitHelper.initializeTestWorkManager(app)
    }

    @After
    fun done() {
        stop()
        Vault.testKey = null
    }

    private fun stop() {
        store.clear()
        store = ViewModelStore()
        Tips.detach()
        Guide.detach()
        shadowOf(Looper.getMainLooper()).idle()
    }

    private fun until(what: String, done: () -> Boolean) {
        val end = System.currentTimeMillis() + 20_000
        while (!done()) {
            check(System.currentTimeMillis() < end) { "never: $what" }
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(5)
        }
    }

    private fun coldStart(): AppViewModel = AppViewModel(app).also { store.put("app", it) }

    /** A start after the process died: the back stack Android kept ([stack]) comes back with it. */
    private fun restored(stack: List<Route>): AppViewModel {
        val nav = Bundle().apply { putStringArrayList("nav", ArrayList(stack.map(RouteCode::of))) }
        return AppViewModel(app, SavedStateHandle(mapOf("nav" to nav))).also { store.put("app", it) }
    }

    /** Signed in to a local profile once, then the app closed: what the next starts open from. */
    private fun startedOnce() {
        val first = coldStart()
        until("signed out") { first.states.value.phase == Phase.SignedOut }
        first.getStarted()
        until("ready") { first.states.value.phase == Phase.Ready }
        stop()
    }

    // @feature:views.reopen-last
    @Test
    fun aColdStartOpensTheSmartViewShownLast() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val first = coldStart()
        until("signed out") { first.states.value.phase == Phase.SignedOut }
        first.getStarted()
        until("ready") { first.states.value.phase == Phase.Ready }
        first.nav.start(Route.Upcoming)
        until("Upcoming kept") { prefs.getString(ColdStart.LAST_VIEW, null) == "upcoming" }
        // Settings isn't a view: Upcoming stays the one kept.
        first.nav.go(Route.Settings)
        shadowOf(Looper.getMainLooper()).idle()
        stop()
        assertEquals("upcoming", prefs.getString(ColdStart.LAST_VIEW, null))

        val again = coldStart()
        until("ready again") { again.states.value.phase == Phase.Ready }
        assertEquals(listOf(Route.Upcoming), again.nav.stack.value)
    }

    // @feature:views.reopen-last
    @Test
    fun aSavedFilterKeptByTheOldAppOpensAndATagsTheInbox() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val first = coldStart()
        until("signed out") { first.states.value.phase == Phase.SignedOut }
        first.getStarted()
        until("ready") { first.states.value.phase == Phase.Ready }
        stop()

        // What the web app kept (moved over in its words).
        prefs.edit().putString(ColdStart.LAST_VIEW, "filter:f1").commit()
        val filter = coldStart()
        until("ready with the filter") { filter.states.value.phase == Phase.Ready }
        assertEquals(listOf(Route.Filter("f1")), filter.nav.stack.value)
        stop()

        prefs.edit().putString(ColdStart.LAST_VIEW, "tag:home").commit()
        val tag = coldStart()
        until("ready with the Inbox") { tag.states.value.phase == Phase.Ready }
        assertEquals(listOf(Route.Inbox), tag.nav.stack.value)
    }

    // The process died with a back stack Android kept: that stack comes back, the Inbox too, not the view kept.
    // @feature:views.reopen-last
    @Test
    fun aBackStackKeptThroughTheProcessDyingWinsOverTheViewShownLast() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        startedOnce()
        prefs.edit().putString(ColdStart.LAST_VIEW, "upcoming").commit()
        val back = restored(listOf(Route.Inbox))
        until("ready") { back.states.value.phase == Phase.Ready }
        assertEquals(listOf(Route.Inbox), back.nav.stack.value)
    }

    // A list deleted since (on another device): its page finds it missing and leaves, onto the Inbox (ListRoutes' onMissing).
    // @feature:views.reopen-last
    @Test
    fun aListKeptThatIsGoneEndsOnTheInbox() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        startedOnce()
        prefs.edit().putString(ColdStart.LAST_VIEW, "gone-list").commit()
        val vm = coldStart()
        until("ready") { vm.states.value.phase == Phase.Ready }
        assertEquals(listOf(Route.List("gone-list")), vm.nav.stack.value)
        val page = ListViewModel(vm.screens, "gone-list", PrefsListStore(app))
        store.put("page", page)
        until("the list read as missing") { page.state.value == ScreenState.Missing }
        vm.nav.leave(Route.List("gone-list"))
        assertEquals(listOf(Route.Inbox), vm.nav.stack.value)
    }

    // The app opened with a link: the link's place, not the view shown last.
    // @feature:views.reopen-last
    @Test
    fun aLinkTheAppOpensWithWinsOverTheViewShownLast() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        startedOnce()
        prefs.edit().putString(ColdStart.LAST_VIEW, "upcoming").commit()
        val vm = coldStart()
        vm.openLink("https://app.ensydo.com/today", fresh = true)
        until("ready") { vm.states.value.phase == Phase.Ready }
        until("the link's view") { vm.nav.stack.value == listOf(Route.Today) }
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(listOf(Route.Today), vm.nav.stack.value)
    }
}
