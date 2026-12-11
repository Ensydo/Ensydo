package com.ensydo.app

import android.app.Activity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

@RunWith(RobolectricTestRunner::class)
class ReviewTest : AppTest() {

    @Test
    fun thePlayBuildAsks() = assertTrue(Review.BUILD)

    @Test
    fun aSideloadedPlayBuildNeverAsksGoogle() {
        val a = Robolectric.buildActivity(Activity::class.java).setup().get()
        shadowOf(a.packageManager).setInstallSourceInfo(a.packageName, null, null)
        var result: String? = null
        Review.ask(a) { result = it }
        assertEquals("unavailable", result)
    }
}
