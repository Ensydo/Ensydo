package com.ensydo.nativeapp.core

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.Phase
import com.ensydo.shared.Vault
import java.io.File
import javax.crypto.spec.SecretKeySpec
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** A cold start's work waits for nothing on the main thread, which is busy building the first screen (MAUZHD3D). */
@RunWith(RobolectricTestRunner::class)
class ColdStartTest {
    private val app: Application = ApplicationProvider.getApplicationContext()

    @Before
    fun signedIn() {
        Vault.testKey = SecretKeySpec(ByteArray(32) { 7 }, "AES")
        DeviceKeys(app).localProfile()
        // Kept already, as on every start but the first (making one needs the Rust library, which isn't here).
        File(app.noBackupFilesDir, "device/storage-key").writeText(Vault.seal("kept"))
        StartMarks.clear()
    }

    @After
    fun noKey() {
        Vault.testKey = null
    }

    @Test
    fun theStoreOpensWhileTheMainThreadIsBusy() {
        val vm = AppViewModel(app)
        // Nothing posted to the main thread runs in here (Robolectric's looper is paused): this test holds it.
        val end = System.currentTimeMillis() + 20_000
        while (!StartMarks.reached("key")) {
            check(System.currentTimeMillis() < end) { "the store wasn't opened: the start waits for the main thread" }
            Thread.sleep(10)
        }
        assertEquals(Phase.Starting, vm.states.value.phase)
    }
}
