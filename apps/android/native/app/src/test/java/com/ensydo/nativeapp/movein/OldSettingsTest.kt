package com.ensydo.nativeapp.movein

import android.app.Application
import android.content.Context
import android.util.Base64
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.AppId
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.backup.BackupFolder
import com.ensydo.nativeapp.capture.QuickAddNotice
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.reminders.NotifyAsk
import com.ensydo.nativeapp.screens.RealCore
import com.ensydo.nativeapp.screens.bar.BarStore
import com.ensydo.nativeapp.screens.calendar.CalendarRange
import com.ensydo.nativeapp.screens.calendar.CalendarRangeStore
import com.ensydo.nativeapp.screens.list.DoneMode
import com.ensydo.nativeapp.screens.list.PrefsListStore
import com.ensydo.nativeapp.screens.list.ViewConfig
import com.ensydo.nativeapp.screens.reminders.ReminderKind
import com.ensydo.nativeapp.screens.reminders.RemindersStore
import com.ensydo.nativeapp.screens.routines.RoutinesViewStore
import com.ensydo.nativeapp.screens.search.RecentSearch
import com.ensydo.nativeapp.screens.search.RecentTasks
import com.ensydo.nativeapp.screens.search.SearchStore
import com.ensydo.nativeapp.screens.smart.PrefsSmartLookStore
import com.ensydo.nativeapp.screens.smart.SmartView
import com.ensydo.nativeapp.ui.AppearanceStore
import com.ensydo.nativeapp.ui.DensityChoice
import com.ensydo.nativeapp.ui.Icons
import com.ensydo.nativeapp.ui.LanguageChoice
import com.ensydo.nativeapp.ui.LanguageStore
import com.ensydo.nativeapp.ui.LastTimes
import com.ensydo.nativeapp.ui.PlusDemoStore
import com.ensydo.nativeapp.ui.PullHintStore
import com.ensydo.nativeapp.ui.TextSizeChoice
import com.ensydo.nativeapp.ui.account.RecoveryUnsaved
import com.ensydo.shared.Vault
import java.io.File
import javax.crypto.spec.SecretKeySpec
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import uniffi.ensydo_core_uniffi.SqliteStore

/** This device's settings come along from the old app (s0w7UGSM), in the shapes the web writes them. */
@RunWith(RobolectricTestRunner::class)
class OldSettingsTest {
    private val app: Application = ApplicationProvider.getApplicationContext()

    @Before
    fun key() {
        Vault.testKey = SecretKeySpec(ByteArray(32) { 7 }, "AES")
        MoveGate.forget()
    }

    @After
    fun noKey() {
        Vault.testKey = null
        MoveGate.forget()
        MoveGate.successor = { false }
    }

    /** `ensydo:`-keys: [raw] as they are, [json] already encoded. */
    private fun local(vararg values: Pair<String, String>) = JSONObject().also { o -> values.forEach { (k, v) -> o.put("ensydo:$k", v) } }

    private fun quoted(s: String) = JSONObject.quote(s)

    private fun keep(local: JSONObject) = runBlocking(Dispatchers.IO) { OldSettings(app, local).keep() }

    private fun prefs(name: String) = app.getSharedPreferences(name, Context.MODE_PRIVATE)

    private val view = """{"group":"due","sort":"priority","dir":"desc"}"""

