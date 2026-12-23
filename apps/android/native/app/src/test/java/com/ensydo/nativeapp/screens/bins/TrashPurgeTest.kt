package com.ensydo.nativeapp.screens.bins

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The Trash's Delete forever and Leave (TrashView.svelte; the web's e2e `lists.spec.ts`): the
 * user's own list and a task they may edit are deleted for good, someone else's list is left, a
 * task in a list they only view has no Delete forever; what waits for its toast is gone at once.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class TrashPurgeTest {
    private val compose = createComposeRule()

    // Robolectric needs the activity the compose rule starts known to the package manager.
    private val activity = object : ExternalResource() {
        override fun before() {
            val app = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>()
            org.robolectric.Shadows.shadowOf(app.packageManager)
                .addActivityIfNotPresent(android.content.ComponentName(app, androidx.activity.ComponentActivity::class.java))
        }
    }

    @get:Rule
    val rules: RuleChain = RuleChain.outerRule(activity).around(compose)

    // @feature:history.trash
    @Test
    fun deletesForGoodOrLeavesAndHidesWhatWaits() {
        val sent = mutableListOf<Pair<String, String>>()
        var purging by mutableStateOf(emptySet<String>())
        compose.setContent {
            EnsydoTheme {
                BinContent(
                    Route.Trash,
                    ScreenState.Ready(sampleTrash),
                    remember { Chrome() },
                    rememberLazyListState(),
                    {},
                    {},
                    {},
                    purging,
                ) { kind, id ->
                    sent += kind to id
                    purging = purging + id
                }
            }
        }
        compose.onNodeWithTag("trash-note").assertIsDisplayed()
        compose.onNodeWithTag("purge-l3").performClick()
        compose.onNodeWithTag("leave-l4").performClick()
        compose.onNodeWithTag("purge-t1").performClick()
        compose.onNodeWithTag("purge-t2").assertDoesNotExist()
        assertEquals(listOf("listPurged" to "l3", "listLeft" to "l4", "taskPurged" to "t1"), sent)
        compose.onNodeWithTag("bin-list-l3").assertDoesNotExist()
        compose.onNodeWithTag("bin-task-t1").assertDoesNotExist()
        compose.onNodeWithTag("bin-task-t2").assertIsDisplayed()
    }
}
