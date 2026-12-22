package com.ensydo.nativeapp.ui.dates

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.settings.LocalSynced
import com.ensydo.nativeapp.screens.settings.SettingsModel
import com.ensydo.nativeapp.ui.EnsydoTheme
import java.time.DayOfWeek
import java.time.temporal.WeekFields
import java.util.Locale
import org.junit.Assert.assertEquals
import org.junit.Test

/** The When picker's calendar starts its weeks where Settings › General says, as Repeat's days do. */
class WeekStartTest : NotesComposeTest() {
    private fun firstColumn(weekStart: String): String {
        rule.setContent {
            CompositionLocalProvider(LocalSynced provides SettingsModel(weekStart = weekStart)) {
                EnsydoTheme { Calendar("2015-12-17", deadline = false, tag = "cal") {} }
            }
        }
        val names = setOf("Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday")
        val said = SemanticsMatcher("a weekday's name") { n -> n.config.getOrNull(SemanticsProperties.ContentDescription)?.any { it in names } == true }
        val nodes = rule.onAllNodes(said, useUnmergedTree = true).fetchSemanticsNodes()
        return nodes.minBy { it.boundsInRoot.left }.config[SemanticsProperties.ContentDescription].first { it in names }
    }

    // @feature:tasks.due-date
    @Test
    fun sunday() = assertEquals("Sunday", firstColumn("sun"))

    // @feature:tasks.due-date
    @Test
    fun monday() = assertEquals("Monday", firstColumn("mon"))

    @Test
    fun theLanguageStaysAndTheDevicesOwnFirstDayGivesWay() {
        for (tag in listOf("de-DE", "en-US", "en-GB", "en-US-u-fw-mon", "de-DE-u-fw-sun", "en-EG", "ar-EG", "de-DE-u-fw-sat")) {
            val l = Locale.forLanguageTag(tag)
            for (day in 0..1) {
                val w = weekLocale(l, day)
                assertEquals("$tag $day", if (day == 0) DayOfWeek.SUNDAY else DayOfWeek.MONDAY, WeekFields.of(w).firstDayOfWeek)
                assertEquals(l.language, w.language)
            }
        }
    }
}
