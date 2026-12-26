package com.ensydo.nativeapp.nav

import android.content.ComponentName
import android.content.pm.ActivityInfo
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.lifecycle.ViewModelProvider
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.MainActivity
import com.ensydo.nativeapp.reminders.Notices
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ActivityController

/** The back stack outlives the activity: a rotation, and Android ending the process (tT2Znrcs). */
// @feature:views.url-links
@RunWith(RobolectricTestRunner::class)
class NavKeptTest {
    private val views = listOf(Route.Today, Route.Area("a1"), Route.List("garden"), Route.Tag("home"))

    private fun vm(c: ActivityController<ComponentActivity>) = ViewModelProvider(c.get())[AppViewModel::class.java]

    private fun opened(): ActivityController<ComponentActivity> = Robolectric.buildActivity(ComponentActivity::class.java).create().also {
        vm(it).nav.start(views.first())
        for (r in views.drop(1)) vm(it).nav.go(r)
    }

    @Test
    fun aRotationKeepsIt() {
        val c = opened()
        val before = vm(c)
        c.recreate()
        assertSame(before, vm(c))
        assertEquals(views, vm(c).nav.stack.value)
    }

    @Test
    fun itIsThereAgainAfterAndroidEndedTheProcess() {
        val c = opened()
        val before = vm(c)
        val kept = Bundle()
        c.saveInstanceState(kept)
        // Another process: nothing but the saved state is left.
        val again = Robolectric.buildActivity(ComponentActivity::class.java).create(kept)
        assertNotSame(before, vm(again))
        assertEquals(views, vm(again).nav.stack.value)
    }

    /** A half-typed comment or an open sheet is gone with the activity: turned, unfolded or split, it isn't made anew. */
    @Test
    fun anotherWindowDoesntMakeTheActivityAnew() {
        val app = RuntimeEnvironment.getApplication()
        val handled = app.packageManager.getActivityInfo(ComponentName(app, MainActivity::class.java), 0).configChanges
        val turned = ActivityInfo.CONFIG_ORIENTATION or ActivityInfo.CONFIG_SCREEN_SIZE or ActivityInfo.CONFIG_SMALLEST_SCREEN_SIZE or
            ActivityInfo.CONFIG_SCREEN_LAYOUT or ActivityInfo.CONFIG_DENSITY or ActivityInfo.CONFIG_UI_MODE
        val keyboard = ActivityInfo.CONFIG_KEYBOARD or ActivityInfo.CONFIG_KEYBOARD_HIDDEN or ActivityInfo.CONFIG_NAVIGATION
        assertEquals(turned or keyboard, handled and (turned or keyboard))
    }

    // @feature:reminders.notifications
    @Test
    fun aNotificationTappedShowsTheAppAsItWasLeft() {
        val tapped = shadowOf(Notices.open(RuntimeEnvironment.getApplication(), 1)).savedIntent
        assertEquals(MainActivity::class.java.name, tapped.component?.className)
        // Without a link there's nothing for MainActivity to open over the stack.
        assertNull(tapped.dataString)
    }
}
