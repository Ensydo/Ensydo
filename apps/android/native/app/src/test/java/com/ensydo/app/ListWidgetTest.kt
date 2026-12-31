package com.ensydo.app

import android.app.Activity
import android.app.Application
import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.test.core.app.ApplicationProvider
import androidx.work.testing.WorkManagerTestInitHelper
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.MainActivity
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.capture.OldIntents
import com.ensydo.nativeapp.capture.QuickAdds
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.lock.AppLock
import com.ensydo.nativeapp.lock.LockFile
import com.ensydo.nativeapp.lock.LockSetting
import com.ensydo.nativeapp.reminders.Notices
import com.ensydo.nativeapp.reminders.PendingActions
import com.ensydo.nativeapp.reminders.ReminderActions
import com.ensydo.nativeapp.widget.GlanceBook
import com.ensydo.nativeapp.widget.GlanceChoices
import com.ensydo.nativeapp.widget.GlancePlace
import com.ensydo.nativeapp.widget.ListGlanceWatch
import com.ensydo.nativeapp.widget.WidgetPlaces
import com.ensydo.shared.Vault
import com.github.takahirom.roborazzi.captureRoboImage
import java.io.File
import java.time.LocalDate
import java.util.concurrent.TimeUnit
import javax.crypto.KeyGenerator
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The list widgets: each shows its own place, says why it's empty, ticks and adds there, and keeps nobody else's lists. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ListWidgetTest {
    private val c: Context = ApplicationProvider.getApplicationContext()
    private val today: LocalDate get() = LocalDate.now()
    private val shop = GlancePlace(GlancePlace.Kind.List, "shop")
    private val home = GlancePlace(GlancePlace.Kind.List, "home")

    @Before
    fun setUp() {
        Vault.testKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        WorkManagerTestInitHelper.initializeTestWorkManager(c)
        ReminderActions.liveClosed()
        off { Notices.clear(c) }
        off { c.getSharedPreferences("ensydo-widgets", 0).edit().clear().commit() }
        off { DeviceKeys(c).save(Session("https://example.com", "anna@example.com", "anna", "token")) }
        ReminderActions.live = object : ReminderActions.Live {
            override fun reminder(event: JSONObject) = Unit
        }
    }

    @After
    fun tearDown() {
        ReminderActions.live = null
        ReminderActions.liveClosed()
    }

    private fun <T> off(work: () -> T): T {
        var out: Result<T>? = null
        Thread { out = runCatching(work) }.apply { start() }.join()
        return out!!.getOrThrow()
    }

    private fun until(done: () -> Boolean) {
        val end = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
        while (!done()) {
            check(System.nanoTime() < end) { "timed out" }
            shadowOf(android.os.Looper.getMainLooper()).idle()
            Thread.sleep(10)
        }
    }

    private fun task(id: String, title: String = id, occ: String = "", priority: Int = 0) = JSONObject().put("id", id).put("title", title).put("priority", priority).put("occ", occ)

    private fun head(kind: String, name: String? = null) = JSONObject().put("kind", "head").put("head", JSONObject().put("kind", kind).put("name", name))

    private fun fact(date: LocalDate, word: String, time: String? = null) =
        JSONObject().put("date", "$date").put("time", time ?: JSONObject.NULL).put("days", 0).put("word", word)

    private fun dayHead(date: LocalDate, word: String) = JSONObject().put("kind", "head").put("head", JSONObject().put("kind", "day").put("day", fact(date, word)))

    private fun at(n: Int, due: JSONObject? = null, timeOnly: Boolean = false, late: Boolean = false) =
        JSONObject().put("kind", "task").put("at", n).put("due", due ?: JSONObject.NULL).put("timeOnly", timeOnly).put("late", late)

    private fun day(date: LocalDate, vararg items: JSONObject, more: Int = 0) = JSONObject().put("date", "$date").put("items", JSONArray(items.toList())).put("more", more)

    private fun model(name: String?, tasks: List<JSONObject>, vararg days: JSONObject, viewOnly: Boolean = false, icon: JSONObject? = lucide("shopping-cart"), color: String? = "green") = JSONObject()
        .put("screen", "glanceList").put("name", name ?: JSONObject.NULL).put("icon", icon ?: JSONObject.NULL).put("color", color ?: JSONObject.NULL)
        .put("viewOnly", viewOnly).put("tasks", JSONArray(tasks)).put("days", JSONArray(days.toList())).put("timeFormat", "24").toString()

    private fun lucide(name: String) = JSONObject().put("kind", "lucide").put("name", name)

    private fun groceries(more: Int = 0) = model(
        "Groceries",
        listOf(task("milk", "Milk"), task("bread", "Bread", priority = 2), task("rice", "Rice", "2026-12-01")),
        day(today, at(0), head("section", "Bakery"), at(1), head("section", ""), at(2, fact(today.minusDays(1), "yesterday", "09:05"), late = true), more = more),
    )

    private val missing = """{"screen":"missing"}"""

    /** A widget on [place], with [screen] kept of it. */
    private fun placed(place: GlancePlace?, screen: String? = null): Int {
        val id = shadowOf(AppWidgetManager.getInstance(c)).createWidget(ListWidget::class.java, R.layout.widget_today)
        if (place != null) off { WidgetPlaces.put(c, id, place) }
        if (place != null && screen != null) assertTrue(off { GlanceBook.saveLists(c, "anna", mapOf(place.key to screen), whole = true) })
        return id
    }

    private fun drawn(widget: Int): View {
        off { TodayWidget.update(c) }
        return shadowOf(AppWidgetManager.getInstance(c)).getViewFor(widget)
    }

    private fun View.said(id: Int) = "${findViewById<TextView>(id).text}"

    private fun View.shows(id: Int) = findViewById<View>(id).visibility == View.VISIBLE

    private fun factory(widget: Int) = TodayWidgetService.Rows(c, widget).also { f -> off { f.onDataSetChanged() } }

    /** Its lines as they read, a heading in brackets. */
    private fun lines(widget: Int): List<String> {
        val f = factory(widget)
        return (0 until f.count).map { f.getViewAt(it).apply(c, FrameLayout(c)) }.map { v ->
            when (v.id) {
                R.id.row_head -> "[${(v as TextView).text}]"
                R.id.row_more -> "${(v as TextView).text}"
                else -> listOf(R.id.row_title, R.id.row_due, R.id.row_due_late).filter { v.shows(it) }.joinToString(" · ") { v.said(it) }
            }
        }
    }

    private fun started(view: View): Intent {
        view.performClick()
        shadowOf(android.os.Looper.getMainLooper()).idle()
        return shadowOf(c as Application).nextStartedActivity
    }

    // @feature:capture.list-widget
    @Test
    fun itShowsItsListWithTheSectionsAsHeadings() {
        val w = placed(shop, groceries(more = 12))
        val v = drawn(w)
        assertEquals("Groceries", v.said(R.id.widget_title))
        assertEquals("15", v.said(R.id.widget_count))
        assertTrue(v.shows(R.id.widget_icon))
        assertFalse(v.shows(R.id.widget_icon_plain) || v.shows(R.id.widget_emoji))
        assertEquals(listOf("Milk", "[Bakery]", "Bread", "[Untitled]", "Rice · Yesterday, 09:05", "12 more"), lines(w))
    }

    // @feature:capture.list-widget
    @Test
    fun severalShowEachItsOwn() {
        val a = placed(shop, groceries())
        val b = placed(home, model("Home", listOf(task("x", "Fix the lamp")), day(today, at(0)), icon = JSONObject().put("kind", "emoji").put("emoji", "🏠"), color = null))
        assertEquals("Groceries", drawn(a).said(R.id.widget_title))
        assertEquals("Home", drawn(b).said(R.id.widget_title))
        assertEquals("🏠", drawn(b).said(R.id.widget_emoji))
        assertEquals(listOf("Fix the lamp"), lines(b))
        assertEquals(3, lines(a).count { !it.startsWith("[") })
        // Each header opens its own list, not the one drawn last.
        assertEquals(OldIntents.OpenList("shop"), OldIntents.take(started(drawn(a).findViewById(R.id.widget_header))))
        assertEquals(OldIntents.OpenList("home"), OldIntents.take(started(drawn(b).findViewById(R.id.widget_header))))
        // One taken off the screen: what was kept for it goes, the other stays.
        off { WidgetPlaces.remove(c, intArrayOf(a)) }
        off { GlanceBook.saveLists(c, "anna", emptyMap(), whole = true) }
        assertNull(off { GlanceBook.load(c, shop) })
        assertNotNull(off { GlanceBook.load(c, home) })
    }

    // @feature:capture.list-widget
    @Test
    fun upcomingStandsUnderItsDays() {
        val tomorrow = today.plusDays(1)
        val w = placed(
            GlancePlace(GlancePlace.Kind.Upcoming),
            model(null, listOf(task("a"), task("b")), day(today, dayHead(tomorrow, "tomorrow"), at(0, fact(tomorrow, "tomorrow", "16:30"), timeOnly = true), head("later"), at(1)), icon = null, color = null),
        )
        assertEquals(listOf("[Tomorrow]", "a · 16:30", "[Later]", "b"), lines(w))
        assertEquals("Upcoming", drawn(w).said(R.id.widget_title))
        assertFalse(drawn(w).shows(R.id.widget_icon) || drawn(w).shows(R.id.widget_icon_plain))
    }

    /** The app not opened for longer than the core worked out: the dates stay, their words would be wrong. */
    @Test
    fun longAfterTheLastDayItSaysPlainDates() {
        val old = LocalDate.of(2026, 1, 5)
        val w = placed(shop, model("Groceries", listOf(task("a")), day(old, at(0, fact(old.plusDays(1), "tomorrow")))))
        val said = lines(w).single()
        assertTrue(said, "2026" in said && "Tomorrow" !in said)
    }

    // @feature:capture.list-widget
    @Test
    fun aTickedRowGoesWithTheHeadingItLeavesEmpty() {
        val w = placed(shop, groceries())
        off { ReminderActions.run(c, JSONObject().put("feature", "reminder").put("event", "done").put("now", 1L).put("id", "bread").put("occ", "")) }
        assertEquals(listOf("Milk", "[Untitled]", "Rice · Yesterday, 09:05"), lines(w))
        assertEquals("2", drawn(w).said(R.id.widget_count))
        // Written: it stays away, whether or not the core's next model comes.
        ReminderActions.liveEnded(true)
        until { off { PendingActions.all(c) }.isEmpty() }
        assertEquals(listOf("Milk", "[Untitled]", "Rice · Yesterday, 09:05"), lines(w))
    }

    // @feature:capture.list-widget
    @Test
    fun aListOnlyLookedAtHasNoBoxesAndNoPlus() {
        val w = placed(shop, model("Groceries", listOf(task("milk", "Milk").put("viewOnly", true)), day(today, at(0)), viewOnly = true))
        assertFalse(drawn(w).shows(R.id.widget_add))
        assertFalse(factory(w).getViewAt(0).apply(c, FrameLayout(c)).shows(R.id.row_check))
    }

    /** Today and Upcoming have tasks of several lists: only those of a list one may only look at have no box. */
    // @feature:capture.list-widget
    @Test
    fun aTaskOnlyLookedAtHasNoBoxAmongOthers() {
        val tasks = listOf(task("mine", "Mine"), task("theirs", "Theirs").put("viewOnly", true), task("again", "Mine again"))
        val w = placed(GlancePlace(GlancePlace.Kind.Upcoming), model(null, tasks, day(today, at(0), at(1), at(2)), icon = null, color = null))
        assertTrue(drawn(w).shows(R.id.widget_add))
        val f = factory(w)
        assertEquals(listOf(true, false, true), (0..2).map { f.getViewAt(it).apply(c, FrameLayout(c)).shows(R.id.row_check) })
    }

    // @feature:capture.list-widget
    @Test
    fun itSaysWhyItsEmpty() {
        val chosen = placed(shop)
        val not = placed(null)
        // Signed in, nothing worked out yet: it claims nothing.
        assertEquals("", drawn(chosen).said(R.id.widget_empty))
        assertEquals("List", drawn(chosen).said(R.id.widget_title))
        assertEquals("Choose a list", drawn(not).said(R.id.widget_empty))
        assertFalse(drawn(not).shows(R.id.widget_add))
        off { GlanceBook.saveLists(c, "anna", mapOf(shop.key to model("Groceries", emptyList(), day(today))), whole = true) }
        assertEquals("Nothing to do", drawn(chosen).said(R.id.widget_empty))
        off { GlanceBook.saveLists(c, "anna", mapOf(shop.key to missing), whole = true) }
        val gone = drawn(chosen)
        assertEquals("This list is no longer available. Tap to choose another.", gone.said(R.id.widget_empty))
        assertEquals("List", gone.said(R.id.widget_title))
        assertFalse(gone.shows(R.id.widget_add) || gone.shows(R.id.widget_icon))
        assertEquals(ListWidgetSetup::class.java.name, started(gone.findViewById(R.id.widget_empty)).component?.className)
    }

    /** The app's lock keeps everything of the list out of it, its rows and those a launcher still had too; "Show tasks" brings them back. */
    // @feature:capture.list-widget @feature:settings.app-lock
    @Test
    fun withTheAppsLockItShowsNothingOfItsList() {
        val w = placed(shop, groceries(more = 3))
        val not = placed(null)
        val file = File(c.cacheDir, "app-lock-test.json")
        fun lock(s: LockSetting) = AppLock.replace(off { LockFile(file).write(s); AppLock(LockFile(file)) })
        lock(LockSetting())
        try {
            val v = drawn(w)
            assertEquals(c.getString(R.string.app_lock_locked), v.said(R.id.widget_empty))
            assertEquals("List", v.said(R.id.widget_title))
            assertEquals("", v.said(R.id.widget_count))
            for (id in listOf(R.id.widget_add, R.id.widget_icon, R.id.widget_icon_plain, R.id.widget_emoji)) assertFalse(v.shows(id))
            assertEquals(0, factory(w).count)
            assertEquals(c.getString(R.string.app_lock_locked), drawn(not).said(R.id.widget_empty))
            // Whether the list is still there isn't said either.
            off { GlanceBook.saveLists(c, "anna", mapOf(shop.key to missing), whole = true) }
            assertEquals(c.getString(R.string.app_lock_locked), drawn(w).said(R.id.widget_empty))
            off { GlanceBook.saveLists(c, "anna", mapOf(shop.key to groceries()), whole = true) }
            lock(LockSetting(showsTasks = true))
            assertEquals("Groceries", drawn(w).said(R.id.widget_title))
            assertEquals(3, lines(w).count { !it.startsWith("[") })
        } finally {
            AppLock.replace(null)
            file.delete()
        }
    }

    // @feature:capture.list-widget
    @Test
    fun signedOutItKeepsNothingAndTheChoiceWaits() {
        val w = placed(shop, groceries())
        off {
            DeviceKeys(c).forget()
            AppViewModel.signedOutHere(c as Application, c.getSharedPreferences("widget-test", 0)) {}
        }
        assertEquals("Open the app to log in", drawn(w).said(R.id.widget_empty))
        assertEquals("List", drawn(w).said(R.id.widget_title))
        assertEquals(emptyList<String>(), lines(w))
        assertEquals("{}", c.getSharedPreferences("ensydo-glance", 0).all.toString())
        // Another account's: nothing of the first's, and its list isn't there.
        off { DeviceKeys(c).save(Session("https://example.com", "ben@example.com", "ben", "token")) }
        assertFalse(off { GlanceBook.saveLists(c, "anna", mapOf(shop.key to groceries()), whole = true) })
        assertEquals(emptyList<String>(), lines(w))
        assertEquals(shop, off { WidgetPlaces.of(c, w) })
    }

    /** Right after a log-in the lists are still on their way: one that isn't there yet isn't gone. */
    // @feature:capture.list-widget
    @Test
    fun aListIsGoneOnlyOnceEverythingIsHere() {
        val w = placed(shop)
        val screens = HashMap<String, String>()
        val told = HashMap<String, () -> Unit>()
        val core = object : ScreenSource {
            override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
                told[key] = onChange
                return AutoCloseable { told.remove(key) }
            }

            override fun read(key: String) = screens[key]

            override fun send(event: () -> JSONObject) = Unit
        }
        screens[shop.key] = missing
        val synced = MutableStateFlow(false)
        val scope = CoroutineScope(Dispatchers.Unconfined)
        val watch = ListGlanceWatch(c, core, MutableStateFlow(off { DeviceKeys(c).session() }), synced, scope) { off(it::run) }
        assertEquals(setOf(GlanceChoices.KEY, shop.key), told.keys)
        assertEquals("", drawn(w).said(R.id.widget_empty))
        synced.value = true
        assertTrue(drawn(w).said(R.id.widget_empty).startsWith("This list"))
        // Put on another: that one is watched, the first no more.
        screens[home.key] = model("Home", listOf(task("x")), day(today, at(0)))
        off { WidgetPlaces.put(c, w, home) }
        assertEquals(setOf(GlanceChoices.KEY, home.key), told.keys)
        assertEquals("Home", drawn(w).said(R.id.widget_title))
        watch.close()
        assertEquals(emptySet<String>(), told.keys)
        scope.cancel()
    }

    // @feature:capture.list-widget
    @Test
    fun plusAddsIntoItsPlace() {
        val w = placed(shop, groceries())
        val t = placed(GlancePlace(GlancePlace.Kind.Today), model(null, emptyList(), day(today), icon = null, color = null))
        for ((widget, wanted) in listOf(w to ("shop" to ""), t to ("" to "$today"))) {
            off { QuickAdds.clear(c) }
            val add = started(drawn(widget).findViewById(R.id.widget_add))
            assertEquals(QuickAddActivity::class.java.name, add.component?.className)
            val card = Robolectric.buildActivity(QuickAddActivity::class.java, add).setup().get()
            card.findViewById<TextView>(R.id.qa_title).text = "Eggs"
            card.findViewById<View>(R.id.qa_save).performClick()
            until { card.isFinishing }
            val event = off { QuickAdds.waiting(c) }.single().event
            assertEquals(wanted, event.optString("list") to event.optString("orStart"))
        }
        // Open in the app takes the place along.
        val card = Robolectric.buildActivity(QuickAddActivity::class.java, started(drawn(w).findViewById(R.id.widget_add))).setup().get()
        card.findViewById<TextView>(R.id.qa_title).text = "Eggs"
        card.findViewById<View>(R.id.qa_expand).performClick()
        assertEquals(OldIntents.NewTask("Eggs", shop), OldIntents.take(shadowOf(card).nextStartedActivity))
    }

    @Test
    fun aTapOnHowManyMoreOpensTheList() {
        val open = Intent(c, WidgetAction::class.java).setAction(TodayWidget.OPEN).putExtra(OldIntents.PLACE, shop.text)
        val next = shadowOf(Robolectric.buildActivity(WidgetAction::class.java, open).create().get()).nextStartedActivity
        assertEquals(MainActivity::class.java.name, next.component?.className)
        assertEquals(OldIntents.OpenList("shop"), OldIntents.take(next))
    }

    @Test
    fun onlyAPlainIdIsAPlace() {
        assertNull(GlancePlace.of("list:../settings"))
        assertNull(GlancePlace.of("list:"))
        assertNull(GlancePlace.of("someday"))
        for (p in listOf(shop, GlancePlace(GlancePlace.Kind.Inbox), GlancePlace(GlancePlace.Kind.Upcoming))) assertEquals(p, GlancePlace.of(p.text))
    }

    private val choices = """{"screen":"glancePlaces","headings":true,"areas":[
        {"area":null,"shared":false,"lists":[{"id":"shop","name":"Groceries","icon":{"kind":"lucide","name":"shopping-cart"},"color":"green"},{"id":"home","name":"Home","icon":{"kind":"emoji","emoji":"🏠"},"color":null}]},
        {"area":"Work","shared":false,"lists":[{"id":"site","name":"Website","icon":{"kind":"lucide","name":"list"},"color":null}]},
        {"area":null,"shared":true,"lists":[{"id":"trip","name":"Trip to Rome","icon":{"kind":"lucide","name":"list"},"color":"blue"}]}]}"""

    // @feature:capture.list-widget
    @Test
    fun leftWithoutAChoiceItIsntPlaced() {
        val w = placed(null)
        off { GlanceBook.saveLists(c, "anna", mapOf(GlanceChoices.KEY to choices), whole = true) }
        val activity = Robolectric.buildActivity(ListWidgetSetup::class.java, ListWidgetSetup.intent(c, w)).setup().get()
        assertEquals(Activity.RESULT_CANCELED, shadowOf(activity).resultCode)
        assertNull(off { WidgetPlaces.of(c, w) })
    }

    @Test
    fun aRemovedWidgetsListIsntKept() {
        val gone = placed(shop, groceries())
        placed(home, model("Home", listOf(task("call")), day(today, at(0))))
        off { WidgetPlaces.put(c, gone, shop) }
        ListWidget().onReceive(c, Intent(AppWidgetManager.ACTION_APPWIDGET_DELETED).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, gone))
        until { off { GlanceBook.load(c, shop) } == null }
        assertNull(off { WidgetPlaces.of(c, gone) })
        assertNotNull(off { GlanceBook.load(c, home) })
    }

    @Test
    fun whileTheAppHasTheCoreItSaysItCouldnt() {
        // (`live` is set: the app is open.)
        assertFalse(off { ReminderActions.widgets(c) })
    }

    /** The frame with its first rows, as the launcher puts them together. */
    private fun picture(widget: Int, name: String) {
        val v = drawn(widget)
        val list = v.findViewById<View>(R.id.widget_list)
        val box = list.parent as ViewGroup
        val rows = LinearLayout(c).apply { orientation = LinearLayout.VERTICAL }
        val f = factory(widget)
        for (i in 0 until f.count) rows.addView(f.getViewAt(i).apply(c, rows))
        box.addView(rows)
        // A ListView hides it once it has rows; here nothing does.
        v.findViewById<View>(R.id.widget_empty).visibility = View.GONE
        val dp = c.resources.displayMetrics.density
        val page = FrameLayout(c).apply { addView(v, FrameLayout.LayoutParams((300 * dp).toInt(), (330 * dp).toInt())) }
        Robolectric.buildActivity(Activity::class.java).setup().get().setContentView(page)
        v.captureRoboImage("screenshots/$name.png")
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun looksLight() = picture(placed(shop, groceries(more = 3)), "widget-list-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi", fontScale = 1.5f)
    fun looksDarkAndLarge() = picture(placed(shop, groceries(more = 3)), "widget-list-dark-large")
}
