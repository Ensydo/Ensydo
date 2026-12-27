package com.ensydo.nativeapp.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.foundation.layout.Column
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsEnabled
import androidx.test.core.app.ApplicationProvider
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.ui.account.LinkTake
import com.ensydo.nativeapp.ui.account.PasteLinkBody
import com.ensydo.nativeapp.ui.account.UnlockOtherGroup
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

/** Settings' "Unlock another device" on the unlocked phone: Scan, and a pasted link the core reads. */
class UnlockOtherComposeTest : NotesComposeTest() {
    private val taken = mutableListOf<String>()
    private var closed = 0

    private fun paste(answer: LinkTake) {
        rule.setContent {
            EnsydoTheme {
                Column {
                    PasteLinkBody({ text ->
                        taken += text
                        answer
                    }, onClose = { closed++ })
                }
            }
        }
        rule.onNode(hasTestTag("unlock-other-link") and inSight).performTextInput(" https://tasks.example.org/link#x ")
        rule.onNode(hasTestTag("unlock-other-submit") and inSight).performClick()
        await { taken.isNotEmpty() }
    }

    // @feature:account.unlock-other-device
    @Test
    fun theRowOffersScanAndPaste() {
        rule.setContent { EnsydoTheme { UnlockOtherGroup(camera = true, take = { LinkTake.NotALink }) } }
        rule.onNode(hasText("Unlock another device") and inSight).assertExists()
        val scan = rule.onNode(hasTestTag("unlock-other-row-action") and inSight).fetchSemanticsNode()
        assertEquals("Scan", scan.config[SemanticsActions.OnClick].label)
        rule.onNode(hasTestTag("unlock-other-paste") and inSight).assertTextContains("Paste link")
    }

    // @feature:account.unlock-other-device
    @Test
    fun withoutACameraAppOnlyPasteIsOffered() {
        rule.setContent { EnsydoTheme { UnlockOtherGroup(camera = false, take = { LinkTake.NotALink }) } }
        assertEquals(0, count("unlock-other-row-action"))
        assertEquals(1, count("unlock-other-paste"))
    }

    // @feature:account.unlock-other-device
    @Test
    fun aPastedLinkOfThisAccountIsAskedAboutAndTheSheetCloses() {
        paste(LinkTake.Asked)
        await { closed == 1 }
        // The core gets it as pasted (it trims it itself).
        assertEquals(listOf(" https://tasks.example.org/link#x "), taken)
        assertEquals(0, count("unlock-other-refused"))
    }

    // @feature:account.unlock-other-device
    @Test
    fun aLinkOfAnotherServerIsRefusedInPlainWords() {
        paste(LinkTake.OtherServer("tasks.example.org", "app.ensydo.com"))
        await { count("unlock-other-refused") == 1 }
        rule.onNode(hasTestTag("unlock-other-refused") and inSight).assertTextContains(
            "This code is for tasks.example.org, but this phone is signed in to app.ensydo.com.",
            substring = true,
        )
        assertEquals(0, closed)
    }

    // @feature:account.unlock-other-device
    @Test
    fun aTakenLinkLeavesTheClipboard() {
        val clipboard = ApplicationProvider.getApplicationContext<Context>().getSystemService(ClipboardManager::class.java)
        clipboard.setPrimaryClip(ClipData.newPlainText("", "https://tasks.example.org/link#x"))
        paste(LinkTake.Asked)
        await { closed == 1 }
        assertFalse(clipboard.primaryClip?.getItemAt(0)?.text?.toString().orEmpty().contains("link#x"))
    }

    // @feature:account.unlock-other-device
    @Test
    fun aFailureIsNotACodeAndTheFormStaysUsable() {
        rule.setContent {
            EnsydoTheme { Column { PasteLinkBody({ error("boom") }, onClose = { closed++ }) } }
        }
        rule.onNode(hasTestTag("unlock-other-link") and inSight).performTextInput("x")
        rule.onNode(hasTestTag("unlock-other-submit") and inSight).performClick()
        await { count("unlock-other-refused") == 1 }
        rule.onNode(hasTestTag("unlock-other-refused") and inSight).assertTextContains("That isn't a code", substring = true)
        rule.onNode(hasTestTag("unlock-other-submit") and inSight).assertIsEnabled()
    }

    // @feature:account.unlock-other-device
    @Test
    fun somethingElseIsNotACode() {
        paste(LinkTake.NotALink)
        await { count("unlock-other-refused") == 1 }
        rule.onNode(hasTestTag("unlock-other-refused") and inSight)
            .assertTextContains("That isn't a code for unlocking a device.", substring = true)
        assertEquals(0, closed)
    }
}
