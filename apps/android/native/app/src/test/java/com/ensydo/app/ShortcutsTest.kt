package com.ensydo.app

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.XmlResourceParser
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.R
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

/**
 * The launcher's long-press shortcuts (app/shortcuts.xml). Their icons are white glyphs on a
 * circle; when the circle borrowed the launcher icon's background and that turned white with the
 * new icon, every shortcut showed an empty white circle (KM7wwr8N); when their glyphs were
 * inset by a fixed 30dp, a launcher that draws them small (Niagara) showed a dot (Dyqh4fsH). Drawn for
 * real here.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ShortcutsTest {

    private val c: Context get() = ApplicationProvider.getApplicationContext()

    private data class Shortcut(val id: String, val icon: Int, val label: Int)

    private fun shortcuts(): List<Shortcut> {
        val ns = "http://schemas.android.com/apk/res/android"
        val out = mutableListOf<Shortcut>()
        val p = c.resources.getXml(R.xml.shortcuts)
        while (p.next() != XmlResourceParser.END_DOCUMENT) {
            if (p.eventType == XmlResourceParser.START_TAG && p.name == "shortcut") {
                out += Shortcut(
                    p.getAttributeValue(ns, "shortcutId"),
                    p.getAttributeResourceValue(ns, "icon", 0),
                    p.getAttributeResourceValue(ns, "shortcutShortLabel", 0),
                )
            }
        }
        return out
    }

    private fun luminance(c: Int): Double {
        fun ch(v: Int) = (v / 255.0).let { if (it <= 0.03928) it / 12.92 else ((it + 0.055) / 1.055).pow(2.4) }
        return 0.2126 * ch(Color.red(c)) + 0.7152 * ch(Color.green(c)) + 0.0722 * ch(Color.blue(c))
    }

    private fun contrast(a: Int, b: Int): Double {
        val la = luminance(a); val lb = luminance(b)
        return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)
    }

    // @feature:capture.launcher-shortcuts
    @Test
    fun everyShortcutHasAnIconWhoseGlyphShows() {
        val all = shortcuts()
        assertEquals(listOf("new-task", "speak-task", "add-to-inbox", "today"), all.map { it.id })
        for (s in all) {
            assertNotEquals("${s.id}: no icon", 0, s.icon)
            val d = c.getDrawable(s.icon)!!
            // (Big enough that a launcher mask scales the glyph to whole opaque pixels, not only anti-aliasing.)
            val size = (192 * c.resources.displayMetrics.density).toInt()
            val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
            d.setBounds(0, 0, size, size)
            d.draw(Canvas(bmp))
            val px = IntArray(size * size).also { bmp.getPixels(it, 0, size, 0, 0, size, size) }
            val opaque = px.filter { Color.alpha(it) == 255 }
            assertTrue("${s.id}: nothing drawn", opaque.size > size * size / 2)
            // The circle is the commonest colour; the glyph must stand out from it.
            val circle = opaque.groupingBy { it }.eachCount().maxBy { it.value }.key
            val glyph = opaque.count { contrast(it, circle) >= 2.5 }
            assertTrue("${s.id}: glyph doesn't show on its circle (${glyph} px)", glyph > size * size / 50)
            // And the circle itself shows on a light launcher menu.
            assertTrue("${s.id}: circle blends into a white menu", contrast(circle, Color.WHITE) >= 2.0)
        }
    }

    /** The glyph's width (pixels standing out from the circle) as a share of the icon, drawn at [dp]. */
    private fun glyphShare(icon: Int, dp: Int): Double {
        val size = (dp * c.resources.displayMetrics.density).toInt()
        val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        c.getDrawable(icon)!!.apply { setBounds(0, 0, size, size) }.draw(Canvas(bmp))
        val px = IntArray(size * size).also { bmp.getPixels(it, 0, size, 0, 0, size, size) }
        val circle = px.filter { Color.alpha(it) == 255 }.groupingBy { it }.eachCount().maxBy { it.value }.key
        val cols = (0 until size).filter { x ->
            (0 until size).any { y -> px[y * size + x].let { Color.alpha(it) == 255 && contrast(it, circle) >= 1.5 } }
        }
        return if (cols.isEmpty()) 0.0 else (cols.last() - cols.first() + 1).toDouble() / size
    }

    @Test
    @Config(qualifiers = "xxhdpi")
    fun theGlyphKeepsItsShareOfTheIconAtEverySize() {
        // From a small shortcut list (Niagara's, ~24 dp) to a pinned home-screen shortcut.
        for (s in shortcuts()) {
            val shares = listOf(24, 48, 96).map { glyphShare(s.icon, it) }
            for (share in shares) assertTrue("${s.id}: glyph is $shares of the icon", share in 0.3..0.7)
            assertTrue("${s.id}: glyph share changes with size: $shares", shares.max() - shares.min() <= 0.1)
        }
    }

    @Test
    fun everyShortcutHasALabelInEnglishAndGerman() {
        val de = c.createConfigurationContext(
            android.content.res.Configuration(c.resources.configuration).apply { setLocale(java.util.Locale.GERMAN) },
        )
        for (s in shortcuts()) {
            assertNotEquals("${s.id}: no label", 0, s.label)
            val en = c.getString(s.label)
            assertTrue(s.id, en.isNotBlank())
            assertNotEquals("${s.id}: not translated", en, de.getString(s.label))
        }
    }

    /** Every one opens an exported component of this very build; a wrong package or class shows "App isn't installed". */
    // @feature:capture.launcher-shortcuts
    @Test
    fun everyShortcutOpensThisApp() {
        val ns = "http://schemas.android.com/apk/res/android"
        val p = c.resources.getXml(R.xml.shortcuts)
        val classes = mutableListOf<String>()
        while (p.next() != XmlResourceParser.END_DOCUMENT) {
            if (p.eventType != XmlResourceParser.START_TAG || p.name != "intent") continue
            assertEquals(c.packageName, p.getAttributeValue(ns, "targetPackage"))
            val cls = p.getAttributeValue(ns, "targetClass")
            assertTrue(cls, c.packageManager.getActivityInfo(ComponentName(c.packageName, cls), 0).exported)
            classes += cls
        }
        // The Capacitor app's names in its build: what people pinned to a home screen opens these.
        val add = "com.ensydo.app.QuickAddActivity"
        assertEquals(listOf(add, add, launcher, launcher), classes)
    }

    /** The launcher's component: built as com.ensydo.app the Capacitor app's, which the icon on the home screen names. */
    private val launcher = "${c.packageName}.MainActivity"

    /** It has the shortcuts: a launcher reads them there only. */
    // @feature:capture.launcher-shortcuts
    @Test
    fun theLauncherEntryKeepsItsName() {
        val main = c.packageManager.getLaunchIntentForPackage(c.packageName)!!.component!!
        assertEquals(launcher, main.className)
        val info = c.packageManager.getActivityInfo(main, PackageManager.GET_META_DATA)
        assertEquals(R.xml.shortcuts, info.metaData.getInt("android.app.shortcuts"))
    }

    /** One icon in the launcher: the update's alias takes the activity's place there, it doesn't add a second. */
    @Test
    fun theAppIsInTheLauncherOnce() {
        val entries = c.packageManager.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setPackage(c.packageName), 0)
        assertEquals(listOf(launcher), entries.map { it.activityInfo.name })
    }

    /** The update keeps the Capacitor app's name; beside it, the two can be told apart. */
    @Test
    fun theAppHasItsNameInTheLauncher() {
        val pm = c.packageManager
        val name = if (c.packageName == "com.ensydo.app") "Ensydo" else "Ensydo Native"
        assertEquals(name, pm.getApplicationLabel(pm.getApplicationInfo(c.packageName, 0)).toString())
        assertEquals(name, pm.getActivityInfo(pm.getLaunchIntentForPackage(c.packageName)!!.component!!, 0).loadLabel(pm).toString())
    }

    @Test
    fun theAppIconResolves() {
        val icon = c.packageManager.getApplicationInfo(c.packageName, 0).icon
        assertNotEquals(0, icon)
        assertTrue(c.getDrawable(icon)!!.intrinsicWidth > 0)
    }
}
