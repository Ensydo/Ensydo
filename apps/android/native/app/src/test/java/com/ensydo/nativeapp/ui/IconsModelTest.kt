package com.ensydo.nativeapp.ui

import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.runBlocking
import com.ensydo.nativeapp.ui.lucide.List
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The icon picker's catalogues, read from the app's own assets, found as the web's pickers find them. */
// @feature:tasks.emoji-icons
@RunWith(RobolectricTestRunner::class)
class IconsModelTest {
    private val context = ApplicationProvider.getApplicationContext<android.content.Context>()
    private val lucide = runBlocking { Icons.lucide(context) }
    private val emoji = runBlocking { Icons.emoji(context) }

    @Test
    fun readsLucideOnce() {
        assertTrue(lucide.size > 1500)
        assertSame(lucide, Icons.lucideNow())
        assertSame(lucide, runBlocking { Icons.lucide(context) })
        assertEquals(listOf("list", "inbox", "star"), lucide.groups.first().icons.take(3))
    }

    @Test
    fun anOldNameDrawsTheIconItBecame() {
        assertEquals("alarm-clock-check", lucide.current("alarm-check"))
        assertEquals(lucide.paths("alarm-clock-check"), lucide.paths("alarm-check"))
        assertEquals(null, lucide.paths("no-such-icon"))
    }

    @Test
    fun searchFindsNamesFirstThenTagsAndGermanWords() {
        val cart = lucide.search("cart")
        assertTrue("shopping-cart" in cart)
        // In a name before only in a tag.
        val firstTagOnly = cart.indexOfFirst { !it.contains("cart") }
        assertTrue(firstTagOnly == -1 || cart.take(firstTagOnly).all { it.contains("cart") })
        assertTrue(cart.drop(firstTagOnly.coerceAtLeast(0)).none { it.contains("cart") })
        // Each word must be found; umlauts fold.
        assertTrue("carton" in lucide.search("Getränke"))
        assertTrue("carton" in lucide.search("getranke"))
        assertEquals(emptyList<String>(), lucide.search("   "))
        assertTrue(lucide.search("cart minus").all { it.contains("minus") || it == "shopping-cart-minus" })
    }

    @Test
    fun theGroupsAreAFewHundredIconsTheSetHasEachInOne() {
        assertEquals(ICON_GROUPS.keys.toList(), lucide.groups.map { it.id })
        val all = lucide.groups.flatMap { it.icons }
        assertTrue("${all.size} icons", all.size in 200..300)
        assertEquals(all.distinct(), all)
        // Under their current names, and drawn.
        assertEquals(emptyList<String>(), all.filter { lucide.current(it) != it || lucide.paths(it) == null })
        assertEquals("home", lucide.groupOf("house")?.id)
    }

    @Test
    fun anIconInNoGroupIsFoundAndStaysAmongTheRecentOnes() {
        assertEquals(null, lucide.groupOf("biohazard"))
        assertTrue("biohazard" in lucide.search("biohazard"))
        // A list's stored one, before and after another is picked; under its old name too.
        assertEquals(listOf("biohazard", "heart"), lucide.recent(listOf("heart"), "biohazard", "biohazard"))
        assertEquals(listOf("biohazard", "heart"), lucide.recent(listOf("heart"), "biohazard", "heart"))
        assertEquals(listOf("alarm-clock-check"), lucide.recent(emptyList(), "alarm-check", null))
        // One a search picked, once; one in a group is in its group.
        assertEquals(listOf("heart", "biohazard"), lucide.recent(listOf("heart"), null, "biohazard"))
        assertEquals(listOf("heart", "biohazard"), lucide.recent(listOf("heart", "biohazard"), "house", "biohazard"))
        assertEquals(emptyList<String>(), lucide.recent(emptyList(), "house", "no-such-icon"))
    }

    @Test
    fun emojiAreFoundByWordPrefixesWithTheirSkinTones() {
        assertEquals(listOf("people", "nature", "foods", "activity", "places", "objects", "symbols", "flags"), emoji.categories.map { it.id })
        val thumbs = emoji.search("thumbs up")
        assertTrue(thumbs.any { it.native == "👍" })
        val hand = emoji.find("👍")!!
        assertEquals("👍🏽", hand.tone(3))
        assertEquals("👍", hand.tone(0))
        assertSame(hand, emoji.find("👍🏽"))
        assertEquals(emptyList<EmojiEntry>(), emoji.search(""))
        assertEquals("getranke", fold("Getränke"))
        assertEquals("strasse", fold("Straße"))
    }

    @Test
    fun recentsAreTheMostUsedThenTheOlderAsOnTheWeb() {
        val uses = mapOf(
            "heart" to Icons.Use(1, 300),
            "star" to Icons.Use(3, 100),
            "flag" to Icons.Use(1, 200),
            "list" to Icons.Use(3, 50),
        )
        // UseFrecency: by uses, then lastUsage ascending.
        assertEquals(listOf("list", "star", "flag", "heart"), Icons.order(uses))
        assertEquals(Icons.MAX, Icons.order((1..30).associate { "i$it" to Icons.Use(1, it.toLong()) }).size)
    }

    @Test
    fun aPickCountsAndIsKept() = runBlocking {
        // This device's (none yet), not what another test left in memory.
        Icons.load(context)
        val recent = Icons.recentIcons
        recent.use(context, "heart", now = 1)
        recent.use(context, "star", now = 2)
        recent.use(context, "star", now = 3)
        assertEquals(listOf("star", "heart"), recent.picked.value)
        // Read back as this device keeps it.
        Icons.load(context)
        assertEquals(listOf("star", "heart"), recent.picked.value)
    }

    @Test
    fun emojiSearchIsInEmojiMartsOrder() {
        // "heart" finds the faces before the hearts, as emoji-mart lists them.
        val hearts = emoji.search("heart").map { it.native }
        assertTrue(hearts.indexOf("😍") < hearts.indexOf("❤️"))
    }

    /** A list's icon the app doesn't bundle (Agents' `bot`, 3KkysFsI) isn't `list`: it's drawn from the whole set. */
    @Test
    fun aListsUnbundledIconIsDrawnFromTheWholeSet() {
        val glyph = listGlyph(org.json.JSONObject("""{"kind":"lucide","name":"bot"}"""))
        assertEquals(ListGlyph.Named("bot"), glyph)
        val paths = runBlocking { Icons.lucide(context) }.paths("bot")
        assertTrue("bot is in the set and not list", paths != null && paths != LucidePaths.List)
        assertEquals(ListGlyph.Lucide(ListIcons.byName.getValue("house")), lucideGlyph("house"))
    }
}
