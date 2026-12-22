package com.ensydo.nativeapp

import android.app.Activity
import android.app.Application
import android.content.ComponentName
import android.content.Intent
import android.net.Uri
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.core.TakenFiles
import java.io.File
import java.nio.file.Files
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/**
 * The camera's photo reaches the task it was taken for when the activity is made anew while the
 * camera app is in front (F5Jo95EE): the launchers are the activity's, registered in its making,
 * so the new activity takes the result, and the record on disk names the task.
 */
// @feature:attachments.camera-scan
@RunWith(RobolectricTestRunner::class)
class AttachLaunchersTest {
    /** An activity that registers the launchers as MainActivity does, as it's made. */
    class Host : ComponentActivity() {
        val launchers = AttachLaunchers(this) { actions }
    }

    private val sent = mutableListOf<JSONObject>()
    private val dir = File(Files.createTempDirectory("transfers").toFile(), "taken")

    @Before
    fun setUp() {
        val app = ApplicationProvider.getApplicationContext<Application>()
        shadowOf(app.packageManager).addActivityIfNotPresent(ComponentName(app, Host::class.java))
        actions = AttachActions(
            app.contentResolver,
            FilesHub(),
            CoroutineScope(Dispatchers.Unconfined),
            TakenFiles(dir),
            { f -> Uri.fromFile(f) },
            io = Dispatchers.Unconfined,
        ) { e -> sent += e(); true }
    }

    @Test
    fun thePhotoReachesItsTaskAfterTheActivityIsMadeAnew() {
        val scenario = ActivityScenario.launch(Host::class.java)
        var code = -1
        var photo: File? = null
        scenario.onActivity { a ->
            a.launchers.taking("task-7").takePhoto()
            shadowOf(Looper.getMainLooper()).idle()
            val started = shadowOf(a).nextStartedActivityForResult
            code = started.requestCode
            @Suppress("DEPRECATION")
            photo = File(started.intent.getParcelableExtra<Uri>(android.provider.MediaStore.EXTRA_OUTPUT)!!.path!!)
        }
        // The camera app writes the photo while the activity is made anew (a rotation, a theme change).
        photo!!.writeText("jpeg")
        scenario.recreate()
        assertEquals(emptyList<JSONObject>(), sent)
        scenario.onActivity { a -> a.activityResultRegistry.dispatchResult(code, Activity.RESULT_OK, Intent()) }
        val attach = sent.single()
        assertEquals("task-7", attach.getString("item"))
        assertEquals(Uri.fromFile(photo).toString(), attach.getString("source"))
        scenario.close()
    }

    companion object {
        lateinit var actions: AttachActions
    }
}
