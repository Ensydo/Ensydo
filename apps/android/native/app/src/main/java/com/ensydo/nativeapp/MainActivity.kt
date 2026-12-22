package com.ensydo.nativeapp

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import android.view.KeyEvent
import android.view.View
import android.view.ViewTreeObserver
import android.os.Bundle
import android.os.Process
import android.os.StrictMode
import android.os.SystemClock
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.withFrameNanos
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.settings.LocalSynced
import com.ensydo.nativeapp.screens.settings.SettingsModel
import com.ensydo.nativeapp.screens.settings.SettingsViewModel
import com.ensydo.nativeapp.ui.EnsydoApp
import com.ensydo.nativeapp.ui.Appearance
import com.ensydo.nativeapp.ui.AppearanceStore
import com.ensydo.nativeapp.ui.DevState
import com.ensydo.nativeapp.ui.DevStore
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalDev
import com.ensydo.nativeapp.ui.Icons
import com.ensydo.nativeapp.ui.isDark
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        // The start splash (Theme.Ensydo.Starting): the cube on the app's background, then the
        // app's theme; it goes as the first frame draws (holdFirstFrame).
        installSplashScreen()
        if (BuildConfig.DEBUG) strictMode()
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        // This device's look (Settings › Appearance), read off the main thread while the activity
        // starts. The first frame waits for it (a few ms), so a dark choice never flashes light.
        val appearance = AppearanceStore.of(this)
        appearance.load()
        // And its developer switches: a switched look is there from the first frame.
        val developer = DevStore.of(this)
        developer.load()
        holdFirstFrame()
        // Lucide's whole set, read off the main thread now, so a list's icon the app doesn't bundle draws at once.
        lifecycleScope.launch { Icons.lucide(applicationContext) }
        // A link that opened the app; not again when the activity is only made anew (a rotation).
        if (savedInstanceState == null) openLink(intent)
        // Settings › Language starts the activity again in the new language: the screens follow.
        ViewModelProvider(this)[AppViewModel::class.java].languageShown()
        setContent {
            val vm = viewModel<AppViewModel>()
            // The synced settings, as the core publishes them: the page colours go into this
            // device's copies, which the theme applies (and the next start's first frame has).
            val synced = viewModel { SettingsViewModel(vm.screens) }
            val settings = (synced.state.collectAsState().value as? ScreenState.Ready)?.model
            LaunchedEffect(settings?.lightBackground, settings?.darkBackground) {
                if (settings != null) appearance.followPages(settings.lightBackground, settings.darkBackground)
            }
            val loaded = appearance.state.collectAsState().value
            val dev = developer.state.collectAsState().value
            if (loaded != null && dev != null) SideEffect { lookApplied = true }
            val look = loaded ?: Appearance()
            // The system bars' icons follow the picked theme, not only the system's night mode.
            val dark = isDark(look.theme)
            LaunchedEffect(dark) {
                enableEdgeToEdge(
                    SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT) { dark },
                    // The scrims enableEdgeToEdge() draws behind three-button navigation by default.
                    SystemBarStyle.auto(Color.argb(0xe6, 0xff, 0xff, 0xff), Color.argb(0x80, 0x1b, 0x1b, 0x1b)) { dark },
                )
            }
            // Around the theme: its row words follow the synced time and date formats.
            CompositionLocalProvider(LocalSynced provides (settings ?: SettingsModel()), LocalDev provides (dev ?: DevState())) {
                EnsydoTheme(look) {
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
                    // Signed in: reminders need the permission to show (Android 13 on); asked once per start
                    // until it's given or refused for good (Android stops asking then).
                    LaunchedEffect(Unit) {
                        vm.states.first { it.phase == Phase.Ready }
                        askForNotifications()
                    }
                    EnsydoApp(vm)
                }
            }
        }
    }

    /** Set once the content has been composed with this device's look. */
    @Volatile
    private var lookApplied = false

    private fun holdFirstFrame() {
        val content = findViewById<View>(android.R.id.content)
        content.viewTreeObserver.addOnPreDrawListener(object : ViewTreeObserver.OnPreDrawListener {
            override fun onPreDraw(): Boolean {
                if (!lookApplied) return false
                content.viewTreeObserver.removeOnPreDrawListener(this)
                return true
            }
        })
    }

    // A link while the app is open (singleTask).
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        openLink(intent)
    }

    /** A VIEW intent's link goes to the view model, which reads it off the main thread. */
    private fun openLink(intent: Intent?) {
        // Reopened from Recents, Android hands over the link that first opened the app again: not a new one.
        val fresh = intent?.takeIf { it.action == Intent.ACTION_VIEW && it.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0 }
        val url = fresh?.dataString ?: return
        ViewModelProvider(this)[AppViewModel::class.java].openLink(url)
    }

    // M on a hardware keyboard that no field typed (the web's shortcut): Move to.
    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
        if (keyCode == KeyEvent.KEYCODE_M && event.hasNoModifiers() && event.repeatCount == 0) {
            ViewModelProvider(this)[AppViewModel::class.java].moveKey.tryEmit(Unit)
            return true
        }
        return super.onKeyDown(keyCode, event)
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

    private fun askForNotifications() {
        if (Build.VERSION.SDK_INT < 33) return
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return
        requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), NOTIFICATIONS)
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
        /** The notification permission's request code. */
        const val NOTIFICATIONS = 1
        /** Once per process: a rotation or a new activity doesn't report again. */
        @Volatile
        var reported = false
    }
}
