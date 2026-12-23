package com.ensydo.nativeapp.ui

import android.view.View
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsAnimationCompat
import androidx.core.view.WindowInsetsCompat

/**
 * A phone on its side has its three buttons, and often its camera, at the left or right: the whole
 * app stands clear of them (they covered ⋯, + and a card's ✓). [content] is the activity's content
 * view: what's in it measures from its own edge, so no screen has to know. Upright, nothing changes.
 */
fun keepClearOfSides(content: View) {
    fun sides(insets: WindowInsetsCompat): Insets =
        insets.getInsets(WindowInsetsCompat.Type.navigationBars() or WindowInsetsCompat.Type.displayCutout())
            .let { Insets.of(it.left, 0, it.right, 0) }

    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
        val room = sides(insets)
        view.setPadding(room.left, 0, room.right, 0)
        // (What's inside has no room left to leave at its sides.)
        insets.inset(room)
    }
    // While the keyboard moves, the insets go to the views inside without the listener above.
    ViewCompat.setWindowInsetsAnimationCallback(
        content,
        object : WindowInsetsAnimationCompat.Callback(DISPATCH_MODE_CONTINUE_ON_SUBTREE) {
            override fun onProgress(insets: WindowInsetsCompat, running: MutableList<WindowInsetsAnimationCompat>) = insets.inset(sides(insets))
        },
    )
}
