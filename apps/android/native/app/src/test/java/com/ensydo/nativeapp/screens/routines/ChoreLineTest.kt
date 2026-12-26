package com.ensydo.nativeapp.screens.routines

import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.onNodeWithTag
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import org.junit.Test

/** A chore's line of whose turn it is and who did it last (`routine-view.ts` `turnText`, `lastText`). */
class ChoreLineTest : NotesComposeTest() {
    private val plain = sampleRoutines.groups.first().routines.first { it.kind == "chore" }.copy(turn = null, yourTurn = false, last = null)

    // @feature:habits.chores
    @Test
    fun saysWhoseTurnAndWhoWasLast() {
        var r by mutableStateOf(plain)
        rule.setContent { EnsydoTheme { ChoreLine(r, LocalColors.current) } }
        rule.onNodeWithTag("routine-turn").assertDoesNotExist()
        rule.onNodeWithTag("routine-last").assertDoesNotExist()

        r = plain.copy(turn = "u3", turnName = "Kim", last = LastDone("Sam", you = false, days = 3))
        rule.onNodeWithTag("routine-turn").assertTextEquals("Kim's turn")
        rule.onNodeWithTag("routine-last").assertTextEquals("Last: Sam, 3 days ago")

        r = plain.copy(turn = "me", yourTurn = true, last = LastDone("", you = true, days = 1))
        rule.onNodeWithTag("routine-turn").assertTextEquals("Your turn")
        rule.onNodeWithTag("routine-last").assertTextEquals("Last: you, yesterday")

        r = plain.copy(last = LastDone("", you = true, days = 0))
        rule.onNodeWithTag("routine-last").assertTextEquals("Last: you, today")

        // Checked in where it's a day later already.
        r = plain.copy(last = LastDone("Sam", you = false, days = -1))
        rule.onNodeWithTag("routine-last").assertTextEquals("Last: Sam, tomorrow")

        // Someone whose name isn't known yet: nothing rather than a gap.
        r = plain.copy(turn = "u3", last = LastDone("", you = false, days = 3))
        rule.onNodeWithTag("routine-turn").assertDoesNotExist()
        rule.onNodeWithTag("routine-last").assertDoesNotExist()
    }
}
