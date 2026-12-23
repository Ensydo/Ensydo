package com.ensydo.nativeapp.screens.settings

import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.RealCore
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The Settings model before the core has published is the core's own (the Rust library on the JVM: `-PrustLib`, skipped without it). */
@RunWith(RobolectricTestRunner::class)
class SettingsRealCoreTest {
    // @feature:tasks.detail-actions
    @Test
    fun theFallbacksAreTheCoresForANewRecord() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        RealCore(emptyMap()).use { core ->
            core.start()
            val key = Route.Settings.coreKey
            core.run(RealCore.screens("show").put("key", JSONObject(key)))
            val published = SettingsModel.parse(JSONObject(core.screen(key)))
            val before = SettingsModel()
            assertEquals(published.detailShown, before.detailShown)
        }
    }
}
