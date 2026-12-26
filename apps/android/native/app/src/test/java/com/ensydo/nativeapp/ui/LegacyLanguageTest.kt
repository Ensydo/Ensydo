package com.ensydo.nativeapp.ui

import android.content.res.Configuration
import android.os.LocaleList
import androidx.test.core.app.ApplicationProvider
import java.util.Locale
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** Settings › Language before Android 13: the app's own per-app language (LegacyLanguage). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [30])
class LegacyLanguageTest {
    private val context = ApplicationProvider.getApplicationContext<android.content.Context>()

    @After
    fun back() {
        LegacyLanguage.write(context, LocaleList.getEmptyLocaleList())
        Locale.setDefault(Locale.ENGLISH)
    }

    // @feature:settings.language
    @Test
    fun aChoiceIsKeptAndTheActivityIsMadeInIt() {
        LegacyLanguage.write(context, LocaleList.forLanguageTags("de"))
        assertEquals("de", LegacyLanguage.read(context).toLanguageTags())
        val wrapped = LegacyLanguage.wrap(context)
        assertEquals("de", wrapped.resources.configuration.locales[0].language)
        assertEquals("de", Locale.getDefault().language)
    }

    /** Its activity isn't made anew when the phone turns: German stayed laid out for the phone upright. */
    @Test
    fun inTheChosenLanguageTheScreensSizeIsStillTheWindows() {
        LegacyLanguage.write(context, LocaleList.forLanguageTags("de"))
        RuntimeEnvironment.setQualifiers("w400dp-h800dp-port")
        val wrapped = LegacyLanguage.wrap(context)
        RuntimeEnvironment.setQualifiers("w800dp-h400dp-land")
        val now = wrapped.resources.configuration
        assertEquals(800 to Configuration.ORIENTATION_LANDSCAPE, now.screenWidthDp to now.orientation)
        assertEquals("de", now.locales[0].language)
    }

    /** Android sets the process's language back to the system's with each turn: day headings turned English. */
    @Test
    fun turnedTheProcessStillSpeaksTheChosenLanguage() {
        LegacyLanguage.write(context, LocaleList.forLanguageTags("de"))
        LegacyLanguage.wrap(context)
        Locale.setDefault(Locale.ENGLISH)
        LegacyLanguage.turned()
        assertEquals("de", Locale.getDefault().language)
    }

    // @feature:settings.language
    @Test
    fun systemLeavesTheContextAsItIs() {
        LegacyLanguage.write(context, LocaleList.getEmptyLocaleList())
        assertSame(context, LegacyLanguage.wrap(context))
        assertEquals(LanguageChoice.System, LanguageStore.choiceOf(LegacyLanguage.read(context)))
    }
}
