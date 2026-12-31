package com.ensydo.nativeapp.ui

import android.app.Activity
import android.view.WindowManager
import androidx.activity.compose.LocalActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.ensydo.nativeapp.core.Aside
import com.ensydo.nativeapp.core.LostData
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.onboarding.LostActions
import com.ensydo.nativeapp.screens.onboarding.LostScreen
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import uniffi.ensydo_core_uniffi.WayBackOwner

/** Two reasons to keep the window out of screenshots, and the first to go doesn't take the other's. */
@RunWith(RobolectricTestRunner::class)
class SecretWindowTest : NotesComposeTest() {
    private lateinit var activity: Activity
    private val secret get() = activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0

    private fun profile(n: Int) = Aside.Lost(n, WayBackOwner("p$n", "", true, true), 0L)

    // @feature:settings.app-lock
    @Test
    fun leavingTheRecoveryKeysPageKeepsTheLocksFlag() {
        var lost by mutableStateOf(listOf(profile(1), profile(2)))
        rule.setContent {
            activity = LocalActivity.current!!
            EnsydoTheme { if (lost.isNotEmpty()) LostScreen(LostData(lost), LostActions()) }
        }
        rule.waitForIdle()
        assertEquals(true, secret)
        // One of two is opened: the other's key is still typed there.
        lost = lost.drop(1)
        rule.waitForIdle()
        assertEquals(true, secret)
        rule.runOnUiThread { SecretWindow.set(activity.window, "lock", true) }
        lost = emptyList()
        rule.waitForIdle()
        assertEquals(true, secret)
        rule.runOnUiThread { SecretWindow.set(activity.window, "lock", false) }
        assertEquals(false, secret)
    }
}