    private val everything = local(
        "theme" to "dark",
        "density" to quoted("compact"),
        "text-size" to quoted("large"),
        "animations" to quoted("off"),
        "light-bg" to quoted("sand"),
        "dark-bg" to quoted("black"),
        "notes-view" to "false",
        "language" to "de",
        "list-looks" to """{"l1":{"layout":"board","width":"wide","align":"left","columnWidth":320,"view":$view},
            "l2":{"showDone":true},"view:today":{"layout":"board"},"l3":{"width":"wide"}}""",
        "list-defaults" to """{"view":$view,"width":"wide"}""",
        "board-column-w" to "900",
        "done-section" to "true",
        "collapsed-sections" to """["s1","habits:l1","l1:s1:pinned","l1:s2:pinned","schedule:today","l1:tag:#home","today:list:pinned","today:due:overdue","completed:2026-12-01"]""",
        "view-config" to """{"upcoming":$view}""",
        "view-done" to """{"someday":{"showDone":true,"doneSection":false},"tag:home":{"showDone":true,"doneSection":true},"filter:f1":{"showDone":false,"doneSection":false}}""",
        "show-done" to "true",
        "reminders-kinds" to """["habit","task","other"]""",
        "bar-slots" to """["inbox","today","search","habits"]""",
        "browse-row" to """[null,"calendar",null,"l1",null]""",
        "recent-lists" to """["l1","l2"]""",
        "view" to "l2",
        "add-demo" to "done",
        "pull-peeks" to "2",
        "last-time:start" to "08:30",
        "last-time:deadline" to "23:59",
        "last-time:reminder" to "07:15",
        "login-devices" to """{"ada@example.org":"device-token"}""",
        "backup-files" to "0",
        "recovery-unsaved:u1" to "1",
        "reminders-asked" to "1",
        "reminders-off" to "1",
        "backup-later" to "12",
        "backup-net" to "1",
        "local-since" to "1760000000000",
        "dev-settings" to "true",
        "recent-tasks" to """["t1","t2"]""",
        "last-open-task" to quoted("t2"),
        "recent-searches" to """["#home milk","taxes"]""",
        "calendar-phone-range" to quoted("3day"),
        "calendar-phone-zoom" to "66.5",
        "habits-view-phone" to quoted("month"),
        "routines-days" to "14",
        "habits-solo" to """["mine","list:l1"]""",
        "habit-kinds-hidden" to """["avoid"]""",
        "habits-today-only" to "true",
        "routines-group-by" to quoted("list"),
        "routines-descriptions" to "true",
        "habit-categories-folded" to """["health","list:l1"]""",
        "sidebar-folded" to """["a1","filters"]""",
        "emoji-skin" to "3",
        "recent-emojis" to """{"x":{"uses":1,"lastUsage":5},"y":{"uses":3,"lastUsage":9}}""",
        "recent-icons" to """{"star":{"uses":2,"lastUsage":4}}""",
        "voice-explained" to "service:Speech",
        // Not carried.
        "updates-tab" to quoted("activity"),
    )

    // @feature:backup.auto-folder
    @Test
    fun theBackupFolderComesAlongWithTheFilesItsAppMade() {
        val files = listOf("c", "a", "b", "cut")
        prefs(OldSettings.OLD_BACKUP).edit().putString("tree", "content://tree").putStringSet("made:u1", files.toSet()).commit()
        // The successor's preferences, whatever ID the tests run under.
        val new = prefs(BackupFolder.prefsName(AppId.CAPACITOR))
        fun list(last: String?): List<String> {
            new.edit().clear().commit()
            keep(local(*listOfNotNull("me" to """{"id":"u1"}""", last?.let { "backup-last" to it }).toTypedArray()))
            val a = JSONArray(new.getString("made:u1", "[]"))
            return List(a.length()) { a.getJSONObject(it).run { getString("id") + (if (getBoolean("written")) " written" else "") + (if (getBoolean("complete")) " complete" else "") } }
        }
        // The last two finished ones, oldest first; the others were cut off.
        val whole = list("""{"at":9,"bytes":5,"files":1,"missing":0,"ids":["c","b"]}""")
        assertEquals(setOf("a", "cut"), whole.take(2).toSet())
        assertEquals(listOf("b written", "c written complete"), whole.drop(2))
        assertEquals("content://tree" to "u1", new.getString("tree", null) to new.getString("owner", null))
        assertEquals(9L, JSONObject(new.getString("last", null)!!).getLong("at"))
        // The last one lacks something: the one before may be the only good one, and is never deleted.
        assertEquals(listOf("c written"), list("""{"at":9,"bytes":5,"files":1,"missing":2,"ids":["c","b"]}""").drop(2))
        // Not known which are finished: none is ever deleted.
        assertEquals(emptyList<String>(), list(null))
        assertEquals(emptyList<String>(), list("""{"at":9,"missing":0,"ids":["other"]}"""))
        assertEquals("content://tree", new.getString("tree", null))
    }

