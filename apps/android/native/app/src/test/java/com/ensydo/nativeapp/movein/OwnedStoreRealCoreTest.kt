package com.ensydo.nativeapp.movein

import android.app.Application
import android.os.Looper
import androidx.lifecycle.ViewModelStore
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.screens.RealCore
import com.ensydo.shared.Vault
import java.io.File
import javax.crypto.spec.SecretKeySpec
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import uniffi.ensydo_core_uniffi.MoveIn

/** An account's tasks moved here from the old app without its session: they wait for that account. */
@RunWith(RobolectricTestRunner::class)
class OwnedStoreRealCoreTest {
    private val app: Application = ApplicationProvider.getApplicationContext()

    @Before
    fun key() {
        Vault.testKey = SecretKeySpec(ByteArray(32) { 7 }, "AES")
    }

    @After
    fun done() {
        shadowOf(Looper.getMainLooper()).idle()
        Vault.testKey = null
    }

    private fun until(what: String, done: () -> Boolean) {
        val end = System.currentTimeMillis() + 20_000
        while (!done()) {
            check(System.currentTimeMillis() < end) { "never: $what" }
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(5)
        }
    }

    // @feature:app.move-in
    @Test
    fun getStartedNeverTakesAnotherAccountsTasks() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        runBlocking {
            withContext(Dispatchers.IO) {
                val db = File(app.noBackupFilesDir, AppViewModel.DB)
                MoveIn.open(db.path, DeviceKeys(app).storageKey(db), DeviceKeys.random32(), "u1").use { it.finish() }
            }
        }
        val screens = ViewModelStore()
        val vm = AppViewModel(app).also { screens.put("app", it) }
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        vm.getStarted()
        until("refused") { vm.states.value.signInError != null }
        val state = vm.states.value
        assertEquals("bound", state.signInError)
        assertEquals(Phase.SignedOut, state.phase)
        // Nothing of the profile stays: it would refuse the account's own log-in.
        assertFalse(state.keptLocal)
        assertNull(runBlocking(Dispatchers.IO) { DeviceKeys(app).session() })
        screens.clear()
    }
}
