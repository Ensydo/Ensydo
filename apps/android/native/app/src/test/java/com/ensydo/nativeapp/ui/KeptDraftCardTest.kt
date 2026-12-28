package com.ensydo.nativeapp.ui

import androidx.compose.runtime.collectAsState
import com.ensydo.nativeapp.core.TakenFiles
import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.DraftFiles
import com.ensydo.nativeapp.DraftFile
import com.ensydo.nativeapp.CardFiles
import com.ensydo.nativeapp.CardLines
import com.ensydo.nativeapp.AttachActions
import androidx.test.core.app.ApplicationProvider
import android.net.Uri
import android.view.View
import android.app.Application
import androidx.activity.OnBackPressedDispatcher
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.performTextInput
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.ensydo.nativeapp.AddFrom
import com.ensydo.nativeapp.KeptDraft
import com.ensydo.nativeapp.KeptDrafts
import com.ensydo.nativeapp.NewTaskDraft
import com.ensydo.nativeapp.notes.FakeNotesCore
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.awaitNotes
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
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config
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
    private val again = mutableListOf<String>()
    private var closed = 0
    private var unlocked = true
    private var card by mutableIntStateOf(0)
    private lateinit var back: OnBackPressedDispatcher
    private lateinit var view: View

    @After
    fun tearDown() {
        scope.cancel()
        io.close()
        file.delete()
        Vault.testKey = null
    }

    /** [ownStart]: the notification's Speak (App.kt's `req.listen`); [picks]: each card's. */
    private fun show(store: KeptDrafts, files: (() -> CardFiles)? = null, ownStart: Boolean = false, picks: () -> DraftPicks? = { null }, owner: LifecycleOwner? = null, lines: CardLines? = null) = rule.setContent {
        back = LocalOnBackPressedDispatcherOwner.current!!.onBackPressedDispatcher
        view = LocalView.current
        CompositionLocalProvider(LocalLifecycleOwner provides (owner ?: LocalLifecycleOwner.current), LocalCardLines provides lines) {
            EnsydoTheme {
                // A new card each time (App.kt's key of the request).
                key(card) {
                    val held = remember { files?.invoke() }
                    val count = held?.let { h -> h.changes.collectAsState(h.ids()).value.size } ?: 0
                    TaskCardOverlay(
                        req = CardRequest(null, CardOrigin.Plus(Offset(360f, 800f))),
                        listName = "Inbox",
                        inInbox = true,
                        rowRect = { null },
                        onSave = {},
                        onSaveNew = { title, _, draft -> unlocked && added.add(title to draft) },
                        onAddAgain = { title, _, _, sent -> if (unlocked) { again += title; sent() } else card++ },
                        onRename = { _, _ -> },
                        notesCore = FakeNotesCore(),
                        onDone = { closed++ },
                        onCheckOff = {},
                        onUncheck = {},
                        kept = remember { KeptDraftCard(store, "inbox", picks(), ownStart, held) },
                        draftFiles = count,
                    )
                }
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
        await { rule.onAllNodes(hasTestTag("checklist-add") and inSight).fetchSemanticsNodes().isNotEmpty() }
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

    private fun keyboard(dp: Int) {
        rule.runOnUiThread {
            val px = (dp * view.resources.displayMetrics.density).toInt()
            ViewCompat.dispatchApplyWindowInsets(view, WindowInsetsCompat.Builder().setInsets(WindowInsetsCompat.Type.ime(), Insets.of(0, 0, 0, px)).build())
        }
        rule.waitForIdle()
    }

    private fun box(tag: String) = rule.onNode(hasTestTag(tag) and inSight).fetchSemanticsNode().boundsInRoot

    // On its side with the keyboard up, the chip lay on "Add a note": there it comes after the notes (KsYJVaWz).
    // @feature:tasks.draft-kept
    @Test
    @Config(qualifiers = "w800dp-h360dp-land")
    fun onALowCardItsChipComesAfterTheNotes() {
        val store = memory()
        store.keep(KeptDraft("Shop", list = "inbox"), store.account)
        show(store)
        await { count("draft-restored") > 0 && count("notes-row-0") > 0 }
        for (up in listOf(0, 180)) {
            keyboard(up)
            rule.onNodeWithTag("draft-restored").performScrollTo()
            rule.waitForIdle()
            val band = box("card-band")
            assertTrue("reached, over the bottom row: ${box("draft-restored")} $band", box("draft-restored").bottom <= band.top)
            rule.onNodeWithTag("notes-row-0").performScrollTo()
            rule.waitForIdle()
            val note = box("notes-row-0")
            val chip = rule.onNodeWithTag("draft-restored").fetchSemanticsNode()
            assertTrue("the note is in sight: $note", note.height > 0 && note.bottom <= band.top + 1f)
            assertTrue("under the note, not on it", chip.positionInRoot.y >= note.bottom)
        }
        rule.onNodeWithTag("draft-restored").performScrollTo().performClick()
        await { count("draft-restored") == 0 }
        titleIs("")
    }

    // Only the keyboard makes it low here, and a drag closes that: the chip moves once the card is let go.
    // @feature:tasks.draft-kept
    @Test
    @Config(qualifiers = "w412dp-h600dp")
    fun aDragThatClosesTheKeyboardMovesTheChipOnlyOnceItsOver() {
        val store = memory()
        store.keep(KeptDraft("Shop", list = "inbox"), store.account)
        show(store)
        await { count("draft-restored") > 0 && count("notes-row-0") > 0 }
        val scrolls = hasTestTag("draft-restored") and hasAnyAncestor(hasScrollAction())
        fun inBody() = rule.onAllNodes(scrolls, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
        assertFalse("room without the keyboard", inBody())
        keyboard(350)
        assertTrue("low over the keyboard", inBody())
        val at = rule.onNodeWithTag("card-grip", useUnmergedTree = true).fetchSemanticsNode().boundsInRoot.center
        rule.onRoot().performTouchInput { down(at); moveBy(Offset(0f, -30f)) }
        keyboard(0)
        assertTrue("still under the finger", inBody())
        rule.onRoot().performTouchInput { moveBy(Offset(0f, 28f)); advanceEventTime(500); moveBy(Offset(0f, 1f)); up() }
        await { !inBody() }
    }

    // Upright there's room: it stays over the bottom row, whatever is scrolled.
    // @feature:tasks.draft-kept
    @Test
    @Config(qualifiers = "w412dp-h915dp")
    fun uprightItsChipStaysOverTheBottomRow() {
        val store = memory()
        store.keep(KeptDraft("Shop", list = "inbox"), store.account)
        show(store)
        await { count("draft-restored") > 0 }
        keyboard(300)
        val chip = box("draft-restored")
        assertEquals("10 over the bottom row", 10f * view.resources.displayMetrics.density, box("card-band").top - chip.bottom, 1.5f)
    }

    // A restored one whose add failed before its card had closed was kept again: the card doesn't drop it (QbaTq6d6).
    // @feature:tasks.draft-kept
    @Test
    fun keptAgainBeforeItsCardIsDoneItStays() {
        val store = memory()
        store.keep(KeptDraft("Ask about the deposit"))
        val card = KeptDraftCard(store, "inbox", null)
        assertTrue(card.restore())
        val again = KeptDraft("Ask about the deposit today")
        store.keep(again)
        card.added()
        assertEquals(again, store.value.value)
        // Added for good: gone.
        val next = KeptDraftCard(store, "inbox", null)
        assertTrue(next.restore())
        next.added()
        assertNull(store.value.value)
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

    // Back after a kill with a line half typed: started empty, that's gone too, and isn't kept with the next one.
    // @feature:tasks.draft-kept
    @Test
    fun startedEmptyTheHalfTypedLineGoesToo() {
        val store = memory()
        val lines = memoryLines()
        store.keep(KeptDraft("Shop", checklistMode = true))
        lines.save(CardLines.key(CardLines.CHECKLIST, null), "Butt")
        show(store, lines = lines)
        // (What's under the notes shows once they're open, off the main thread.)
        await { count("draft-restored") > 0 && rule.onAllNodes(hasTestTag("checklist-add") and inSight).fetchSemanticsNodes().isNotEmpty() }
        rule.onNode(hasTestTag("checklist-add") and inSight).assert(SemanticsMatcher.expectValue(SemanticsProperties.EditableText, AnnotatedString("Butt")))
        rule.onNode(hasTestTag("draft-restored") and inSight).performClick()
        rule.waitForIdle()
        titleIs("")
        rule.runOnIdle { back.onBackPressed() }
        await { closed == 1 }
        assertNull(store.value.value)
        assertEquals(emptyMap<String, String>(), lines.value.value)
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

    // A file picked is saved as text is: the app killed with the card open starts the next one with it.
    // @feature:tasks.draft-kept
    @Test
    fun savedAsAFileIsPickedSoANewProcessStartsWithIt() {
        Vault.testKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        val drafts = DraftFiles()
        val app = ApplicationProvider.getApplicationContext<Application>()
        val attach = AttachActions(app.contentResolver, FilesHub(), scope, TakenFiles(File(app.cacheDir, "taken")), { Uri.fromFile(it) }, drafts = drafts) { true }
        val store = KeptDrafts({ file }, scope, io, dropped = attach::throwAway)
        val keys = mutableListOf<String>()
        show(store, files = { drafts.open("ada").let { keys += it; CardFiles(it, drafts, attach) } })
        await { count("new-task-input") > 0 }
        drafts.add(keys.single(), listOf(DraftFile("f1", Uri.parse("content://docs/offer"), "Offer.pdf", 7, "application/pdf", lasting = true)))
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(KEPT_SAVE_AFTER_MS + 100)
        await { runBlocking { withContext(io) { file.exists() } } }
        assertEquals(0, closed)

        val after = DraftFiles()
        val next = KeptDrafts({ file }, scope, io, reopen = { after.open("", it) })
        next.load()
        runBlocking { withContext(io) {} }
        assertEquals(listOf("Offer.pdf"), after.lasting(next.value.value!!.files!!).map { it.name })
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

    // ✓ before the app is unlocked (it opens with its lists first): nothing is sent, so what's written is kept, as is the restored one.
    // @feature:tasks.draft-kept
    @Test
    fun notSentItsKeptForTheNextCard() {
        unlocked = false
        val store = memory()
        show(store)
        rule.onNode(hasTestTag("new-task-input") and inSight).performTextInput("Buy stamps")
        rule.onNode(hasTestTag("new-task-save") and inSight).performClick()
        await { closed == 1 }
        await { store.value.value?.title == "Buy stamps" }

        next()
        titleIs("Buy stamps")
        rule.onNode(hasTestTag("new-task-save") and inSight).performClick()
        await { closed == 2 }
        await { store.value.value?.title == "Buy stamps" }

        unlocked = true
        next()
        titleIs("Buy stamps")
        rule.onNode(hasTestTag("new-task-save") and inSight).performClick()
        await { store.value.value == null }
        assertEquals("Buy stamps", added.single().first)
    }

    // Shift+Enter before the app is unlocked: nothing is sent, so it's kept too.
    // @feature:tasks.draft-kept
    @Test
    fun shiftEnterNotSentKeepsIt() {
        unlocked = false
        val store = memory()
        show(store)
        rule.onNode(hasTestTag("new-task-input") and inSight).performTextInput("Buy stamps")
        title().performKeyInput {
            keyDown(Key.ShiftLeft)
            pressKey(Key.Enter)
            keyUp(Key.ShiftLeft)
        }
        rule.waitForIdle()
        await { store.value.value?.title == "Buy stamps" }
        titleIs("Buy stamps")
        assertEquals(emptyList<String>(), again)
    }

    // Only notes written: kept, and back in the next card's notes, added with it.
    // @feature:tasks.draft-kept
    @Test
    fun notesAloneAreKeptAndRestored() {
        val store = memory()
        show(store)
        rule.awaitNotes()
        rule.onNode(hasTestTag("notes-row-0") and inSight).performTextInput("!")
        await { store.value.value == null }
        rule.runOnIdle { back.onBackPressed() }
        await { closed == 1 }
        await { store.value.value?.body == "md1" }
        assertEquals("", store.value.value!!.title)

        next()
        await { count("draft-restored") > 0 }
        rule.onNode(hasTestTag("new-task-input") and inSight).performTextInput("Shop")
        rule.onNode(hasTestTag("new-task-save") and inSight).performClick()
        await { added.isNotEmpty() }
        assertEquals("md1", added.single().second.body)
    }

    // Shift+Enter adds it for the next card to follow: the restored one is let go too.
    // @feature:tasks.draft-kept @feature:tasks.add-again
    @Test
    fun shiftEnterLetsTheRestoredOneGo() {
        val store = memory()
        store.keep(KeptDraft("Rent a car"))
        show(store)
        await { count("draft-restored") > 0 }
        rule.onNode(hasTestTag("new-task-input") and inSight).performKeyInput {
            keyDown(Key.ShiftLeft)
            pressKey(Key.Enter)
            keyUp(Key.ShiftLeft)
        }
        await { again.isNotEmpty() }
        assertEquals(listOf("Rent a car"), again)
        await { store.value.value == null }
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

    // The app goes to the background: saved at once, before the pause in typing is over.
    // @feature:tasks.draft-kept
    @Test
    fun savedAtOnceWhenTheAppGoesToTheBackground() {
        Vault.testKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        val store = KeptDrafts({ file }, scope, io)
        val owner = object : LifecycleOwner {
            override val lifecycle = LifecycleRegistry(this).apply { currentState = Lifecycle.State.RESUMED }
        }
        show(store, owner = owner)
        await { count("new-task-input") > 0 }
        rule.mainClock.autoAdvance = false
        rule.onNode(hasTestTag("new-task-input") and inSight).performTextInput("Call mum")
        rule.runOnIdle { owner.lifecycle.handleLifecycleEvent(Lifecycle.Event.ON_STOP) }
        runBlocking { withContext(io) {} }
        rule.mainClock.autoAdvance = true
        val after = KeptDrafts({ file }, scope, io)
        after.load()
        runBlocking { withContext(io) {} }
        assertEquals("Call mum", after.value.value?.title)
        // Not given up: what's kept for other cards is still nothing.
        assertNull(store.value.value)
    }

    // Its picks are kept with it and come back with it; written for another list, its assignee
    // doesn't; a pick takes its chip, as a change of text does.
    // @feature:tasks.draft-kept
    @Test
    fun itsPicksAreKeptAndRestored() {
        val store = memory()
        val core = DraftPicksTest.Core()
        store.keep(KeptDraft("Water the plants", picks = """{"taps":"p"}""", list = "home"))
        val made = mutableListOf<DraftPicks>()
        show(store, picks = { DraftPicks(core, "inbox", AddFrom { JSONObject().put("from", "other") }, scope).also { made += it } })
        await { count("draft-restored") > 0 }
        titleIs("Water the plants")
        // Its picks back ("p"), then the assignee taken away ("a").
        await { JSONObject(made.single().picks).optString("taps") == "pa" }
        assertTrue(core.inputs.last().getJSONObject("edit").isNull("assignee"))
        assertEquals(1, count("draft-restored"))
        rule.runOnIdle { made.single().priority(2) }
        await { count("draft-restored") == 0 }
        await { JSONObject(made.single().picks).optString("taps") == "pap" }
        rule.runOnIdle { back.onBackPressed() }
        await { closed == 1 }
        await { store.value.value?.picks?.let { JSONObject(it).optString("taps") } == "pap" }
        assertEquals("inbox", store.value.value?.list)

        // The next card (the same list): its picks as they were, its assignee left.
        next()
        await { count("draft-restored") > 0 }
        await { made.size == 2 && JSONObject(made[1].picks).optString("taps") == "pap" }
        rule.waitForIdle()
        assertEquals(1, core.inputs.count { it.optJSONObject("edit")?.optString("pick") == "assignee" })
        assertEquals(1, count("draft-restored"))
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

    // Back with only a file on it: kept, the next card has the file, and ✓ adds it as an unnamed task.
    // @feature:tasks.draft-kept
    @Test
    fun aFileAloneIsKeptAndAddedFromTheNextCard() {
        val drafts = DraftFiles()
        val hub = FilesHub()
        val app = ApplicationProvider.getApplicationContext<Application>()
        val attach = AttachActions(app.contentResolver, hub, scope, TakenFiles(File(app.cacheDir, "taken")), { Uri.fromFile(it) }, drafts = drafts) { true }
        val store = KeptDrafts(null, scope, dropped = attach::throwAway)
        val keys = mutableListOf<String>()
        show(store, files = { drafts.open("ada").let { keys += it; CardFiles(it, drafts, attach) } })
        await { count("new-task-input") > 0 }
        drafts.add(keys.single(), listOf(DraftFile("f1", Uri.EMPTY, "Offer.pdf", 7, "application/pdf")))
        rule.waitForIdle()
        rule.runOnIdle { back.onBackPressed() }
        await { closed == 1 }
        assertEquals(emptyList<Pair<String, NewTaskDraft>>(), added)
        assertTrue(store.value.value!!.hasFiles)

        next()
        await { count("draft-restored") > 0 }
        assertEquals(listOf("f1"), drafts.ids(keys.last()))
        rule.onNode(hasTestTag("new-task-save") and inSight).performClick()
        await { closed == 2 }
        assertEquals(listOf("" to 1), added.map { it.first to it.second.files })
        assertEquals(null, store.value.value)
    }

    // Typed after Add and start another, and closed before the next card was there: the next new task starts with it.
    // @feature:tasks.draft-kept
    // @feature:tasks.add-again
    @Test
    fun whatWasTypedForTheNextOneIsKept() = runBlocking {
        val store = memory()
        KeptDraftCard(store, "inbox", null).closed(null, added = true, next = "Bread")
        assertEquals("Bread", store.value.value?.title)
    }
}