    @Test
    fun aProfileWithoutAnAccountKeepsItsBackupFolder() {
        prefs(OldSettings.OLD_BACKUP).edit().putString("tree", "content://tree").commit()
        keep(local("local-left" to """{"id":"here"}"""))
        assertEquals("here", prefs(BackupFolder.prefsName(AppId.CAPACITOR)).getString("owner", null))
    }

    // @feature:reminders.notifications
    @Test
    fun whichRemindersShowedAndHowSyncWakesComeAlong() {
        prefs(OldSettings.OLD_NATIVE).edit().putLong("since", 5L).putString("sinceLocal", "2026-12-24T08:00").putStringSet("shown", setOf("t1|x")).commit()
        prefs(OldSettings.OLD_PUSH).edit().putString("choice", "off").commit()
        keep(local())
        val alarms = prefs("ensydo-alarms")
        assertEquals(5L, alarms.getLong("since", 0))
        assertEquals("2026-12-24T08:00", alarms.getString("sinceLocal", null))
        assertEquals(setOf("t1|x"), alarms.getStringSet("shown", null))
        assertEquals("off", prefs("ensydo-wake").getString("choice", null))
    }

    /** After a log-in the app was in use already: what was chosen there stays, and only what's missing comes. */
    @Test
    fun whatWasChosenHereMeanwhileStays() {
        prefs("ensydo").edit().putString("lastSpace", "mine").commit()
        prefs("appearance").edit().putString("ensydo:theme", "light").commit()
        runBlocking(Dispatchers.IO) { OldSettings(app, everything).keep(fill = true) }
        assertEquals("mine", prefs("ensydo").getString("lastSpace", null))
        assertEquals("light", prefs("appearance").getString("ensydo:theme", null))
        assertNull("no language was chosen for them", LanguageStore.of(app).state.value)
        assertEquals("08:30", prefs("ensydo").getString("lastTime:start", null))
        assertEquals("board", PrefsListStore(app).look("l1").layout)
    }

