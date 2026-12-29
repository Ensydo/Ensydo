package com.ensydo.nativeapp.core

import android.app.Application
import android.os.Looper
import androidx.lifecycle.ViewModelStore
import androidx.test.core.app.ApplicationProvider
import androidx.work.testing.WorkManagerTestInitHelper
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.guide.Guide
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.RealCore
import com.ensydo.nativeapp.screens.filters.FilterChanges
import com.ensydo.nativeapp.screens.filters.FilterEditorViewModel
import com.ensydo.nativeapp.screens.view.ViewPageModel
import com.ensydo.nativeapp.tips.Tips
import com.ensydo.shared.Vault
import javax.crypto.spec.SecretKeySpec
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/** A saved filter written while its text is open here, on the real core (`-PrustLib`, skipped without it; zrVb0iBW). */
@RunWith(RobolectricTestRunner::class)
class TextsMergedRealCoreTest {
    private val app: Application = ApplicationProvider.getApplicationContext()
    private val store = ViewModelStore()

    @Before
    fun setUp() {
        Vault.testKey = SecretKeySpec(ByteArray(32) { 7 }, "AES")
        WorkManagerTestInitHelper.initializeTestWorkManager(app)
    }

    @After
    fun done() {
        store.clear()
        Tips.detach()
        Guide.detach()
        shadowOf(Looper.getMainLooper()).idle()
        Vault.testKey = null
    }

    private fun until(what: String, done: () -> Boolean) {
        val end = System.currentTimeMillis() + 20_000
        while (!done()) {
            check(System.currentTimeMillis() < end) { "never: $what" }
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(5)
        }
    }

    // @feature:notes.list-description
    @Test
    fun aFiltersDescriptionKeepsWhatCameInWhileItWasTyped() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val vm = AppViewModel(app).also { store.put("app", it) }
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        vm.getStarted()
        until("ready") { vm.states.value.phase == Phase.Ready }
        // Ready shows before the store is open.
        until("the Inbox") { vm.states.value.browse?.inbox != null }
        val editor = FilterEditorViewModel(vm.screens, null).also { store.put("editor", it) }
        until("the editor") { editor.state.value != null }
        editor.change(FilterChanges.priority(5))
        editor.save("Next")
        until("the filter") { vm.states.value.browse?.filters.orEmpty().any { it.name == "Next" } }
        val id = vm.states.value.browse!!.filters.single { it.name == "Next" }.id

        val key = requireNotNull(Route.Filter(id).coreKey)
        val watching = vm.screens.watch(key) {}
        fun text() = vm.screens.read(key)?.let { ViewPageModel.parse(JSONObject(it)).description }
        vm.describeFilter(id, "Milk\n\nBread", null)
        until("the text") { text() == "Milk\n\nBread" }
        // Written elsewhere since the field opened with "Milk\n\nBread".
        vm.describeFilter(id, "Oat milk\n\nBread", null)
        until("the other text") { text() == "Oat milk\n\nBread" }
        vm.describeFilter(id, "Milk\n\nRye bread", "Milk\n\nBread")
        until("the typed text") { text().orEmpty().contains("Rye") }
        assertEquals("Oat milk\n\nRye bread", text())
        watching.close()
    }
}
