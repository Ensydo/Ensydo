package com.ensydo.nativeapp.ui

import androidx.activity.OnBackPressedDispatcher
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.KeptDraft
import com.ensydo.nativeapp.KeptDrafts
import com.ensydo.nativeapp.NewTaskDraft
import com.ensydo.nativeapp.notes.FakeNotesCore
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.shared.Vault
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.util.concurrent.Executors
import javax.crypto.KeyGenerator

/**
 * A new task's card given up is kept for the next one (the web's kept-draft.spec.ts): given up
 * without being added (Back, with a title or not, Esc, the card gone), what's written is kept, the
 * next card starts with it and says so with its chip (a tap starts empty), ✓ adds it and nothing's
 * kept after; written into the file as it's typed, so a new process (the app killed with the card
 * open) starts the next new task with it.
 */
@OptIn(ExperimentalTestApi::class)
class KeptDraftCardTest : NotesComposeTest() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val io = Executors.newSingleThreadExecutor().asCoroutineDispatcher()
    private val file = File.createTempFile("kept", "draft").also { it.delete() }
    private val added = mutableListOf<Pair<String, NewTaskDraft>>()
    private var closed = 0
    private var card by mutableIntStateOf(0)
    private lateinit var back: OnBackPressedDispatcher

    @After
    fun tearDown() {
        scope.cancel()
        io.close()
        file.delete()
        Vault.testKey = null
    }

    /** [ownStart]: the notification's Speak (App.kt's `req.listen`). */
    private fun show(store: KeptDrafts, ownStart: Boolean = false) = rule.setContent {
        back = LocalOnBackPressedDispatcherOwner.current!!.onBackPressedDispatcher
        EnsydoTheme {
            // A new card each time (App.kt's key of the request).
            key(card) {
                TaskCardOverlay(
                    req = CardRequest(null, CardOrigin.Plus(Offset(360f, 800f))),
                    listName = "Inbox",
                    inInbox = true,
                    rowRect = { null },
                    onSave = {},
                    onSaveNew = { title, _, draft -> added += title to draft },
                    onRename = { _, _ -> },
                    notesCore = FakeNotesCore(),
                    onDone = { closed++ },
                    onCheckOff = {},
                    onUncheck = {},
                    kept = remember { KeptDraftCard(store, "inbox", null, ownStart) },
                )
            }
        }
    }

    private fun next() {
        card++
        rule.waitForIdle()
    }

    private fun title() = rule.onNodeWithTag("new-task-input")

    /** The title as typed (not its placeholder). */
    private fun titleIs(text: String) = title().assert(SemanticsMatcher.expectValue(SemanticsProperties.EditableText, AnnotatedString(text)))

    private fun memory() = KeptDrafts(null, scope)

    // Back with no title (only a checklist line): nothing's added, it's kept; the next card starts
    // with it and ✓ adds it, nothing kept after.
    // @feature:tasks.draft-kept
    @Test
    fun givenUpWithoutATitleItsKeptAndTheNextCardStartsWithIt() {
        val store = memory()
        show(store)
        await { count("checklist-toggle") > 0 }
        rule.onNode(hasTestTag("checklist-toggle") and inSight).performClick()
        rule.waitForIdle()
        rule.onNode(hasTestTag("checklist-add") and inSight).performTextInput("Oat milk")
        rule.onNode(hasTestTag("checklist-add") and inSight).performImeAction()
        rule.waitForIdle()
        rule.runOnIdle { back.onBackPressed() }
        await { closed == 1 }
        assertEquals(emptyList<Pair<String, NewTaskDraft>>(), added)
        assertEquals(listOf("Oat milk"), store.value.value?.lines?.map { it.text })
        assertTrue(store.value.value!!.checklistMode)

        next()
        await { count("draft-restored") > 0 }
        rule.onNode(hasTestTag("new-task-input") and inSight).performTextInput("Shop")
        // Changed: its chip goes.
        await { count("draft-restored") == 0 }
        rule.onNode(hasTestTag("new-task-save") and inSight).performClick()
        await { added.isNotEmpty() }
        assertEquals("Shop", added.single().first)
        assertEquals(listOf("Oat milk"), added.single().second.checklist.map { it.text })
        await { store.value.value == null }

        next()
        rule.waitForIdle()
        titleIs("")
        assertEquals(0, count("draft-restored"))
    }

    // @feature:tasks.draft-kept
    @Test
    fun itsChipStartsEmptyAndThatsKeptToo() {
        val store = memory()
        store.keep(KeptDraft("Ask about the deposit"))
        show(store)
        await { count("draft-restored") > 0 }
        titleIs("Ask about the deposit")
        rule.onNode(hasTestTag("draft-restored") and inSight).performClick()
        rule.waitForIdle()
        titleIs("")
        assertEquals(0, count("draft-restored"))
        assertNull(store.value.value)
        // Given up empty: the next one is empty too.
        rule.runOnIdle { back.onBackPressed() }
        await { closed == 1 }
        next()
        titleIs("")
        assertEquals(0, count("draft-restored"))
    }

    // The chip goes with the first change to the restored one (RQ4ZD01J); what's kept stays until it's given up.
    // @feature:tasks.draft-kept
    @Test
    fun theChipGoesWithTheFirstChange() {
        val store = memory()
        store.keep(KeptDraft("Call"))
        show(store)
        await { count("draft-restored") > 0 }
        rule.onNode(hasTestTag("new-task-input") and inSight).performTextInput(" the dentist")
        await { count("draft-restored") == 0 }
        // The card goes without a close (another screen): given up, kept as it was written.
        next()
        await { store.value.value?.title == "Call the dentist" }
    }

    // Killed in the background with the card open: written as it was typed, the next start begins with it (GtVBqv8a).
    // @feature:tasks.draft-kept
    @Test
    fun savedAsItsTypedSoANewProcessStartsWithIt() {
        Vault.testKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        val store = KeptDrafts({ file }, scope, io)
        show(store)
        rule.onNode(hasTestTag("new-task-input") and inSight).performTextInput("Water the plants")
        // After the pause in typing, without closing the card.
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(KEPT_SAVE_AFTER_MS + 100)
        await { runBlocking { withContext(io) { file.exists() } } }
        assertEquals(0, closed)
        // What's kept for other cards meanwhile is still nothing.
        assertNull(store.value.value)

        val after = KeptDrafts({ file }, scope, io)
        after.load()
        runBlocking { withContext(io) {} }
        assertEquals("Water the plants", after.value.value?.title)
    }

    // Signed out with the card open: the file goes, and neither its pending save nor its give-up
    // brings it back, so the next account's new task starts empty.
    // @feature:tasks.draft-kept
    @Test
    fun signedOutTheOpenCardKeepsNothing() {
        Vault.testKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        val store = KeptDrafts({ file }, scope, io)
        show(store)
        rule.onNode(hasTestTag("new-task-input") and inSight).performTextInput("Payslip")
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(KEPT_SAVE_AFTER_MS + 100)
        await { runBlocking { withContext(io) { file.exists() } } }
        rule.onNode(hasTestTag("new-task-input") and inSight).performTextInput(" 2026")
        rule.runOnIdle { store.signedOut() }
        // Its save after the pause in typing, then the card gone (signed out, the screen changes).
        rule.mainClock.advanceTimeBy(KEPT_SAVE_AFTER_MS + 100)
        rule.waitForIdle()
        next()
        runBlocking { withContext(io) {} }
        assertNull(store.value.value)
        assertFalse(file.exists())
        titleIs("")
        assertEquals(0, count("draft-restored"))
    }

    // The notification's Speak: the card starts listening, so the kept one isn't taken (nor mixed
    // into what's said), and it stays kept for the next new task (the web's `ownStart`).
    // @feature:tasks.draft-kept @feature:tasks.voice-add
    @Test
    fun aCardThatStartsOnItsOwnDoesNotTakeTheKeptOne() {
        val store = memory()
        store.keep(KeptDraft("Ask about the deposit"))
        show(store, ownStart = true)
        await { count("new-task-input") > 0 }
        rule.waitForIdle()
        titleIs("")
        assertEquals(0, count("draft-restored"))
        rule.runOnIdle { back.onBackPressed() }
        await { closed == 1 }
        assertEquals("Ask about the deposit", store.value.value?.title)
    }

    // Back with a title keeps it too, as the web's phone sheet closed by Back, a tap beside it or a
    // swipe down does: only ✓ adds it.
    // @feature:tasks.draft-kept
    @Test
    fun backWithATitleKeepsItRatherThanAddingIt() {
        val store = memory()
        show(store)
        rule.onNode(hasTestTag("new-task-input") and inSight).performTextInput("Buy stamps")
        rule.runOnIdle { back.onBackPressed() }
        await { closed == 1 }
        await { store.value.value?.title == "Buy stamps" }
        assertEquals(emptyList<Pair<String, NewTaskDraft>>(), added)
    }

    // TalkBack reads the chip as a button that says what it does, not its text (the web's aria-label).
    // @feature:tasks.draft-kept
    @Test
    fun itsChipIsAButtonThatSaysWhatItDoes() {
        val store = memory()
        store.keep(KeptDraft("Call"))
        show(store)
        await { count("draft-restored") > 0 }
        rule.onNode(hasTestTag("draft-restored") and inSight)
            .assert(hasClickAction())
            .assert(hasContentDescription("Start empty: drop the task kept from last time"))
            .assert(SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Button))
            .assert(!hasText("Draft restored"))
    }
}