    @Test
    fun everyMappedSettingIsReadByItsOwnStore() {
        prefs("ensydo-native").edit().putBoolean("quickAddNotification", false).putBoolean("quickAddKept", true).putBoolean("quickAddHides", false).commit()
        // Twice: a move cut short does it again.
        keep(everything)
        keep(everything)

        val look = AppearanceStore.read(prefs("appearance"))
        assertEquals("dark", look.theme)
        assertEquals(DensityChoice.Compact, look.density)
        assertEquals(TextSizeChoice.Large, look.textSize)
        assertEquals("off", look.animations.key)
        assertEquals("sand", look.lightBackground)
        assertEquals("black", look.darkBackground)
        assertFalse(look.notesView)
        assertEquals(LanguageChoice.Deutsch, LanguageStore.of(app).state.value)

        val lists = PrefsListStore(app)
        val l1 = lists.look("l1")
        assertEquals("board", l1.layout)
        assertEquals(320, l1.columnWidth)
        assertEquals(ViewConfig("due", "priority", "desc"), l1.view)
        assertEquals(DoneMode.Section, lists.look("l2").doneMode)
        assertFalse(prefs("list-looks").contains("look:view:today"))
        assertEquals(ViewConfig("due", "priority", "desc"), lists.defaultView())
        assertEquals(640, lists.defaultColumnWidth())
        assertEquals(setOf("s1", "habits:l1", "l1:pinned", "schedule:today", "l1:tag:#home", "today:list:pinned", "today:due:overdue"), lists.folded())

        val smart = PrefsSmartLookStore(app)
        assertEquals("board", smart.look(SmartView.Today).layout)
        assertEquals(true, smart.look(SmartView.Today).doneSection)
        assertEquals("due", smart.look(SmartView.Upcoming).view?.group)
        assertEquals(true, smart.look(SmartView.Upcoming).doneSection)
        assertEquals(DoneMode.Inline, smart.look(SmartView.Someday).doneMode)
        assertEquals(DoneMode.Section, smart.look(SmartView.Anytime).doneMode)
        assertEquals(DoneMode.Section, smart.done("tag:home")?.doneMode)
        assertEquals(false, smart.done("filter:f1")?.showDone)

        assertEquals(setOf(ReminderKind.Habit, ReminderKind.Task), RemindersStore.prefs(app).kinds())
        val bar = BarStore.prefs(app)
        assertFalse("the old bar's places have no use here", prefs("ensydo").contains("bar-slots"))
        assertEquals(listOf("calendar", "l1"), bar.loadFavourites())
        assertEquals(listOf("l1", "l2"), bar.loadRecent())
        assertEquals("l2", prefs("ensydo").getString("lastSpace", null))
        assertEquals("l2", prefs("ensydo").getString("lastView", null))
        assertEquals(-1, PlusDemoStore.prefs(app).load())
        assertEquals(2, PullHintStore.prefs(app).load())
        assertEquals("08:30", prefs("ensydo").getString("lastTime:start", null))
        assertEquals("23:59", prefs("ensydo").getString("lastTime:deadline", null))
        assertEquals("07:15", runBlocking { LastTimes.of(app, "reminder") })
        assertEquals("device-token", prefs("ensydo").getString("device:ada@example.org", null))
        assertFalse(prefs("ensydo").getBoolean("backupFiles", true))
        assertTrue(prefs("ensydo").getBoolean(RecoveryUnsaved.KEY + "u1", false))
        assertTrue(NotifyAsk.asked(app))
        assertTrue(NotifyAsk.off(app))
        assertEquals(12L, prefs("ensydo-start").getLong("backup-later", 0))
        assertTrue(prefs("ensydo-start").getBoolean("backup-net", false))
        assertEquals(1_760_000_000_000L, prefs("ensydo-start").getLong("local-since", 0))
        assertTrue(prefs("developer").getBoolean("shown", false))

        val search = SearchStore.prefs(app)
        assertEquals(listOf(RecentSearch(emptyList(), "#home milk"), RecentSearch(emptyList(), "taxes")), search.load())
        assertEquals(RecentTasks(listOf("t1", "t2"), "t2"), search.loadTasks())
        val calendar = CalendarRangeStore.prefs(app)
        assertEquals(CalendarRange.ThreeDays, calendar.range())
        assertEquals(66.5f, calendar.zoom())
        val routines = RoutinesViewStore.prefs(app)
        assertEquals("month", routines.load().view.core)
        assertEquals("14", routines.load().days.core)
        assertEquals(listOf("mine", "list:l1"), routines.load().solo)
        assertEquals(listOf("avoid"), routines.load().kindsHidden)
        assertTrue(routines.load().todayOnly)
        assertEquals("list", routines.load().by.core)
        assertTrue(routines.load().descriptions)
        assertEquals(setOf("area:a1"), routines.folded())
        assertEquals(setOf("health", "list:l1"), routines.groupsFolded())
        runBlocking { Icons.load(app) }
        assertEquals(3, Icons.skin.value)
        assertEquals(listOf("y", "x"), Icons.recentEmoji.picked.value)
        assertEquals(listOf("star"), Icons.recentIcons.picked.value)
        assertEquals("Service", prefs("ensydo.voice").getString("explained-where", null))

        assertFalse(QuickAddNotice.on(app))
        assertTrue(QuickAddNotice.kept(app))
        assertFalse(QuickAddNotice.hides(app))
    }

