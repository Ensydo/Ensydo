package com.ensydo.nativeapp

import android.os.Bundle
import android.os.Process
import android.os.StrictMode
import android.os.SystemClock
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.withFrameNanos
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.ui.EnsydoApp
import com.ensydo.nativeapp.ui.EnsydoTheme
import kotlinx.coroutines.flow.first

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        if (BuildConfig.DEBUG) strictMode()
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        setContent {
            EnsydoTheme {
                val vm = viewModel<AppViewModel>()
                // A developer's switch (AppViewModel.DEV_WRITES); the view model keeps it, off the main thread.
                LaunchedEffect(Unit) {
                    if (intent.hasExtra(AppViewModel.DEV_WRITES)) {
                        vm.setDevWrites(intent.getBooleanExtra(AppViewModel.DEV_WRITES, false))
                    }
                }
                // The cold-start report: the open list is on screen as stored, and a frame has drawn it.
                LaunchedEffect(Unit) {
                    if (reported) return@LaunchedEffect
                    vm.states.first { it.listPainted }
                    withFrameNanos { }
                    if (!reported) {
                        reported = true
                        reportFullyDrawn()
                        Log.i("EnsydoStart", "listPainted ${SystemClock.uptimeMillis() - Process.getStartUptimeMillis()} ms")
                    }
                }
                EnsydoApp(vm)
            }
        }
    }

    /** The main thread only draws: a debug build dies on disk or network work there ([com.ensydo.nativeapp.core.OffMain]). */
    private fun strictMode() {
        StrictMode.setThreadPolicy(
            StrictMode.ThreadPolicy.Builder()
                .detectDiskReads().detectDiskWrites().detectNetwork().detectCustomSlowCalls()
                .penaltyLog().penaltyDeath().build(),
        )
        StrictMode.setVmPolicy(
            StrictMode.VmPolicy.Builder().detectLeakedClosableObjects().detectLeakedSqlLiteObjects().penaltyLog().build(),
        )
    }

    private companion object {
        /** Once per process: a rotation or a new activity doesn't report again. */
        @Volatile
        var reported = false
    }
}
