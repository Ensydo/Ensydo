package com.ensydo.nativeapp.screens.settings

import androidx.activity.OnBackPressedDispatcher
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import com.ensydo.nativeapp.ui.DevState
import com.ensydo.nativeapp.ui.DevSwitches
import com.ensydo.nativeapp.ui.LocalDev
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.Motion
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.getValue
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.ui.LocalPullSearch
import com.ensydo.nativeapp.notes.PhoneTouch
import com.ensydo.nativeapp.notes.inSight
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.test.performTouchInput
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasTextExactly
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.CardAssignee
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.Appearance
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LanguageChoice
import com.ensydo.nativeapp.ui.ThemeChoice
import com.mikepenz.aboutlibraries.Libs
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList

/** The sections as the core lists them (settings.rs `SECTIONS`), and a few of its search rows. */
internal fun sectionsSample(): SettingsModel {
    val groups = listOf(
        null to listOf("profile"),
        "app" to listOf("appearance", "notifications", "general", "ai"),
        "connections" to listOf("calendars", "agents"),
        "data" to listOf("templates", "tags", "data", "import"),
        "account" to listOf("groups", "privacy"),
        "help" to listOf("yourfeedback", "help", "about"),
    )
    return SettingsModel(
        sections = groups.flatMap { (g, ids) -> ids.map { SettingsSection(it, g) } },
        search = listOf(
            SearchEntry("general", "settings_language", "locale"),
            SearchEntry("appearance", "settings_theme", "dark mode light night"),
            SearchEntry("appearance", "settings_text_size", "font bigger zoom"),
            SearchEntry("appearance", "settings_notes_view", "sidebar"),
            SearchEntry("appearance", "settings_detail_actions", "buttons task"),
            SearchEntry("appearance", "settings_swipe_left", "gesture"),
            SearchEntry("data", "settings_backup", "restore copy"),
            SearchEntry("data", "settings_export", "download json"),
            SearchEntry("notifications", "default_reminder", "alarm alert"),
            SearchEntry("about", "settings_get_apps", "android desktop download"),
        ),
    )
}

/**
 * The core for Settings' search: what [answer] says for each query (none: no answer yet), the keys
 * shown; [answerNow] answers the shown ones (the core's `changed`).
 */
internal class SearchCore(private val answer: (String) -> List<SettingsHit>? = { emptyList() }) : ScreenSource {
    val keys = CopyOnWriteArrayList<JSONObject>()
    private val shown = CopyOnWriteArrayList<() -> Unit>()

    override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
        keys.add(JSONObject(key))
        shown.add(onChange)
        onChange()
        return AutoCloseable { shown.remove(onChange) }
    }

    override fun read(key: String): String? {
        val query = JSONObject(key).getString("query")
        val hits = answer(query) ?: return null
        val a = JSONArray()
        for (h in hits) a.put(JSONObject().put("section", h.page).put("title", h.title).put("setting", h.setting))
        return JSONObject().put("screen", "settingsSearch").put("query", query).put("hits", a).toString()
    }

    override fun send(event: () -> JSONObject) {}

    fun answerNow() = shown.forEach { it() }
}

/** A licenses list as AboutLibraries' plugin writes it. */
internal fun licensesSample(): Libs = Libs.Builder().withJson(
    """{"metadata":{"generated":"2026-12-17"},"libraries":[""" +
        """{"uniqueId":"androidx.compose.material3:material3","artifactVersion":"1.4.0","name":"Compose Material3","developers":[{"name":"The Android Open Source Project"}],"licenses":["Apache-2.0"]},""" +
        """{"uniqueId":"net.java.dev.jna:jna","artifactVersion":"5.17.0","name":"Java Native Access","developers":[{"name":"Timothy Wall"}],"licenses":["Apache-2.0"]}],""" +
        """"licenses":{"Apache-2.0":{"name":"Apache License 2.0","url":"https://www.apache.org/licenses/LICENSE-2.0","content":"Licensed under the Apache License, Version 2.0","hash":"Apache-2.0"}}}""",
).build()

