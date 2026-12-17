package com.ensydo.nativeapp

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** When the app's language starts the core's screens again (AppViewModel.languageShown). */
class ScreensLanguageTest {
    // @feature:settings.language
    @Test
    fun nothingBeforeTheScreensStarted() {
        val l = ScreensLanguage()
        assertFalse(l.changedTo("de"))
        assertFalse(l.changedTo("en"))
    }

    // @feature:settings.language
    @Test
    fun aRotationInTheSameLanguageStartsNothing() {
        val l = ScreensLanguage()
        l.started("en")
        assertFalse(l.changedTo("en"))
        assertFalse(l.changedTo("en"))
    }

    // @feature:settings.language
    @Test
    fun anotherLanguageStartsThemOnceAndAgainForTheNext() {
        val l = ScreensLanguage()
        l.started("en")
        assertTrue(l.changedTo("de"))
        assertFalse(l.changedTo("de"))
        assertTrue(l.changedTo("en"))
        // A new session's start sets it again.
        l.started("de")
        assertFalse(l.changedTo("de"))
    }
}
