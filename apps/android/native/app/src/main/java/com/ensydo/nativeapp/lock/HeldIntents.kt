package com.ensydo.nativeapp.lock

import android.content.Intent
import androidx.lifecycle.ViewModel

/** What the app was asked for while locked (a tapped notice, a link, a shortcut), in order; it stays when only the activity is made anew. */
internal class HeldIntents : ViewModel() {
    /** [started]: the app started with it. */
    class Held(val intent: Intent, val started: Boolean) {
        /** Whether it may go into the activity's saved state: a link with a query or a fragment may carry a code or a key. */
        val writable: Boolean
            get() = intent.data?.let { it.isHierarchical && it.encodedQuery == null && it.encodedFragment == null } ?: true
    }

    val all = ArrayList<Held>()

    /** This process has read the saved state already. */
    var known = false
}
