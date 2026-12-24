package com.ensydo.nativeapp

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** Titles for links on this phone: on by default, switched off it reads nothing, and the choice outlasts a restart. */
@RunWith(RobolectricTestRunner::class)
class LinkTitlesStoreTest {
    private val prefs = ApplicationProvider.getApplicationContext<Context>().getSharedPreferences(LinkTitlesStore.PREFS, Context.MODE_PRIVATE)

    @Before
    fun clear() {
        prefs.edit().clear().commit()
    }

    private val asked = mutableListOf<String>()

    private fun reader(store: LinkTitlesStore) =
        LinkTitles(on = { store.on }, fetch = { url -> synchronized(asked) { asked += url }; "<title>T</title>" }, title = { "T" })

    // @feature:tasks.link-titles
    @Test
    fun onByDefaultThePhoneReadsThePage() = runBlocking {
        val store = LinkTitlesStore { prefs }
        store.load().join()
        assertEquals(true, store.state.value)
        assertEquals(mapOf("https://example.com/a" to "T"), reader(store).titles(listOf("https://example.com/a")))
        assertEquals(listOf("https://example.com/a"), asked)
    }

    // @feature:tasks.link-titles
    @Test
    fun switchedOffNoPageIsRead() = runBlocking {
        val store = LinkTitlesStore { prefs }
        store.load().join()
        store.set(false).join()
        assertEquals(emptyMap<String, String>(), reader(store).titles(listOf("https://example.com/a")))
        assertEquals(emptyList<String>(), asked)
    }

    // @feature:tasks.link-titles
    @Test
    fun beforeItsReadNoPageIsRead() = runBlocking {
        // Not read yet (the start's first moments): someone who switched it off isn't read for.
        val store = LinkTitlesStore { prefs }
        assertEquals(emptyMap<String, String>(), reader(store).titles(listOf("https://example.com/a")))
        assertEquals(emptyList<String>(), asked)
    }

    // @feature:tasks.link-titles
    @Test
    fun aChoiceThatCantBeReadReadsNoPage() = runBlocking {
        val store = LinkTitlesStore { error("no preferences") }
        store.load().join()
        assertEquals(false, store.state.value)
        assertEquals(emptyMap<String, String>(), reader(store).titles(listOf("https://example.com/a")))
        assertEquals(emptyList<String>(), asked)
    }

    // @feature:tasks.link-titles
    @Test
    fun switchedOffStaysOffAfterARestart() = runBlocking {
        val before = LinkTitlesStore { prefs }
        before.load().join()
        before.set(false).join()
        // The app started again: a new store over the same preferences.
        val after = LinkTitlesStore { prefs }
        after.load().join()
        assertEquals(false, after.state.value)
        assertEquals(emptyMap<String, String>(), reader(after).titles(listOf("https://example.com/a")))
        assertEquals(emptyList<String>(), asked)
        // And on again stays on.
        after.set(true).join()
        val again = LinkTitlesStore { prefs }
        again.load().join()
        assertEquals(true, again.state.value)
    }
}
