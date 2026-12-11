package com.ensydo.app

import org.junit.Assert.assertEquals
import org.junit.Test

/** Shared text as a quick-add card; mirrors apps/web share.ts (sharedTask). */
class SharedTextTest {

    @Test
    fun pageTitleLinksToTheLink() {
        val s = SharedText.parse("Some article", "https://example.com/a?b=1")
        assertEquals(SharedText("Some article", "", "https://example.com/a?b=1"), s)
    }

    @Test
    fun firstLineIsTheTitleWithoutSubject() {
        val s = SharedText.parse("", "Buy milk\nthe oat one\nand bread")
        assertEquals(SharedText("Buy milk", "the oat one\nand bread", ""), s)
    }

    @Test
    fun linkIsTakenOutOfTheText() {
        val s = SharedText.parse("", "Look at this https://example.com/x\nreally")
        assertEquals("Look at this", s.title)
        assertEquals("really", s.body)
        assertEquals("https://example.com/x", s.link)
    }

    @Test
    fun onlyALinkGivesTheSiteName() {
        val s = SharedText.parse("", "https://www.example.com/path")
        assertEquals(SharedText("example.com", "", "https://www.example.com/path"), s)
    }

    @Test
    fun hostSkipsUserInfoAndPort() {
        assertEquals("example.org", SharedText.parse("", "http://me@example.org:8080/x").title)
    }

    @Test
    fun subjectThatIsALinkIsTheLink() {
        val s = SharedText.parse("https://example.com/p", "a note")
        assertEquals(SharedText("example.com", "a note", "https://example.com/p"), s)
    }

    @Test
    fun secondLinkAsTitleStaysInTheDescription() {
        val s = SharedText.parse("https://other.example/b", "https://example.com/a")
        assertEquals("example.com", s.title)
        assertEquals("https://other.example/b", s.body)
        assertEquals("https://example.com/a", s.link)
    }

    @Test
    fun textIsTrimmed() {
        assertEquals(SharedText("Call mum", "", ""), SharedText.parse("  ", "  Call mum \n "))
    }

    @Test
    fun shortLinkDropsSchemeAndWww() {
        assertEquals("example.com/a", SharedText.shortLink("https://www.example.com/a"))
        assertEquals("sub.example.com", SharedText.shortLink("http://sub.example.com"))
    }
}
