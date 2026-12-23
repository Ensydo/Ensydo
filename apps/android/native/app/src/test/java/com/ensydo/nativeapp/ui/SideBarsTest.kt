package com.ensydo.nativeapp.ui

import android.app.Activity
import android.view.View
import android.widget.FrameLayout
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsCompat.Type
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** On its side the app stands clear of the system's buttons and the camera (K5EMCfye). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class SideBarsTest {
    private val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val content = FrameLayout(activity).also { activity.setContentView(it) }
    private var inside: WindowInsetsCompat? = null

    private fun given(bars: Insets, camera: Insets) {
        val child = View(activity).also { content.addView(it) }
        ViewCompat.setOnApplyWindowInsetsListener(child) { _, i -> i.also { inside = it } }
        keepClearOfSides(content)
        val all = WindowInsetsCompat.Builder()
            .setInsets(Type.statusBars(), Insets.of(0, 24, 0, 0))
            .setInsets(Type.navigationBars(), bars)
            .setInsets(Type.displayCutout(), camera)
            .build()
        ViewCompat.dispatchApplyWindowInsets(content, all)
    }

    @Test
    fun on_its_side_the_app_starts_after_the_camera_and_ends_before_the_buttons() {
        given(bars = Insets.of(0, 0, 48, 0), camera = Insets.of(30, 0, 0, 0))
        assertEquals(listOf(30, 0, 48, 0), listOf(content.paddingLeft, content.paddingTop, content.paddingRight, content.paddingBottom))
        assertEquals("no room is left twice", Insets.of(0, 24, 0, 0), inside!!.getInsets(Type.statusBars() or Type.navigationBars()))
    }

    @Test
    fun upright_nothing_changes() {
        given(bars = Insets.of(0, 0, 0, 48), camera = Insets.of(0, 24, 0, 0))
        assertEquals(listOf(0, 0, 0, 0), listOf(content.paddingLeft, content.paddingTop, content.paddingRight, content.paddingBottom))
        assertEquals(48, inside!!.getInsets(Type.navigationBars()).bottom)
    }
}
