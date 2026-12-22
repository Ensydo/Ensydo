package com.ensydo.nativeapp.ui

import android.os.LocaleList
import androidx.test.core.app.ApplicationProvider
import java.util.Locale
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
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

    // @feature:settings.language
    @Test
    fun systemLeavesTheContextAsItIs() {
        LegacyLanguage.write(context, LocaleList.getEmptyLocaleList())
        assertSame(context, LegacyLanguage.wrap(context))
        assertEquals(LanguageChoice.System, LanguageStore.choiceOf(LegacyLanguage.read(context)))
    }
}