/** Settings' sections: the list, search, and the pages built here (About, Help) and their stubs. */
class SettingsSectionsComposeTest : NotesComposeTest() {
    private val opened = mutableListOf<String>()
    private val scrolledTo = mutableListOf<String?>()
    private val links = mutableListOf<SettingsLink>()
    private val sent = mutableListOf<Pair<String, Any>>()
    private var resets = 0

    private fun home(values: Map<String, String> = emptyMap(), core: ScreenSource = SearchCore()) {
        rule.setContent {
            EnsydoTheme { SettingsHome(core, sectionsSample(), remember { Chrome() }, values) { id, setting ->
                opened += id
                scrolledTo += setting
            } }
        }
    }

    private fun page(id: String, synced: SettingsModel? = SettingsModel(), back: () -> Unit = {}, setting: String? = null, chrome: Chrome = Chrome()) {
        rule.setContent {
            EnsydoTheme {
                SettingsContent(
                    Appearance(),
                    synced,
                    remember { chrome },
                    {},
                    onSync = { k, v -> sent += k to v },
                    page = id,
                    onBack = back,
                    version = "1.42.0",
                    onLink = { links += it },
                    onResetTips = { resets++ },
                    setting = setting,
                )
            }
        }
    }

    /** A section's page as the app shows it: with Settings' search. */
    private fun sectionWithSearch(id: String, core: ScreenSource) {
        val find = SettingsSearch(core, sectionsSample(), false) { page, setting ->
            opened += page
            scrolledTo += setting
        }
        rule.setContent {
            EnsydoTheme { CompositionLocalProvider(LocalSettingsSearch provides find) { SettingsContent(Appearance(), SettingsModel(), remember { Chrome() }, {}, page = id) } }
        }
    }

    /** Opens the header's search and types [query]. */
    private fun search(query: String) {
        rule.onNodeWithTag("page-search").performClick()
        rule.onNodeWithTag("settings-search").performTextInput(query)
    }

    /** What a tap changed is composed, and [ms] pass, with the clock stopped. */
    private fun later(ms: Long) {
        rule.runOnUiThread { Snapshot.sendApplyNotifications() }
        rule.mainClock.advanceTimeBy(ms)
    }

    private fun scrollTo(tag: String) {
        rule.onNode(hasScrollToNodeAction()).performScrollToNode(hasTestTag(tag))
    }

