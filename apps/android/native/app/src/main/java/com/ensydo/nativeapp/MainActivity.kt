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
import androidx.lifecycle.ViewModelProvider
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

    // The app on screen or off it: the sync poll polls only while it's on (the web's visibility).
    override fun onStart() {
        super.onStart()
        ViewModelProvider(this)[AppViewModel::class.java].shown(true)
    }

    override fun onStop() {
        ViewModelProvider(this)[AppViewModel::class.java].shown(false)
        super.onStop()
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
