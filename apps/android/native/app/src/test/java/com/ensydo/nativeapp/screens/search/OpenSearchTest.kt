package com.ensydo.nativeapp.screens.search

import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTextInput
import androidx.lifecycle.SavedStateHandle
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.FloatSearch
import com.ensydo.nativeapp.ui.KeepSearchOpen
import com.ensydo.nativeapp.ui.SearchPick
import com.ensydo.shared.Vault
import javax.crypto.KeyGenerator
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** The search that's open, with what's typed in it, is still there on a screen built anew and after Android ended the app (8nq2R9Xq). */
class OpenSearchTest : NotesComposeTest() {
    private object Core : ScreenSource {
        override fun watch(key: String, onChange: () -> Unit) = AutoCloseable { }

        override fun read(key: String): String? = null

        override fun send(event: () -> JSONObject) = Unit
    }

    private val lisbon = FilterOption(FilterKind.List, "in:trip", "Trip to Lisbon")
    private var handle = SavedStateHandle()
    private var search by mutableStateOf(SearchViewModel(Core, saved = handle))
    private var turns by mutableIntStateOf(0)
    private var signedOut by mutableStateOf(false)
    private lateinit var ui: Chrome

    @Before
    fun aKey() {
        Vault.testKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
    }

    @After
    fun noKey() {
        Vault.testKey = null
    }

    private fun show() = rule.setContent {
        EnsydoTheme {
            key(turns) {
                ui = remember { Chrome() }
                KeepSearchOpen(ui, search, signedOut)
                if (ui.searchLifted) FloatSearch(search, SearchPick({}, {}), onClose = { ui.searchLifted = false })
            }
        }
    }

    private fun turn() {
        rule.runOnIdle { turns++ }
        rule.waitForIdle()
    }

    private fun ended() {
        rule.runOnIdle {
            handle = SavedStateHandle.createHandle(handle.savedStateProvider().saveState(), null)
            search = SearchViewModel(Core, saved = handle)
            turns++
        }
        rule.waitForIdle()
    }

    private fun searchFor(words: String) {
        rule.runOnIdle { ui.searchLifted = true }
        rule.onNodeWithTag("search-input").performTextInput(words)
        rule.waitForIdle()
    }

    private fun savedText(): String {
        val parcel = android.os.Parcel.obtain()
        try {
            parcel.writeBundle(rule.runOnIdle { handle.savedStateProvider().saveState() })
            return parcel.marshall().let { String(it, Charsets.UTF_16LE) + String(it.drop(2).toByteArray(), Charsets.UTF_16LE) + String(it, Charsets.UTF_8) }
        } finally {
            parcel.recycle()
        }
    }

    // @feature:search.search
    @Test
    fun theOpenSearchIsBackWithItsWordsAndFilters() {
        show()
        rule.runOnIdle { search.pick(lisbon) }
        searchFor("dentist")
        turn()
        rule.onNodeWithTag("search-input").assertTextContains("dentist")
        ended()
        rule.onNodeWithTag("search-input").assertTextContains("dentist")
        assertEquals(listOf(lisbon), search.filters.value)
        // Closed, it stays closed.
        rule.runOnIdle { ui.searchLifted = false }
        ended()
        rule.onNodeWithTag("search-input").assertDoesNotExist()
    }

    /** The system keeps the saved state in the clear. */
    @Test
    fun whatIsSearchedForIsntInTheClearInTheSavedState() {
        show()
        rule.runOnIdle { search.pick(lisbon) }
        searchFor("dentist")
        val text = savedText()
        assertTrue("openSearch" in text)
        listOf("dentist", "Lisbon", "trip").forEach { assertFalse(it, it in text) }
    }

    @Test
    fun signedOutNothingOfItComesBack() {
        show()
        searchFor("dentist")
        // (The server ended the session: nobody closed the search.)
        rule.runOnIdle { signedOut = true }
        rule.onNodeWithTag("search-input").assertDoesNotExist()
        rule.runOnIdle { signedOut = false }
        rule.onNodeWithTag("search-input").assertDoesNotExist()
        ended()
        rule.onNodeWithTag("search-input").assertDoesNotExist()
        assertEquals("", search.query)
    }
}
