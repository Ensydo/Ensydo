package com.ensydo.nativeapp.plan

import android.app.Application
import android.os.Looper
import androidx.lifecycle.ViewModelStore
import androidx.test.core.app.ApplicationProvider
import androidx.work.testing.WorkManagerTestInitHelper
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.core.SyncNote
import com.ensydo.nativeapp.guide.Guide
import com.ensydo.nativeapp.screens.RealCore
import com.ensydo.nativeapp.tips.Tips
import com.ensydo.shared.Vault
import javax.crypto.spec.SecretKeySpec
import org.junit.After
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/**
 * The plan is the account's on its server: a core that closed (the account logged out) can still
 * answer until its store closes, and that late answer never reaches the next profile, nor does a
 * local profile ever show a plan. On the real core (`-PrustLib`, skipped without it); no server.
 */
@RunWith(RobolectricTestRunner::class)
class PlanAfterLogOutRealCoreTest {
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

    /** The old account's plan, as its core said it: a banner and Settings › Plan. */
    private val old = PlanView(
        listOf(PlanNotice("plan-sync", Said("notice_sync_offer"), Said("notice_sync_offer_detail", days = 14), true, "trial")),
        PlanPage(listOf(Said("plan_none")), Said("plan_none_desc"), null, null, null),
    )

    // @feature:billing.plan-notices
    @Test
    fun aClosedCoresPlanNeverReachesTheNextProfile() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val vm = AppViewModel(app).also { store.put("vm", it) }
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        // Logged out: the closed core's answer comes late.
        vm.listener.onSync(SyncNote.Plan(old))
        shadowOf(Looper.getMainLooper()).idle()
        assertNull(vm.states.value.plan)

        // The next profile, a local one: no plan, no banner, not even from a late answer now.
        vm.getStarted()
        until("its Inbox") { vm.states.value.phase == Phase.Ready && vm.states.value.inboxId != null }
        assertTrue(vm.states.value.session!!.local)
        vm.listener.onSync(SyncNote.Plan(old))
        shadowOf(Looper.getMainLooper()).idle()
        assertNull(vm.states.value.plan)
    }
}