    @Test
    fun theWebsOwnChoicesOfAViewComeAlongAsChosen() {
        // The web keeps only what a person changed (v 2, 6zRmgfRH): those count as picked, the rest follow the view's default.
        keep(local("view-config" to """{"today":{"group":"list","v":2},"upcoming":{"sort":"priority","dir":"desc","v":2}}"""))
        val smart = PrefsSmartLookStore(app)
        val today = smart.look(SmartView.Today).view!!
        assertEquals("list", today.group)
        assertEquals(ViewConfig.GROUP, today.picked)
        val upcoming = smart.look(SmartView.Upcoming).view!!
        assertEquals("priority", upcoming.sort)
        assertEquals("desc", upcoming.dir)
        assertEquals(ViewConfig.SORT or ViewConfig.DIR, upcoming.picked)
    }

    @Test
    fun whatDoesntReadIsLeftOut() {
        val broken = listOf(
            "theme", "density", "list-looks", "list-defaults", "board-column-w", "collapsed-sections", "view-config", "view-done",
            "bar-slots", "browse-row", "recent-lists", "add-demo", "pull-peeks", "last-time:start", "last-time:reminder", "login-devices",
            "backup-later", "local-since", "dev-settings", "recent-tasks", "recent-searches", "calendar-phone-range",
            "calendar-phone-zoom", "routines-days", "emoji-skin", "recent-emojis", "voice-explained", "usage-days", "tip-counts",
            "guide-beat", "feedback-threads", "feedback-seen", "language",
        )
        val plan = OldSettings.plan(local(*broken.map { it to "{broken" }.toTypedArray()), emptyMap<String, Any>()) { "key" }
        assertEquals(emptyMap<String, Any>(), plan.prefs)
        assertEquals(emptyMap<String, String>(), plan.metas)
        assertNull(plan.language)
        assertEquals(emptyList<RecentSearch>(), plan.searches)
        assertEquals(0L, plan.unsent)
        // Only what was still to be sent is a loss.
        assertEquals(1L, OldSettings.plan(local("feedback-outbox" to "{broken"), emptyMap<String, Any>()) { "key" }.unsent)
        // An old value that only said it was shown, not where.
        assertNull(OldSettings.plan(local("voice-explained" to "1"), emptyMap<String, Any>()) { "key" }.prefs["ensydo.voice"])
    }

    private val outbox = JSONArray()
        .put(
            JSONObject().put("kind", "thread").put("id", "a").put("at", "2026-12-20T10:00:00.000Z").put("text", "It broke").put("locale", "en")
                .put("mode", "local").put("screenshot", JSONObject().put("type", "image/png").put("data", "AAAA")),
        )
        .put(JSONObject().put("kind", "answer").put("thread", "b").put("messageId", "c").put("at", "2026-12-20T11:00:00.000Z").put("text", "Still"))

    private val metaValues = local(
        "usage-share" to "no",
        "usage-device" to "d1",
        "usage-since" to "2026-12-01",
        "tip-starts" to "4",
        "tip-counts" to """{"swipe":2}""",
        "tip-last" to "1760000000000",
        "guide-beat" to """{"beat":"when","taskId":"t1"}""",
        "feedback-threads" to """[{"id":"a","status":"waiting","fixedIn":null,"createdAt":"2026-12-20T10:00:00.000Z",
            "messages":[{"id":"a","team":false,"text":"It broke","at":"2026-12-20T10:00:00.000Z","waiting":true,"screenshot":true}]}]""",
        "feedback-outbox" to outbox.toString(),
        "feedback-asked" to "7",
    )