    // @feature:groups.manage
    @Test
    fun groupsAreListedWithAnAccountOnly() {
        var local by mutableStateOf(false)
        rule.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalNoAccount provides local) {
                    SettingsHome(SearchCore(), sectionsSample(), remember { Chrome() }) { id, _ -> opened += id }
                }
            }
        }
        scrollTo("settings-section-groups")
        rule.onAllNodes(hasTestTag("settings-section-groups") and inSight)[0].performClick()
        assertEquals(listOf("groups"), opened)
        local = true
        rule.waitForIdle()
        assertEquals(0, count("settings-section-groups"))
    }

    /** Settings has nothing for a ⋮ (Sync now is the account sheet's, sN06fpU9): it has none. */
    @Test
    fun settingsHasNoMoreMenu() {
        home()
        rule.onNodeWithTag("list-title").assertExists()
        assertEquals(0, count("more"))
    }

    // @feature:settings.sections-nav
    @Test
    fun theSectionsAreListedInTheirGroupsAndOpenTheirPage() {
        home(mapOf("appearance" to "Dark"))
        for (g in listOf("top", "app", "connections", "data", "account", "help")) {
            scrollTo("settings-group-$g")
        }
        scrollTo("settings-section-appearance")
        rule.onNodeWithTag("settings-section-appearance").performClick()
        scrollTo("settings-section-about")
        rule.onNodeWithTag("settings-section-about").performClick()
        assertEquals(listOf("appearance", "about"), opened)
    }

    /** The pull is the views' (the web's ListColumn): Settings has a search of its own. */
    @Test
    fun pullingSettingsDownOpensNoTaskSearch() {
        var searches = 0
        rule.setContent {
            EnsydoTheme {
                PhoneTouch {
                    CompositionLocalProvider(LocalPullSearch provides { searches++ }) {
                        SettingsHome(SearchCore(), sectionsSample(), remember { Chrome() }) { _, _ -> }
                    }
                }
            }
        }
        rule.onNode(hasScrollToNodeAction()).performTouchInput { swipeDown(startY = top + 200f, endY = bottom - 10f, durationMillis = 400) }
        rule.waitForIdle()
        assertEquals(0, searches)
    }

    // @feature:settings.sections-nav
    @Test
    fun searchSendsTheAppsWordsAndOpensTheSectionOfWhatTheCoreFound() {
        val core = SearchCore { q -> if (q == "night") listOf(SettingsHit("appearance", "Theme", setting = true)) else emptyList() }
        home(core = core)
        search("night")
        await { count("settings-hit-0") == 1 }
        // The core matches; the app sends what it searches in its words.
        val key = core.keys.last()
        assertEquals("night", key.getString("query"))
        assertEquals("Theme", key.getJSONObject("labels").getString("settings_theme"))
        assertEquals("Appearance", key.getJSONObject("sections").getJSONObject("appearance").getString("label"))
        rule.onNodeWithTag("settings-hit-0").performClick()
        assertEquals(listOf("appearance"), opened)
        // A setting opens its page at its group (search.ts flashRow).
        assertEquals(listOf<String?>("theme"), scrolledTo)
    }

    // @feature:settings.sections-nav
    @Test
    fun aFoundSettingFurtherDownOpensItsPageScrolledToIt() {
        page("appearance", setting = "gestures")
        await { runCatching { rule.onNodeWithTag("settings-swipe-left").assertIsDisplayed() }.isSuccess }
    }

    // @feature:settings.sections-nav
    @Test
    fun searchFindsTheNotesViewDetailButtonsBackupAndExport() {
        val core = SearchCore()
        home(core = core)
        search("notes")
        await { core.keys.isNotEmpty() }
        val labels = core.keys.last().getJSONObject("labels")
        assertEquals("Notes view", labels.getString("settings_notes_view"))
        assertEquals("Backup", labels.getString("settings_backup"))
        assertEquals("Buttons in task details", labels.getString("settings_detail_actions"))
        assertEquals("Export", labels.getString("settings_export"))
    }

    // @feature:settings.sections-nav
    @Test
    fun searchSaysWhenNothingMatchesOnlyOnceTheCoreAnsweredForThatQuery() {
        var answering = false
        val core = SearchCore { if (answering) emptyList() else null }
        home(core = core)
        search("qwxz")
        await { core.keys.isNotEmpty() }
        rule.waitForIdle()
        assertEquals(0, count("settings-search-none"))
        answering = true
        core.answerNow()
        await { count("settings-search-none") == 1 }
        assertEquals(0, count("settings-section-appearance"))
    }

    /** The header's button turns into the field, with the keyboard; emptied by deleting, it stays and can be typed in at once. */
    // @feature:settings.sections-nav
    @Test
    fun theHeadersSearchButtonTurnsIntoTheField() {
        home()
        assertEquals(0, count("settings-search"))
        rule.onNodeWithTag("page-search").assertContentDescriptionEquals("Search settings").performClick()
        val field = rule.onNodeWithTag("settings-search")
        field.assertIsFocused()
        // It's in the button's and the title's place: neither can be reached under it.
        assertEquals(0, count("page-search"))
        assertEquals(0, count("list-title"))
        // The page stays until something is typed.
        rule.onNodeWithTag("settings-group-top").assertExists()
        field.performTextInput("qwxz")
        await { count("settings-search-none") == 1 }
        field.performTextClearance()
        await { count("settings-group-top") == 1 }
        field.assertIsFocused()
    }

    /** It grows from where the button is, to the line's start, and shrinks back; the page below doesn't move. */
    // @feature:settings.sections-nav
    @Test
    fun theFieldGrowsOutOfTheButton() {
        home()
        val button = rule.onNodeWithTag("page-search").getUnclippedBoundsInRoot()
        val group = rule.onNodeWithTag("settings-group-top").getUnclippedBoundsInRoot()
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag("page-search").performClick()
        later(100)
        assertEquals(1, count("settings-search"))
        later(1000)
        val close = rule.onNodeWithTag("settings-search-close").getUnclippedBoundsInRoot()
        assertEquals(button, close)
        assertEquals(group, rule.onNodeWithTag("settings-group-top").getUnclippedBoundsInRoot())
        rule.onNodeWithTag("settings-search-close").performClick()
        later(100)
        assertEquals("still shrinking", 0, count("page-search"))
        later(1000)
        assertEquals(1, count("page-search"))
        assertEquals(0, count("settings-search"))
    }

    /** With Animations off there's no growing: the field is there, and gone, at once. */
    // @feature:settings.sections-nav
    @Test
    fun withAnimationsOffTheFieldIsThereAtOnce() {
        rule.setContent {
            EnsydoTheme { CompositionLocalProvider(LocalMotion provides Motion(reduced = true)) { SettingsHome(SearchCore(), sectionsSample(), remember { Chrome() }) { _, _ -> } } }
        }
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag("page-search").performClick()
        later(64)
        rule.onNodeWithTag("settings-search-close").performClick()
        later(64)
        assertEquals(0, count("settings-search"))
        assertEquals(1, count("page-search"))
    }

    /** Back closes the search first and clears it; only then is it the page's. */
    // @feature:settings.sections-nav
    @Test
    fun backClosesTheSearchFirst() {
        var left = 0
        lateinit var dispatcher: OnBackPressedDispatcher
        rule.setContent {
            dispatcher = checkNotNull(LocalOnBackPressedDispatcherOwner.current).onBackPressedDispatcher
            BackHandler { left++ }
            EnsydoTheme { SettingsHome(SearchCore(), sectionsSample(), remember { Chrome() }) { _, _ -> } }
        }
        search("qwxz")
        await { count("settings-search-none") == 1 }
        rule.runOnIdle { dispatcher.onBackPressed() }
        await { count("page-search") == 1 }
        rule.onNodeWithTag("settings-group-top").assertExists()
        assertEquals(0, left)
        rule.runOnIdle { dispatcher.onBackPressed() }
        assertEquals(1, left)
        rule.onNodeWithTag("page-search").performClick()
        rule.onNodeWithTag("settings-search").assert(hasTextExactly("Search settings", ""))
    }

    /** Also where the page has a way back of its own, as Import's sources. */
    // @feature:settings.sections-nav
    @Test
    fun backClosesTheSearchBeforeAWayBackOfThePagesOwn() {
        var left = 0
        lateinit var dispatcher: OnBackPressedDispatcher
        rule.setContent {
            dispatcher = checkNotNull(LocalOnBackPressedDispatcherOwner.current).onBackPressedDispatcher
            EnsydoTheme {
                SearchedPage(sectionHead("import"), remember { Chrome() }, rememberLazyListState(), "page", SettingsSearch(SearchCore(), sectionsSample(), false) { _, _ -> }) {
                    item { BackHandler { left++ } }
                }
            }
        }
        rule.onNodeWithTag("page-search").performClick()
        rule.runOnIdle { dispatcher.onBackPressed() }
        await { count("page-search") == 1 }
        assertEquals(0, left)
        rule.runOnIdle { dispatcher.onBackPressed() }
        assertEquals(1, left)
    }

    /** TalkBack reads what's typed, not only what the field is for. */
    // @feature:settings.sections-nav
    @Test
    fun whatIsTypedIsReadOut() {
        home()
        search("qwxz")
        val said = rule.onNodeWithTag("settings-search").fetchSemanticsNode().config
        assertEquals("qwxz", said[SemanticsProperties.EditableText].text)
        assertEquals(false, SemanticsProperties.ContentDescription in said)
        assertEquals(listOf("Search settings"), said[SemanticsProperties.Text].map { it.text })
    }

    /** The page that's open, found by its own name: back at its top. */
    // @feature:settings.sections-nav
    @Test
    fun theOpenPageFoundByItsNameIsShownFromItsTop() {
        sectionWithSearch("appearance", SearchCore { listOf(SettingsHit("appearance", "Appearance", setting = false)) })
        scrollTo("settings-swipe-left")
        search("app")
        await { count("settings-hit-0") == 1 }
        rule.onNodeWithTag("settings-hit-0").performClick()
        await { count("page-search") == 1 && runCatching { rule.onNodeWithTag("settings-back").assertIsDisplayed() }.isSuccess }
        assertEquals(emptyList<String>(), opened)
    }

    /** On a page inside Settings the same button searches Settings, too; closed, the page is where it was. */
    // @feature:settings.sections-nav
    @Test
    fun aPageInsideSettingsSearchesSettingsAndComesBackAsItWas() {
        sectionWithSearch("appearance", SearchCore { listOf(SettingsHit("notifications", "Default reminder", setting = true)) })
        scrollTo("settings-swipe-left")
        val at = rule.onNodeWithTag("settings-swipe-left").getUnclippedBoundsInRoot()
        search("alarm")
        await { count("settings-hit-0") == 1 }
        assertEquals(0, count("settings-swipe-left"))
        rule.onNodeWithTag("settings-search-close").performClick()
        await { count("settings-swipe-left") == 1 }
        assertEquals(at, rule.onNodeWithTag("settings-swipe-left").getUnclippedBoundsInRoot())
        search("alarm")
        await { count("settings-hit-0") == 1 }
        rule.onNodeWithTag("settings-hit-0").performClick()
        assertEquals(listOf("notifications"), opened)
        assertEquals(listOf<String?>("reminders"), scrolledTo)
    }

    /** What's found on the page that's open isn't opened once more: the search closes and the page scrolls to it, each time. */
    // @feature:settings.sections-nav
    @Test
    fun aSettingFoundOnItsOwnPageIsScrolledTo() {
        sectionWithSearch("appearance", SearchCore { q -> listOf(if (q == "swipe") SettingsHit("appearance", "Swipe left", setting = true) else SettingsHit("appearance", "Theme", setting = true)) })
        fun find(query: String, tag: String) {
            search(query)
            await { count("settings-hit-0") == 1 }
            rule.onNodeWithTag("settings-hit-0").performClick()
            await { count("page-search") == 1 && runCatching { rule.onNodeWithTag(tag).assertIsDisplayed() }.isSuccess }
        }
        find("swipe", "settings-swipe-left")
        find("dark", "settings-theme")
        find("swipe", "settings-swipe-left")
        assertEquals(emptyList<String>(), opened)
    }

    /** The header's other looks (Settings › Developer) have the field, too. */
    // @feature:settings.sections-nav
    @Test
    fun everyHeaderLookHasTheField() {
        var look by mutableStateOf<String?>(null)
        rule.setContent {
            CompositionLocalProvider(LocalDev provides DevState(on = setOf("list-header=${look ?: "F"}"))) {
                EnsydoTheme { key(look) { SettingsHome(SearchCore(), sectionsSample(), remember { Chrome() }) { _, _ -> } } }
            }
        }
        for (l in DevSwitches.ListHeader.options) {
            look = l
            await { count("page-search") > 0 }
            rule.onAllNodesWithTag("page-search")[0].performClick()
            rule.onNodeWithTag("settings-search").assertIsFocused().performTextInput("qwxz")
            await { count("settings-search-none") == 1 }
            rule.onNodeWithTag("settings-search-close").performClick()
            await { count("settings-search") == 0 }
        }
    }

    // @feature:settings.sections-nav
    @Test
    fun aSectionPageGoesBackToTheList() {
        var back = 0
        page("appearance", back = { back++ })
        rule.onNodeWithTag("route-settings-appearance").assertExists()
        rule.onNodeWithTag("settings-back").performClick()
        assertEquals(1, back)
    }

    // @feature:settings.sections-nav
    @Test
    fun aSectionNotBuiltYetSaysSo() {
        page("privacy")
        rule.onNodeWithTag("route-settings-privacy").assertExists()
        rule.onNodeWithTag("not-yet").assertExists()
    }

    // @feature:settings.sections-nav
    @Test
    fun aChosenThemeAndLanguageShowBesideTheirSection() {
        var values = emptyMap<String, String>()
        var allowed by mutableStateOf<Boolean?>(null)
        rule.setContent {
            EnsydoTheme { values = sectionValues(Appearance(theme = ThemeChoice.DARK), LanguageChoice.Deutsch, notifications = allowed) }
        }
        rule.waitForIdle()
        assertEquals(mapOf("appearance" to "Dark", "general" to "Deutsch"), values)
        // Whether notifications come, once it's read.
        allowed = false
        rule.waitForIdle()
        assertEquals("Off", values["notifications"])
        allowed = true
        rule.waitForIdle()
        assertEquals("On", values["notifications"])
    }

    // @feature:settings.profile
    @Test
    fun theProfilesCardNamesTheUser() {
        rule.setContent {
            EnsydoTheme {
                SettingsHome(SearchCore(), sectionsSample(), remember { Chrome() }, me = CardAssignee("u1", "Ann Lee", true, "blue", "AL", null)) { _, _ -> }
            }
        }
        // The circle in the icon's place, the name under "Profile".
        for (text in listOf("Profile", "Ann Lee")) rule.onAllNodesWithText(text, useUnmergedTree = true).assertCountEquals(1)
        rule.onAllNodesWithTag("settings-face", useUnmergedTree = true).assertCountEquals(1)
        // Its letters aren't read out before the name.
        rule.onAllNodesWithText("Ann Lee").assertCountEquals(1)
        rule.onAllNodesWithText("AL").assertCountEquals(0)
    }

    // @feature:settings.profile
    @Test
    fun theProfilesCardHasTheProfilesNameElseTheEmail() {
        fun json(name: String) = JSONObject("""{"profile":{"name":"$name","initials":"","color":"","avatar":{"color":"blue","letters":"AL"},"colors":[]}}""")
        assertEquals("Ann Lee", ownFace(OwnProfile.parse(json("Ann Lee")), "ann@example.com").name)
        assertEquals("ann@example.com", ownFace(OwnProfile.parse(json("")), "ann@example.com").name)
        // Not on this device yet: a person's sign and the email.
        val none = ownFace(null, "ann@example.com")
        assertEquals("ann@example.com" to "", none.name to none.letters)
    }

    // @feature:settings.about @feature:settings.get-apps
    @Test
    fun aboutShowsTheVersionAndItsLinksOpen() {
        page("about")
        rule.onNodeWithTag("about-version").assertTextEquals("1.42.0")
        for (tag in listOf("about-website", "about-guide", "about-source", "settings-get-apps", "about-rate")) {
            scrollTo(tag)
            rule.onNodeWithTag(tag).performClick()
        }
        assertEquals(listOf(SettingsLink.Website, SettingsLink.Guide, SettingsLink.Source, SettingsLink.Apps, SettingsLink.Rate), links)
    }

    // @feature:settings.licenses
    @Test
    fun theLicensesOpenFromAboutAndListWhatShips() {
        page("about")
        scrollTo("about-licenses-open")
        rule.onNodeWithTag("about-licenses-open").performClick()
        assertEquals(listOf(SettingsLink.Licenses), links)
    }

    // @feature:settings.licenses
    @Test
    fun theLicensesListWhatShipsAndGoBackToAbout() {
        var back = 0
        rule.setContent { EnsydoTheme { LicensesContent(licensesSample()) { back++ } } }
        rule.onNodeWithTag("licenses-title").assertExists()
        assertTrue(rule.onAllNodes(androidx.compose.ui.test.hasText("Java Native Access")).fetchSemanticsNodes().isNotEmpty())
        rule.onNodeWithTag("settings-back").performClick()
        assertEquals(1, back)
    }

    // @feature:settings.licenses
    @Test
    fun theLicensesHoldTheRustCratesAndMermaid() {
        val libs = shippedLibraries(ApplicationProvider.getApplicationContext<Context>().resources)
        val byId = libs.libraries.associateBy { it.uniqueId }
        val serde = byId.entries.single { it.key.startsWith("cargo:serde@") }.value
        assertEquals("serde", serde.name)
        assertEquals("MIT OR Apache-2.0", serde.licenses.single().name)
        assertTrue(serde.licenses.single().licenseContent.orEmpty().isNotEmpty())
        val mermaid = byId.entries.single { it.key.startsWith("npm:mermaid@") }.value
        assertEquals("MIT", mermaid.licenses.single().name)
        assertTrue(!mermaid.artifactVersion.isNullOrEmpty())
        // Beside the Java libraries, not instead of them.
        assertTrue("net.java.dev.jna:jna" in byId)
    }

    // @feature:settings.licenses
    @Test
    fun aBadBundledFileLeavesTheJavaLibraries() {
        val java = """{"libraries":[{"uniqueId":"net.java.dev.jna:jna","artifactVersion":"5.17.0","name":"Java Native Access","developers":[],"licenses":[]}],"licenses":{}}"""
        for (bad in listOf("not json", """{"libraries":[{"uniqueId":"x"}]}""")) {
            assertEquals(listOf("net.java.dev.jna:jna"), mergedLibraries(java) { bad }.libraries.map { it.uniqueId })
        }
    }

    // @feature:onboarding.tour
    @Test
    fun helpTakesTheTour() {
        var taken = 0
        page("help", chrome = Chrome().apply { takeTour = { taken++ } })
        scrollTo("settings-add-showcase")
        rule.onNodeWithTag("settings-add-showcase").performClick()
        assertEquals(1, taken)
    }

    // @feature:settings.help
    @Test
    fun theTipsSwitchGoesToTheCore() {
        page("help", SettingsModel(tips = false))
        rule.onNodeWithTag("settings-tips").assertIsOff()
        rule.onNodeWithTag("settings-tips").performClick()
        assertEquals(listOf("tips" to true), sent)
        rule.onNodeWithTag("help-guide").performClick()
        assertEquals(listOf(SettingsLink.Guide), links)
    }

    // @feature:settings.tips-reset
    @Test
    fun showAllTipsAgainResetsThemOnceAndSaysSo() {
        page("help")
        scrollTo("settings-reset-tips")
        rule.onNodeWithTag("settings-reset-tips").assertTextEquals("Show all tips again")
        rule.onNodeWithTag("settings-reset-tips").performClick()
        rule.onNodeWithTag("settings-reset-tips").assertTextEquals("Tips will show again")
        rule.onNodeWithTag("settings-reset-tips").assertIsNotEnabled()
        assertEquals(1, resets)
    }

    // @feature:settings.tips-reset
    @Test
    fun resettingTipsWritesWhatTheWebWrites() {
        val events = mutableListOf<JSONObject>()
        val screens = object : ScreenSource {
            override fun watch(key: String, onChange: () -> Unit) = AutoCloseable { }
            override fun read(key: String): String? = null
            override fun send(event: () -> JSONObject) {
                events += event()
            }
        }
        SettingsViewModel(screens).resetTips()
        // The core's tips.reset: tipsSeen emptied and tips on, as the web writes them, and this device's counts gone.
        val e = events.single()
        assertEquals("tips", e.getString("feature"))
        assertEquals("reset", e.getString("event"))
    }
}
