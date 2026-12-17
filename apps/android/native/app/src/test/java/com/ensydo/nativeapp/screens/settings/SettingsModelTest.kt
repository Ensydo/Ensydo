package com.ensydo.nativeapp.screens.settings

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class SettingsModelTest {
    /** As the core writes it (screens/settings.rs `SettingsScreen`, camelCase, `prefs` with every preference). */
    // @feature:settings.swipe-actions
    @Test
    fun readsTheSyncedPreferences() {
        val json = JSONObject(
            """{"screen":"settings","prefs":{"showCounts":false,"showProgress":true,"swipeRight":"delete","swipeLeft":"none",""" +
                """"notifyAssigned":true,"detailActions":["due"],"tipsSeen":{},"lightBackground":"paper","darkBackground":"graphite"},""" +
                """"held":["showCounts","swipeRight"],"accent":"ensydo","timeFormat":"auto","dateFormat":"auto","weekStart":"mon",""" +
                """"swipeOptions":["select","delete","none"],""" +
                """"swipes":{"task":{"right":"delete","left":"none"},"note":{"right":"delete","left":"none"}},"tags":[]}""",
        )
        assertEquals(
            SettingsModel(
                showCounts = false,
                showProgress = true,
                swipeRight = "delete",
                swipeLeft = "none",
                lightBackground = "paper",
                darkBackground = "graphite",
                swipeOptions = listOf("select", "delete", "none"),
                swipes = mapOf("task" to RowSwipe("delete", "none"), "note" to RowSwipe("delete", "none")),
            ),
            SettingsModel.parse(json),
        )
    }

    /** Before the core has published: the core's fallbacks (settings.rs `fallbacks`). */
    // @feature:settings.theme
    @Test
    fun theDefaultsAreTheCoresFallbacks() {
        val m = SettingsModel()
        assertEquals(listOf(true, false), listOf(m.showCounts, m.showProgress))
        assertEquals(listOf("complete", "select", "white", "ash"), listOf(m.swipeRight, m.swipeLeft, m.lightBackground, m.darkBackground))
    }
}
