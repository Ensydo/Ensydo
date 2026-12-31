package com.ensydo.nativeapp.ui

import com.ensydo.nativeapp.screens.calendar.CALENDAR_CENTRE
import com.ensydo.nativeapp.screens.calendar.CALENDAR_PAGES
import com.ensydo.nativeapp.screens.calendar.CalendarContent
import com.ensydo.nativeapp.screens.calendar.CalendarDaysModel
import com.ensydo.nativeapp.screens.calendar.CalendarLayers
import com.ensydo.nativeapp.screens.calendar.CalendarLayersModel
import com.ensydo.nativeapp.screens.calendar.CalendarRange
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.routines.RoutineRow
import com.ensydo.nativeapp.screens.routines.RoutinesView
import com.ensydo.nativeapp.screens.routines.TableDays
import com.ensydo.nativeapp.screens.routines.sampleRoutines
import androidx.compose.ui.graphics.Color
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.CardFacts
import com.ensydo.nativeapp.RecoveryKey
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.backup.BackupActions
import com.ensydo.nativeapp.backup.BackupSection
import com.ensydo.nativeapp.backup.BackupUi
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.list.ViewOptionsCard
import com.ensydo.nativeapp.screens.list.sampleFiltersList
import com.ensydo.nativeapp.screens.settings.PlanHours
import com.ensydo.nativeapp.screens.settings.PlanHoursGroup
import com.ensydo.nativeapp.ui.account.CodesBody
import com.ensydo.nativeapp.ui.account.NewRecoveryKeyBody
import com.ensydo.nativeapp.ui.account.NewRecoveryKeyState
import com.ensydo.nativeapp.ui.account.TwoStepEnd
import com.ensydo.nativeapp.ui.account.RecoveryKeyActionsVm
import com.ensydo.nativeapp.ui.account.RecoveryKeyGroup
import com.ensydo.nativeapp.ui.dates.WhenContent
import com.ensydo.nativeapp.ui.dates.WhenModel
import com.ensydo.nativeapp.ui.dates.WhenPage
import com.ensydo.nativeapp.ui.dates.sampleCard
import com.ensydo.nativeapp.ui.lucide.List
import com.ensydo.nativeapp.ui.lucide.Trash2
import androidx.compose.ui.test.onAllNodesWithText
import com.ensydo.nativeapp.screens.search.Ago
import com.ensydo.nativeapp.screens.settings.AccessPart
import com.ensydo.nativeapp.screens.settings.AccessState
import com.ensydo.nativeapp.screens.settings.KeyRow
import com.ensydo.nativeapp.screens.settings.KeysGroup
import com.ensydo.nativeapp.screens.groups.GroupContent
import com.ensydo.nativeapp.screens.groups.GroupsActions
import com.ensydo.nativeapp.screens.groups.GroupsModel
import com.ensydo.nativeapp.screens.groups.GroupsUi
import com.ensydo.nativeapp.screens.share.ListInviteContent
import com.ensydo.nativeapp.screens.share.ListInviteState
import com.ensydo.nativeapp.screens.share.ListPeople
import com.ensydo.nativeapp.screens.share.Sent
import com.ensydo.nativeapp.screens.share.SentVia
import com.ensydo.nativeapp.screens.share.SharePeople
import com.ensydo.nativeapp.screens.share.SharePeopleContent
import com.ensydo.nativeapp.screens.share.SharePeopleFixtures
import com.ensydo.nativeapp.screens.share.SharePeopleState
import com.ensydo.nativeapp.ui.account.AccountSettingsState
import com.ensydo.nativeapp.ui.account.DevicesGroup
import com.ensydo.nativeapp.ui.account.sampleDevices
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

private const val SMALL = "w360dp-h640dp-xxhdpi"
private const val SMALL_GERMAN = "de-w360dp-h640dp-xxhdpi"

/** Wide enough that a row keeps its button beside the name, which then has the least room. */
private const val WIDE_GERMAN = "de-w448dp-h998dp-xxhdpi"

/** A small phone with the system's large letters (46nos1xj): everything can be reached, and no text is cut or broken within a word. */
@Config(qualifiers = SMALL, fontScale = 2f)
class LargeTextTest : NotesComposeTest() {
    private val density get() = rule.density.density