    @Test
    fun theCoresValuesAreShapedAsItKeepsThem() {
        val metas = OldSettings.plan(metaValues, emptyMap<String, Any>()) { "new-key" }.metas
        val usage = JSONObject(metas.getValue("usageStats"))
        assertFalse(usage.getBoolean("choice"))
        assertFalse(usage.has("device"))
        assertEquals("2026-12-01", usage.getString("since"))
        val tips = JSONObject(metas.getValue("tips"))
        assertEquals(4, tips.getInt("starts"))
        assertEquals(2, tips.getJSONObject("counts").getInt("swipe"))
        assertEquals(1_760_000_000_000L, tips.getLong("last"))
        assertEquals("when", JSONObject(metas.getValue("guide")).getString("beat"))
        assertEquals("new-key", metas.getValue("feedbackKey"))
        val kept = JSONObject(metas.getValue("feedbackThreads"))
        val out = kept.getJSONArray("outbox")
        assertEquals("new-key", out.getJSONObject(0).getJSONObject("body").getString("key"))
        assertTrue(out.getJSONObject(0).getBoolean("screenshot"))
        assertFalse(out.getJSONObject(0).getJSONObject("body").has("screenshot"))
        assertEquals("b", out.getJSONObject(1).getString("thread"))
        assertEquals("c", out.getJSONObject(1).getJSONObject("body").getString("messageId"))
        assertEquals("AAAA", JSONObject(metas.getValue("feedbackShot:a")).getString("data"))
        assertEquals(7L, kept.getLong("asked"))
        // The key there was is kept.
        val had = OldSettings.plan(local("feedback-key" to quoted("old-key"), "feedback-outbox" to outbox.toString()), emptyMap<String, Any>()) { "new-key" }
        assertEquals("old-key", had.metas.getValue("feedbackKey"))
    }

    @Test
    fun theMovePutsThemInPlace() {
        assumeTrue(RealCore.available)
        MoveGate.successor = { true }
        File(app.dataDir, "app_webview").mkdirs()
        val old = FakeOldData()
        old.local["ensydo:me"] = """{"id":"p1","local":true,"email":null}"""
        old.local["ensydo:density"] = quoted("roomy")
        old.local["ensydo:guide-beat"] = """{"beat":"open","taskId":"t1"}"""
        old.table("ensydo-p1", "records", emptyList())
        old.meta(
            "ensydo-p1",
            "localKey" to Base64.encodeToString(ByteArray(32) { 5 }, Base64.NO_WRAP),
            "localKeys" to JSONObject().put("masterKey", Base64.encodeToString(ByteArray(32) { 3 }, Base64.NO_WRAP)).put("recoveryKnown", false).toString(),
            "payloadSchema" to "4",
        )
        assertEquals(Moved.Done(0), runBlocking { Mover(app, { use -> use(old) }, { Long.MAX_VALUE }).run() })
        assertEquals("roomy", prefs("appearance").getString("ensydo:density", null))
        val db = File(app.noBackupFilesDir, AppViewModel.DB)
        val guide = SqliteStore.open(db.path, DeviceKeys(app).storageKey(db), DeviceKeys.random32()).use { s ->
            JSONObject(s.answer(JSONObject().put("effect", "storage").put("op", "getMeta").put("key", "guide").toString(), ByteArray(0)).json).getString("value")
        }
        assertEquals("open", JSONObject(guide).getString("beat"))
    }

    @Test
    fun withNobodySignedInOnlyTheLooksComeAlong() {
        File(app.dataDir, "app_webview").mkdirs()
        MoveGate.successor = { true }
        val old = FakeOldData()
        old.local["ensydo:theme"] = "light"
        old.local["ensydo:pull-peeks"] = "2"
        assertEquals(Moved.Done(0), runBlocking { Mover(app, { use -> use(old) }, { Long.MAX_VALUE }).run() })
        assertEquals("light", prefs("appearance").getString("ensydo:theme", null))
        assertFalse(prefs("ensydo").contains("pull-peeks"))
    }
}
