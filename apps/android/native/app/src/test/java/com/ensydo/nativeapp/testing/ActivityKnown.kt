package com.ensydo.nativeapp.testing

import android.app.Application
import android.content.ComponentName
import androidx.activity.ComponentActivity
import androidx.test.core.app.ApplicationProvider
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.rules.TestRule
import org.robolectric.Shadows.shadowOf

/** Robolectric needs the activity a compose rule starts known to the package manager. */
private class ActivityKnown : ExternalResource() {
    override fun before() {
        val app = ApplicationProvider.getApplicationContext<Application>()
        shadowOf(app.packageManager).addActivityIfNotPresent(ComponentName(app, ComponentActivity::class.java))
    }
}

/** [compose] in a test class that's no NotesComposeTest: its activity made known first. */
fun withActivity(compose: TestRule): RuleChain = RuleChain.outerRule(ActivityKnown()).around(compose)
