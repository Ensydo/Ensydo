package com.ensydo.nativeapp.core

import android.app.Application
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.shared.Vault
import java.io.File
import javax.crypto.spec.SecretKeySpec
import org.junit.After
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** A share before the first log-in may make the Keystore key only when nothing was ever sealed with one (6fipfXoV). */
// @feature:capture.share-target
@RunWith(RobolectricTestRunner::class)
class NothingSealedTest {
    private val app = ApplicationProvider.getApplicationContext<Application>()
    private val keys = DeviceKeys(app)

    @Before
    fun key() {
        Vault.testKey = SecretKeySpec(ByteArray(32) { 7 }, "AES")
    }

    @After
    fun noKey() {
        Vault.testKey = null
    }

    private fun with(f: File, text: String): Boolean {
        f.parentFile!!.mkdirs()
        f.writeText(text)
        return keys.nothingSealed().also { f.delete() }
    }

    @Test
    fun onlyAPhoneWithNothingSealedMayMakeAKey() {
        assertTrue("a new installation", keys.nothingSealed())
        app.getSharedPreferences("looks", Context.MODE_PRIVATE).edit().putString("theme", "dark").commit()
        assertTrue("plain settings", keys.nothingSealed())
        val sealed = Vault.seal("x")
        val here = app.noBackupFilesDir
        // Signed in (or it can't be opened now), a store without its key, one put aside, an earlier share.
        assertFalse(with(File(here, "device/session"), sealed))
        assertFalse(with(File(here, "device/storage-key"), sealed))
        assertFalse(with(File(here, "device/local-move"), sealed))
        assertFalse(with(File(here, AppViewModel.DB), "SQLite format 3"))
        assertFalse(with(File(here, "aside/1/storage-key"), sealed))
        assertFalse(with(File(here, "kept-shares/a/share"), sealed))
        assertFalse(with(File(app.filesDir, "native/snapshot.json"), sealed))
        assertTrue(keys.nothingSealed())
        app.getSharedPreferences("typed", Context.MODE_PRIVATE).edit().putString("a", "[\"$sealed\"]").commit()
        assertFalse("in the preferences", keys.nothingSealed())
    }
}
