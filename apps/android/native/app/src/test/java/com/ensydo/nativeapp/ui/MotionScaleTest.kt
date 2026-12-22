package com.ensydo.nativeapp.ui

import org.junit.Assert.assertEquals
import org.junit.Test

/** Settings › Animations reaches Compose's own animations (AppMotionScale). */
class MotionScaleTest {
    // @feature:settings.animations
    @Test
    fun automaticFollowsTheSystemsScaleAndOffStopsThem() {
        val scale = AppMotionScale()
        assertEquals(1f, scale.scaleFactor)
        scale.system = 0.5f
        assertEquals(0.5f, scale.scaleFactor)
        scale.follow(AnimationsChoice.Off)
        assertEquals(0f, scale.scaleFactor)
        scale.follow(AnimationsChoice.Auto)
        assertEquals(0.5f, scale.scaleFactor)
        // Remove animations: the system's 0.
        scale.system = 0f
        assertEquals(0f, scale.scaleFactor)
    }
}
