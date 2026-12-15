package com.ensydo.app

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.work.Configuration
import androidx.work.ListenableWorker
import androidx.work.Worker
import androidx.work.WorkerFactory
import androidx.work.WorkerParameters
import androidx.work.testing.SynchronousExecutor
import androidx.work.testing.WorkManagerTestInitHelper
import com.ensydo.shared.Vault
import org.json.JSONObject
import org.junit.Before

/**
 * Robolectric tests with the app's context; Store.enqueue schedules work, so WorkManager is set up.
 * Its work runs on the test thread, so every worker is a no-op: the real BackgroundWork would wait
 * 90 s for a WebView that never starts here (the main looper is paused), per enqueue.
 */
abstract class AppTest {

    protected val c: Context get() = ApplicationProvider.getApplicationContext()

    @Before
    fun setUpApp() {
        // Robolectric has no AndroidKeyStore: Vault seals with a software key here.
        Vault.testKey = testVaultKey()
        val config = Configuration.Builder()
            .setExecutor(SynchronousExecutor())
            .setWorkerFactory(NoWork)
            .build()
        WorkManagerTestInitHelper.initializeTestWorkManager(c, config)
    }

    companion object {
        fun testVaultKey(): javax.crypto.SecretKey =
            javax.crypto.KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
    }

    private object NoWork : WorkerFactory() {
        override fun createWorker(appContext: Context, workerClassName: String, workerParameters: WorkerParameters): ListenableWorker =
            object : Worker(appContext, workerParameters) {
                override fun doWork() = Result.success()
            }
    }

    /** Writes a snapshot as the web code would (apps/web src/lib/native/snapshot.ts). */
    protected fun snapshot(vararg fields: Pair<String, Any>) {
        val s = JSONObject()
        for ((k, v) in fields) s.put(k, v)
        Store.setSnapshot(c, s.toString())
    }

    protected fun queued(): List<JSONObject> {
        val q = Store.queue(c)
        return (0 until q.length()).map { q.getJSONObject(it) }
    }
}