    private fun show(content: @Composable () -> Unit) {
        rule.setContent { EnsydoTheme { Box(Modifier.fillMaxSize().testTag("screen")) { content() } } }
        rule.waitForIdle()
    }

    private fun under(n: SemanticsNode): List<SemanticsNode> = listOf(n) + n.children.flatMap(::under)

    private fun bounds(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().boundsInRoot

    /** Every text under [tag] shows in full, its lines ending between words. */
    private fun assertWhole(tag: String) = assertWhole(rule.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode())

    private fun assertWhole(node: SemanticsNode) {
        val texts = under(node).filter { it.config.getOrNull(SemanticsProperties.Text) != null }
        assertTrue("no text in ${node.config.getOrNull(SemanticsProperties.TestTag)}", texts.isNotEmpty())
        for (n in texts) {
            val layouts = mutableListOf<TextLayoutResult>()
            rule.runOnIdle { n.config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action?.invoke(layouts) }
            val l = layouts.single()
            val text = l.layoutInput.text.text
            for (line in 0 until l.lineCount) {
                assertTrue("\"$text\" is cut", !l.isLineEllipsized(line))
                val end = l.getLineEnd(line)
                if (line < l.lineCount - 1) assertTrue("\"$text\" breaks within a word at $end", text[end - 1].let { it.isWhitespace() || it in "-–/" })
            }
            // (Two dp are of the line's spacing, not of its letters.)
            assertTrue("\"$text\" is cut: ${l.multiParagraph.height} in ${l.size}", l.multiParagraph.height - l.size.height <= 2 * density)
        }
    }

    private fun showWhen(page: WhenPage) = show { Column { WhenContent(WhenModel.parse(JSONObject(sampleCard)), page, {}, {}, read = { null }, other = { _, _, _ -> null }) } }

    /** The last of View options can be scrolled above the bar's +, which lies over the card. */
    private fun assertViewOptionsClear() {
        show { HeaderCard(open = true, onDismiss = {}, width = 352.dp, aboveBar = true) { ViewOptionsCard(sampleFiltersList.options, {}, {}, {}, moreOpen = true, onLayout = {}) } }
        val plusTop = bounds("screen").bottom - (22.dp + Bar.top(BarShape())).value * density
        for (tag in listOf("view-title-lines", "view-description", "view-defaults")) {
            rule.onNodeWithTag(tag).performScrollTo().assertIsDisplayed()
            assertTrue("$tag is under the +", bounds(tag).bottom <= plusTop)
        }
    }

    // @feature:views.options
    @Test
    fun `every view option can be reached beside the bar`() = assertViewOptionsClear()

    // @feature:views.options
    @Test
    @Config(qualifiers = SMALL, fontScale = 1f)
    fun `every view option can be reached beside the bar at the usual size`() = assertViewOptionsClear()

    // @feature:tasks.due-date
    @Test
    fun `the date sheet's tiles and rows are whole`() {
        showWhen(WhenPage.Main)
        for (day in listOf("today", "evening", "tomorrow", "next-week")) assertWhole("pick-$day")
        for (tile in listOf("time", "duration", "deadline", "repeat", "reminder")) {
            rule.onNodeWithTag("tile-$tile").performScrollTo().assertIsDisplayed()
            assertWhole("tile-$tile")
        }
    }

    // @feature:tasks.due-date
    @Test
    @Config(qualifiers = SMALL_GERMAN, fontScale = 1.3f)
    fun `the date sheet's rows are whole in German`() {
        showWhen(WhenPage.Main)
        for (tile in listOf("time", "duration", "deadline", "repeat", "reminder")) assertWhole("tile-$tile")
    }

    // @feature:tasks.deadline
    @Test
    @Config(qualifiers = SMALL_GERMAN, fontScale = 2f)
    fun `the deadline's quick days are whole in German`() {
        showWhen(WhenPage.Deadline)
        for (day in listOf("today", "tomorrow", "friday", "nextWeek")) assertWhole("deadline-$day")
    }

    // @feature:tasks.due-date
    @Test
    fun `the suggested times are whole`() {
        showWhen(WhenPage.DeadlineTime)
        for (time in listOf("09:00", "12:00", "15:00", "18:00", "20:00")) assertWhole("time-$time")
    }

    // @feature:tasks.due-date
    @Test
    @Config(qualifiers = SMALL, fontScale = 1.3f)
    fun `the suggested times are whole at a large size`() {
        showWhen(WhenPage.DeadlineTime)
        for (time in listOf("09:00", "12:00", "15:00", "18:00", "20:00")) assertWhole("time-$time")
    }

    // @feature:tasks.delete
    @Test
    fun `a task's menu scrolls to its last entry`() {
        var picked = ""
        val entries = (1..14).map { CardMenuEntry("e$it", "Entry $it", LucidePaths.Trash2, stays = true) { picked = "e$it" } } +
            CardMenuEntry("delete", "Delete", LucidePaths.Trash2, destructive = true) { picked = "delete" }
        show { CardMoreSheet(visible = true, entries = entries, onPick = { it.onClick() }, onDismiss = {}) }
        rule.onNodeWithTag("menu-delete").performScrollTo().assertIsDisplayed().performClick()
        assertEquals("delete", picked)
        // And More's page to its own.
        rule.onNodeWithTag("menu-more").performScrollTo().performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("menu-e14").performScrollTo().assertIsDisplayed().performClick()
        assertEquals("e14", picked)
    }

    // @feature:views.sidebar
    @Test
    fun `Browse at its tall height starts under the top of the screen`() {
        val ui = Chrome()
        lateinit var cards: BarCardState
        show {
            val scope = rememberCoroutineScope()
            cards = remember { BarCardState(scope) }
            BarLayer(
                ui = ui, cards = cards, current = 0, barAlpha = 1f, barSink = 0f,
                onPlace = {}, onNewTask = {}, onHoldPick = {},
                browse = { BrowseCard(UiState(), ui, cards, Place.Today, onOpenInbox = {}, onOpenList = {}) },
            )
        }
        rule.runOnIdle {
            ui.barCard = BarCard.Browse
            cards.open(BarCard.Browse)
        }
        rule.waitForIdle()
        val half = rule.onNodeWithTag("browse").fetchSemanticsNode().positionInRoot.y
        rule.runOnIdle { cards.stand(tall = true) }
        rule.waitForIdle()
        val tall = rule.onNodeWithTag("browse").fetchSemanticsNode().positionInRoot.y
        assertTrue("$tall < $half", tall < half)
        assertTrue(rule.onNodeWithTag("browse").fetchSemanticsNode().positionInRoot.y >= 8 * density - 1)
    }

    private fun showBackup() = show {
        val key = RecoveryKeyActionsVm(onNew = {}, onSave = {}, onClose = {})
        Column(Modifier.verticalScroll(rememberScrollState())) {
            BackupSection(BackupUi(recoveryKnown = true), NewRecoveryKeyState(), local = true, BackupActions({}, {}, {}, {}, {}, {}, {}, {}, {}, key))
        }
    }

    // @feature:backup.download
    @Test
    fun `the backup's rows are whole`() {
        showBackup()
        assertWhole("settings-backup")
    }

    // @feature:backup.download
    @Test
    @Config(qualifiers = SMALL_GERMAN, fontScale = 1.3f)
    fun `the backup's rows are whole in German`() {
        showBackup()
        assertWhole("settings-backup")
    }

    // @feature:backup.recovery-key-new
    @Test
    @Config(qualifiers = SMALL_GERMAN, fontScale = 1.3f)
    fun `the recovery key's row is whole in German`() {
        show { RecoveryKeyGroup(NewRecoveryKeyState(), "a@example.com", RecoveryKeyActionsVm(onNew = {}, onSave = {}, onClose = {})) }
        assertWhole("settings-recovery")
    }

    // @feature:backup.recovery-key-new
    @Test
    fun `a sheet's next step starts at its top`() {
        var step by mutableStateOf(0)
        show { Column(Modifier.height(300.dp)) { SheetForm(step) { for (i in 0..9) Box(Modifier.fillMaxWidth().height(100.dp).testTag("$step-$i")) } } }
        rule.onNodeWithTag("0-9").performScrollTo()
        rule.runOnIdle { step = 1 }
        rule.onNodeWithTag("1-0").assertIsDisplayed()
    }

    // @feature:backup.recovery-key-new
    @Test
    fun `the new recovery key and what's said about it are whole`() {
        val key = RecoveryKey("K7QM-2P4D-9XHV-RT3B-WC8N-JF5A-6EZG-YS1K")
        show { Column { NewRecoveryKeyBody(NewRecoveryKeyState(key = key), "a@example.com", RecoveryKeyActionsVm(onNew = {}, onSave = {}, onClose = {})) {} } }
        assertWhole("screen")
    }

    // @feature:account.two-step
    @Test
    fun `the backup codes and what's said about them are whole`() {
        show { Column { CodesBody(TwoStepEnd.Codes(listOf("4f2k-9q8m", "m9pw-6t4z", "w6ty-3n9d"))) {} } }
        assertWhole("screen")
    }

    @Test
    fun `a limit of lines grows with the letters, a title's or a row's doesn't`() {
        assertEquals(listOf(1, 2, 7, Int.MAX_VALUE), listOf(1, 2, 3, Int.MAX_VALUE).map { linesAt(it, 2f) })
        assertEquals(3, linesAt(3, 1f))
    }

    // @feature:calendar.plan-hours
    @Test
    fun `a planning day shows both its times`() {
        show { Column(Modifier.verticalScroll(rememberScrollState())) { PlanHoursGroup(PlanHours.DEFAULT, "mon") {} } }
        for (day in 0..6) {
            assertWhole("plan-hours-from-$day")
            assertWhole("plan-hours-to-$day")
        }
    }

    @Test
    @Config(qualifiers = "de-w411dp-h914dp-xxhdpi", fontScale = 2f)
    fun `a long page title shrinks to its line, and a short one doesn't`() = assertTitlesFit("Datenschutz")

    @Test
    @Config(qualifiers = "de-w411dp-h914dp-xxhdpi", fontScale = 1.3f)
    fun `a short page title keeps its size at a large size`() = assertTitlesFit()

    private fun assertTitlesFit(long: String = "Datenschutz & Sicherheit") {
        show {
            Column {
                PageHeadRow(PageHead(long, LucidePaths.List, Color.Black), "long")
                PageHeadRow(PageHead("Tags", LucidePaths.List, Color.Black), "short")
                Txt("Tags", Type.title, Color.Black, Modifier.testTag("full"))
            }
        }
        // (The header's height is fixed, less than a line's spacing: the letters fit it.)
        fun width(tag: String): Float {
            val layouts = mutableListOf<TextLayoutResult>()
            rule.runOnIdle { rule.onNodeWithTag(tag).fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action?.invoke(layouts) }
            val l = layouts.single()
            assertTrue("$tag is cut", !l.isLineEllipsized(0))
            return l.getLineRight(0) - l.getLineLeft(0)
        }
        assertTrue(width("long") > 0f)
        assertEquals(width("full"), width("short"), 0.01f)
    }

    // @feature:groups.manage
    @Test
    @Config(qualifiers = "de-w411dp-h914dp-xxhdpi", fontScale = 2f)
    fun `a field's placeholder isn't cut by its button`() {
        show {
            FieldAndButton(Modifier.testTag("both"), { field ->
                SheetField(label = null, value = "", onChange = {}, tag = "field", inset = 0.dp, modifier = field, placeholder = "Name einer neuen Gruppe")
            }) { PrimaryButton("Erstellen", "go", enabled = true, modifier = Modifier) {} }
        }
        assertWhole("both")
        assertTrue(bounds("go").top >= bounds("field").bottom)
    }

    // @feature:habits.table-swipe-days
    @Test
    @Config(qualifiers = "de-w411dp-h914dp-xxhdpi", fontScale = 2f)
    fun `a routine's name wraps beside its days`() {
        val r = sampleRoutines(RoutinesView.Table).groups[1].routines[0].copy(name = "Zwanzig Seiten lesen", description = null)
        show { RoutineRow(r, LocalColors.current, table = TableDays(r.recent.size, 5)) {} }
        assertWhole("routine-name")
    }

    // @feature:calendar.layers
    @Test
    @Config(qualifiers = "de-w411dp-h914dp-xxhdpi", fontScale = 2f)
    fun `the calendar's layers are whole`() {
        val layers = CalendarLayersModel.parse(JSONObject(javaClass.getResource("/calendar-layers.json")!!.readText()))
        show { Column(Modifier.verticalScroll(rememberScrollState())) { CalendarLayers(layers, {}) } }
        assertWhole("screen")
    }

    // @feature:calendar.views
    @Test
    @Config(qualifiers = "de-w411dp-h914dp-xxhdpi", fontScale = 2f)
    fun `a day's hours are whole, and its number is in its circle`() {
        val run = CalendarDaysModel.parse(JSONObject(javaClass.getResource("/calendar-days.json")!!.readText()))
        show {
            CalendarContent(
                rememberPagerState(initialPage = CALENDAR_CENTRE) { CALENDAR_PAGES },
                monthOf = { ScreenState.Loading },
                range = CalendarRange.ThreeDays,
                anchor = null,
                onRange = {},
                onAnchor = {},
                now = { java.time.LocalTime.of(10, 0) },
                daysOf = { ScreenState.Ready(run) },
                layersOf = { ScreenState.Loading },
                onLayers = {},
                onDay = {},
                onOpen = {},
            )
        }
        val hours = rule.onAllNodesWithTag("calendar-hour-label", useUnmergedTree = true).fetchSemanticsNodes()
        assertTrue(hours.isNotEmpty())
        hours.forEach(::assertWhole)
        rule.onAllNodesWithTag("calendar-day-head", useUnmergedTree = true).fetchSemanticsNodes().flatMap(::under).filter { it.config.getOrNull(SemanticsProperties.Text) != null }.forEach { n ->
            assertWhole(n)
            // The circle around it, not the head, is what cut it.
            assertTrue("${n.size}", n.size.height >= Type.rowMedium.fontSize.value * 1.5f * density || n.config[SemanticsProperties.Text].single().text.toIntOrNull() == null)
        }
    }

    private fun assertWholeText(text: String) = rule.onAllNodesWithText(text, useUnmergedTree = true).fetchSemanticsNodes().also { assertTrue("no $text", it.isNotEmpty()) }.forEach(::assertWhole)

    // @feature:account.logout-others
    @Test
    @Config(qualifiers = WIDE_GERMAN, fontScale = 2f)
    fun `this phone's name is whole beside its badge`() {
        show { DevicesGroup(AccountSettingsState(emailVerified = true, devices = sampleDevices), onLogOut = {}, onLogOutOthers = {}) }
        for (name in listOf("Firefox auf Android", "Chrome auf Windows")) assertWholeText(name)
        assertWhole("device-this")
    }

    // @feature:share.members
    @Test
    @Config(qualifiers = SMALL_GERMAN, fontScale = 2f)
    fun `the names of a list's people are whole beside their badges and roles`() {
        val people = SharePeopleState(people = SharePeople.parse(SharePeopleFixtures.owner()))
        show { Column(Modifier.padding(12.dp).verticalScroll(rememberScrollState())) { SharePeopleContent(people, onDetails = {}, onAsk = {}, onRemove = {}, onWithdraw = {}) } }
        for (name in listOf("Alice", "Bob Builder", "Helper", "dave")) assertWholeText(name)
        for (tag in listOf("share-agent-badge", "share-member-role", "share-pending-role", "share-pending")) rule.onAllNodesWithTag(tag, useUnmergedTree = true).fetchSemanticsNodes().also { assertTrue(tag, it.isNotEmpty()) }.forEach(::assertWhole)
    }

    // @feature:share.withdraw
    @Test
    @Config(qualifiers = SMALL_GERMAN, fontScale = 2f)
    fun `someone invited is whole beside Withdraw`() {
        val people = SharePeopleState(people = SharePeople.parse(SharePeopleFixtures.inviter()))
        show { Column(Modifier.padding(12.dp).verticalScroll(rememberScrollState())) { SharePeopleContent(people, onDetails = {}, onAsk = {}, onRemove = {}, onWithdraw = {}) } }
        for (tag in listOf("share-withdraw", "share-pending-withdraw", "share-pending")) rule.onAllNodesWithTag(tag, useUnmergedTree = true).fetchSemanticsNodes().also { assertTrue(tag, it.isNotEmpty()) }.forEach(::assertWhole)
    }

    // @feature:share.look-only
    @Test
    @Config(qualifiers = SMALL_GERMAN, fontScale = 2f)
    fun `what whoever is added may do is whole`() {
        show { Column(Modifier.padding(12.dp)) { ListInviteContent(ListInviteState(looks = true, people = ListPeople.parse(SharePeopleFixtures.owner())), null, onAdd = {}, onType = {}, onAnswer = {}) } }
        for (tag in listOf("share-adding-role", "share-adding-means")) assertWhole(tag)
    }

    // @feature:share.members
    @Test
    @Config(qualifiers = SMALL_GERMAN, fontScale = 2f)
    fun `who was just invited to a list is whole beside how it stands`() {
        show { ListInviteContent(ListInviteState(sent = listOf(Sent("erin@example.com", SentVia.Email))), null, onAdd = {}, onType = {}, onAnswer = {}) }
        assertWhole("list-invite-sent-row")
    }

    // @feature:groups.manage
    @Test
    @Config(qualifiers = SMALL_GERMAN, fontScale = 2f)
    fun `a group's people and invitations are whole beside their buttons`() {
        val model = GroupsModel.parse(JSONObject(javaClass.getResource("/groups-settings.json")!!.readText()))
        val none = java.lang.reflect.Proxy.newProxyInstance(javaClass.classLoader, arrayOf(GroupsActions::class.java)) { self, call, given -> if (call.name == "equals") self === given[0] else null } as GroupsActions
        show { GroupContent(ScreenState.Ready(model), model.groups[0].id, GroupsUi(), none, Chrome(), null) {} }
        for (tag in listOf("group-person", "group-pending")) {
            for (i in rule.onAllNodesWithTag(tag, useUnmergedTree = true).fetchSemanticsNodes().indices.also { assertTrue(tag, !it.isEmpty()) }) {
                rule.onAllNodesWithTag(tag, useUnmergedTree = true)[i].performScrollTo()
                // (Their circles hold a letter, not words.)
                under(rule.onAllNodesWithTag(tag, useUnmergedTree = true)[i].fetchSemanticsNode())
                    .filter { n -> n.config.getOrNull(SemanticsProperties.Text)?.any { it.length > 1 } == true }
                    .forEach(::assertWhole)
            }
        }
    }

    // @feature:settings.api-keys
    @Test
    @Config(qualifiers = SMALL_GERMAN, fontScale = 2f)
    fun `an API key's name and dates are whole beside Revoke`() {
        val key = KeyRow("k1", "Nightly backup script", Ago(3, Ago.Unit.Day), true, Ago(1, Ago.Unit.Hour))
        show { Column(Modifier.verticalScroll(rememberScrollState())) { KeysGroup(AccessPart.Keys, AccessState(keys = listOf(key)), agentName = null, onAdd = {}, onRevoke = {}) } }
        assertWhole("api-key")
    }

    // @feature:history.trash-note
    @Test
    @Config(qualifiers = SMALL_GERMAN, fontScale = 2f)
    fun `a deleted task's note is whole with its Restore`() {
        show {
            TaskCardOverlay(
                req = CardRequest(TaskRow("t1", "Alte Idee", done = false, listId = "inbox"), CardOrigin.None),
                listName = "Inbox",
                inInbox = true,
                rowRect = { null },
                onSave = {},
                onRename = { _, _ -> },
                facts = CardFacts(trashed = true),
                onRestore = {},
                onDone = {},
                onCheckOff = {},
                onUncheck = {},
            )
        }
        assertWholeText("Diese Aufgabe ist im Papierkorb")
        assertWholeText("Wiederherstellen")
        // The words have the row to themselves: beside the button they'd be a narrow column of four lines.
        val words = rule.onAllNodesWithText("Diese Aufgabe ist im Papierkorb", useUnmergedTree = true).fetchSemanticsNodes().single().boundsInRoot
        assertTrue("$words over the button", words.bottom <= bounds("trash-restore").top + 1f)
    }
}
