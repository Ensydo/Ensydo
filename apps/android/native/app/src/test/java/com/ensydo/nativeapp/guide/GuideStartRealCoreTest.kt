package com.ensydo.nativeapp.guide

import android.app.Application
import android.os.Looper
import androidx.lifecycle.ViewModelStore
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.screens.RealCore
import com.ensydo.nativeapp.tips.Tips
import com.ensydo.shared.Vault
import javax.crypto.spec.SecretKeySpec
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/**
 * The app opens an account on the real core (`-PrustLib`, skipped without it): the guide and the
 * tips read their state from its records, so they're asked only once the core can open them.
 */
@RunWith(RobolectricTestRunner::class)
class GuideStartRealCoreTest {
    private val app: Application = ApplicationProvider.getApplicationContext()

    @Before
    fun key() {
        Vault.testKey = SecretKeySpec(ByteArray(32) { 7 }, "AES")
    }

    @After
    fun done() {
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

    // @feature:onboarding.guide
    // @feature:onboarding.tips
    @Test
    fun theGuideAndTheTipsAreReadOnceTheAccountIsOpen() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val first = ViewModelStore()
        val vm = AppViewModel(app).also { first.put("app", it) }
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        vm.getStarted()
        until("its Inbox") { vm.states.value.phase == Phase.Ready && vm.states.value.inboxId != null }
        until("the guide read") { Guide.loaded }
        first.clear()
        assertFalse(Guide.loaded)
        // The next start, a cold one: tips show from the second start the core counted.
        val second = ViewModelStore()
        val again = AppViewModel(app).also { second.put("app", it) }
        until("the guide read again") { Guide.loaded }
        until("the second start counted") { Tips.allowed }
        // The offers' screen, as OfferHost asks for it: none due without tasks.
        val key = """{"screen":"offers","list":"${again.states.value.inboxId}","board":false}"""
        val watch = again.screens.watch(key) {}
        until("the offers read") { again.screens.read(key)?.let { OffersScreen.parse(JSONObject(it)) } != null }
        assertNull(OffersScreen.parse(JSONObject(again.screens.read(key)!!))?.offer)
        watch.close()
        second.clear()
    }
}
