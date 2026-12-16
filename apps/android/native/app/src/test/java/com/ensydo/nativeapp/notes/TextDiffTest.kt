package com.ensydo.nativeapp.notes

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TextDiffTest {
    private val s = SENTINEL.toString()

    private fun edits(old: String, new: String, composing: Boolean = false) = TextDiff.edits(s + old, new, composing)

    @Test
    fun typingAtTheEndIsAReplace() {
        assertEquals(listOf(EditOp.Replace(3, 3, "d")), edits("abc", s + "abcd"))
    }

    @Test
    fun deletingInsideIsAReplaceWithNoText() {
        assertEquals(listOf(EditOp.Replace(1, 2, "")), edits("abc", s + "ac"))
    }

    @Test
    fun replacingASelectionIsOneReplace() {
        assertEquals(listOf(EditOp.Replace(1, 3, "XY")), edits("abcd", s + "aXYd"))
    }

    @Test
    fun deletingTheSentinelIsBackspace() {
        assertEquals(listOf(EditOp.Backspace), edits("abc", "abc"))
        assertEquals(listOf(EditOp.Backspace), edits("", ""))
    }

    @Test
    fun deletingTheSentinelWithTextIsOneReplace() {
        // Select all and delete: the field lost the sentinel and the text.
        assertEquals(listOf(EditOp.Replace(0, 3, "")), edits("abc", ""))
    }

    @Test
    fun aNewlineIsEnter() {
        assertEquals(listOf(EditOp.Enter(2)), edits("abcd", s + "ab\ncd"))
        assertEquals(listOf(EditOp.Enter(0)), edits("abc", s + "\nabc"))
    }

    @Test
    fun aNewlineOverASelectionDeletesThenEnters() {
        assertEquals(listOf(EditOp.Replace(1, 3, ""), EditOp.Enter(1)), edits("abcd", s + "a\nd"))
    }

    @Test
    fun aNewlineInsideMoreTextIsAPaste() {
        assertEquals(listOf(EditOp.Paste("x\ny", 1)), edits("ab", s + "ax\nyb"))
    }

    @Test
    fun markdownIsAPasteButSingleKeysAreTyping() {
        assertEquals(listOf(EditOp.Paste("# Title", 0)), edits("", s + "# Title"))
        assertEquals(listOf(EditOp.Replace(0, 0, "#")), edits("", s + "#"))
        assertEquals(listOf(EditOp.Replace(1, 1, " ")), edits("-", s + "- "))
        assertEquals(listOf(EditOp.Replace(0, 0, "hello world")), edits("", s + "hello world"))
    }

    @Test
    fun anImeCompositionIsTypingEvenWhenItLooksLikeMarkdown() {
        assertEquals(listOf(EditOp.Replace(0, 0, "- a")), edits("", s + "- a", composing = true))
    }

    @Test
    fun nothingChangedIsNoEdit() {
        assertEquals(emptyList<EditOp>(), edits("abc", s + "abc"))
    }

    @Test
    fun emojiAreNotSplit() {
        // 😀 is 😀; replacing it by 😁 (😁) shares the high surrogate.
        assertEquals(listOf(EditOp.Replace(0, 2, "😁")), edits("😀", s + "😁"))
        // Typing the same emoji twice.
        assertEquals(listOf(EditOp.Replace(2, 2, "😀")), edits("😀", s + "😀😀"))
    }

    @Test
    fun looksLikeMarkdown() {
        assertTrue(TextDiff.looksLikeMarkdown("- item"))
        assertTrue(TextDiff.looksLikeMarkdown("1. one"))
        assertTrue(TextDiff.looksLikeMarkdown("some **bold** text"))
        assertTrue(TextDiff.looksLikeMarkdown("[a](http://x.y)"))
        assertFalse(TextDiff.looksLikeMarkdown("plain words, even with - a dash"))
    }

    @Test
    fun spansFollowTheText() {
        val spans = listOf(NoteSpan(2, 5, listOf(NoteMark.Bold)))
        // Before: moves. After: stays. Inside: grows. Over it: gone.
        assertEquals(listOf(NoteSpan(4, 7, listOf(NoteMark.Bold))), TextDiff.shiftSpans(spans, EditOp.Replace(0, 0, "ab")))
        assertEquals(spans, TextDiff.shiftSpans(spans, EditOp.Replace(5, 5, "ab")))
        assertEquals(listOf(NoteSpan(2, 7, listOf(NoteMark.Bold))), TextDiff.shiftSpans(spans, EditOp.Replace(3, 3, "ab")))
        assertEquals(emptyList<NoteSpan>(), TextDiff.shiftSpans(spans, EditOp.Replace(2, 5, "")))
        assertEquals(listOf(NoteSpan(2, 3, listOf(NoteMark.Bold))), TextDiff.shiftSpans(spans, EditOp.Replace(3, 5, "")))
    }

    // The change is anchored at the field's cursor (positions count the sentinel).
    @Test
    fun enterBetweenTextAndAHardBreakIsAtTheCursor() {
        assertEquals(listOf(EditOp.Enter(1)), TextDiff.edits(s + "a\nb", s + "a\n\nb", oldStart = 2, newCaret = 3))
        // Without the cursor the common start puts it after the break.
        assertEquals(listOf(EditOp.Enter(2)), edits("a\nb", s + "a\n\nb"))
    }

    @Test
    fun aRepeatedCharacterIsInsertedAtTheCursor() {
        assertEquals(listOf(EditOp.Replace(2, 2, "b")), TextDiff.edits(s + "abb", s + "abbb", oldStart = 3, newCaret = 4))
        assertEquals(listOf(EditOp.Replace(1, 1, "b")), TextDiff.edits(s + "abb", s + "abbb", oldStart = 2, newCaret = 3))
    }

    @Test
    fun aDeletionAtTheCursorAndASelectionReplaced() {
        assertEquals(listOf(EditOp.Replace(1, 2, "")), TextDiff.edits(s + "abb", s + "ab", oldStart = 3, newCaret = 2))
        assertEquals(listOf(EditOp.Replace(1, 3, "XY")), TextDiff.edits(s + "abcd", s + "aXYd", oldStart = 2, newCaret = 4))
    }

    @Test
    fun theCursorBesideTheSentinelIsBackspace() {
        assertEquals(listOf(EditOp.Backspace), TextDiff.edits(s + "abc", "abc", oldStart = 1, newCaret = 0))
    }
}
