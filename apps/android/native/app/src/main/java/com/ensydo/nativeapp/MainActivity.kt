package com.ensydo.nativeapp

import android.content.Context
import android.content.Intent
import android.content.IntentSender
import android.content.res.Configuration
import android.graphics.Color
import android.view.ActionMode
import android.view.KeyEvent
import android.view.KeyboardShortcutGroup
import android.view.Menu
import android.view.View
import android.view.ViewTreeObserver
import android.os.Bundle
import android.os.StrictMode
import android.os.SystemClock
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.viewModels
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.remember
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.graphics.toArgb
import androidx.core.graphics.drawable.toDrawable
import androidx.core.os.BundleCompat
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.LocalDensity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.app.QuickAddActivity
import com.ensydo.nativeapp.screens.onboarding.LostSaid
import com.ensydo.nativeapp.capture.OldIntents
import com.ensydo.nativeapp.capture.QuickAddAsk
import com.ensydo.nativeapp.capture.SharedIn
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.core.PasskeyHost
import com.ensydo.nativeapp.feedback.Crashes
import com.ensydo.nativeapp.lock.AppLock
import com.ensydo.nativeapp.lock.AppShade
import com.ensydo.nativeapp.lock.CoverLook
import com.ensydo.nativeapp.lock.HeldIntents
import com.ensydo.nativeapp.lock.LocalLockControl
import com.ensydo.nativeapp.lock.LockGate
import com.ensydo.nativeapp.lock.LockHost
import com.ensydo.nativeapp.movein.CopyPicker
import com.ensydo.nativeapp.movein.Copying
import com.ensydo.nativeapp.movein.MoveInActions
import com.ensydo.nativeapp.movein.MoveInScreen
import com.ensydo.nativeapp.movein.MoveInViewModel
import com.ensydo.nativeapp.movein.Moved
import com.ensydo.nativeapp.movein.Mover
import com.ensydo.nativeapp.movein.OldCopy
import com.ensydo.nativeapp.movein.StuckAlert
import com.ensydo.nativeapp.reminders.NotifyExplain
import com.ensydo.nativeapp.reminders.SyncWork
import com.ensydo.nativeapp.reminders.TapSeen
import com.ensydo.nativeapp.push.Wake
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.store.AppUpdate
import com.ensydo.nativeapp.store.Review
import com.ensydo.nativeapp.screens.routines.RoutineEditing
import com.ensydo.nativeapp.screens.routines.RoutineGiven
import com.ensydo.nativeapp.screens.settings.LocalSynced
import com.ensydo.nativeapp.screens.settings.SettingsModel
import com.ensydo.nativeapp.screens.settings.SettingsViewModel
import com.ensydo.nativeapp.ui.AskedReportSheet
import com.ensydo.nativeapp.ui.EnsydoApp
import com.ensydo.nativeapp.ui.TextMenu
import com.ensydo.nativeapp.ui.shownServer
import com.ensydo.nativeapp.ui.Appearance
import com.ensydo.nativeapp.ui.AppearanceStore
import com.ensydo.nativeapp.ui.DevState
import com.ensydo.nativeapp.ui.DevStore
import com.ensydo.nativeapp.ui.DevSwitches
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalDev
import com.ensydo.nativeapp.ui.AppMotionScale
import com.ensydo.nativeapp.ui.dates.LocalMakeRoutine
import com.ensydo.nativeapp.ui.SecretWindow
import com.ensydo.nativeapp.ui.TextScaleContext
import com.ensydo.nativeapp.ui.LegacyLanguage
import com.ensydo.nativeapp.ui.isDark
import com.ensydo.nativeapp.ui.KeyMap
import com.ensydo.nativeapp.ui.KeyRouter
import com.ensydo.nativeapp.ui.LocalKeyRouter
import com.ensydo.nativeapp.core.ColdStart
import com.ensydo.nativeapp.core.StartMarks
import com.ensydo.nativeapp.ui.keepClearOfSides
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class MainActivity : ComponentActivity() {
    // @feature:attachments.camera-scan
    /** The attach button's other apps, registered as the activity is made, so their results come back to a new one too. */
    private val launchers = AttachLaunchers(this) { ViewModelProvider(this)[AppViewModel::class.java].attachments }

    // @feature:settings.app-lock
    /** The app's lock, and its cover over this window; not while the old app's data moves ([moving]). */
    private lateinit var lock: AppLock
    private val lockHost = LockHost(this, ::opened) { lookApplied }

    // Before Android 13, Settings › Language's choice is the app's own: the activity is made in it.
    override fun attachBaseContext(newBase: Context) {
        super.attachBaseContext(LegacyLanguage.wrap(newBase))
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        LegacyLanguage.turned()
        super.onConfigurationChanged(newConfig)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        StartMarks.mark("activity")
        // The first start after the update from the Capacitor app: its data moves first (movein/).
        // Before anything asks who is signed in; one file's check, before strict mode is on.
        moving = !MoveGate.settled(this) || MoveGate.untold(this)
        if (moving) {
            installSplashScreen()
            enableEdgeToEdge()
            super.onCreate(savedInstanceState)
            moveIn()
            return
        }
        // Made anew after the move: the intent that started the app is still to be taken.
        @Suppress("NAME_SHADOWING")
        val savedInstanceState = savedInstanceState?.takeUnless { it.getBoolean(MOVING) }
        // The core's library and the session, beside everything the main thread does from here on.
        ColdStart.begin(this)
        // Whether the app is locked, before anything of it is drawn or an intent is followed: one file's check too.
        lock = AppLock.of(this)
        lock.came(this)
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
        lifecycleScope.launch(Dispatchers.IO) { lock.load() }
        holdFirstFrame()
        // What started the app; not again when the activity is only made anew (a rotation), unless it still waits for the lock.
        val waits = savedInstanceState?.let(::heldIn)
        if (savedInstanceState == null || waits == true) take(intent, started = true)
        waiting.known = true
        // A crash ends the process: noted, and told of once at the next start (the crash card).
        Crashes.install(this)
        if (savedInstanceState == null) lifecycleScope.launch(Dispatchers.IO) { Crashes.check(applicationContext) }
        askForReviews()
        askWhoseQuickAdds()
        // A log-out whose old data couldn't be deleted yet (the phone went off).
        if (savedInstanceState == null) lifecycleScope.launch(Dispatchers.IO) { OldCopy.ifAsked(applicationContext) }
        // Compose's own animations (the stock sheets, menus, switches) follow Settings › Animations
        // as well as the system's scale.
        val motionScale = AppMotionScale()
        val gate = LockGate(lifecycle)
        AppMotionScale.install(window.decorView, gate.lifecycle, lifecycleScope, motionScale)
        lifecycleScope.launch { appearance.state.collect { motionScale.follow(it?.animations) } }
        // Settings › Language starts the activity again in the new language: the screens follow.
        LegacyLanguage.shown(this)
        ViewModelProvider(this)[AppViewModel::class.java].languageShown()
        // Settings › Text size on top of the system's font scale, for every window the app opens:
        // the app is drawn into this view.
        val textScale = TextScaleContext(this)
        val root = ComposeView(textScale)
        val shade = AppShade(this).also { it.addView(root) }
        setContentView(shade)
        keepClearOfSides(findViewById(android.R.id.content))
        // Not before it's unlocked: until then what a saved state and other apps' results bring is kept for it.
        compose = { root.setContent {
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
            // Sync in the background (a1jkqT0O, sN06fpU9): the job is set while the switch is on and
            // an account is signed in, taken away when it's off, signed out or a local profile.
            val backgroundSync = dev?.isOn(DevSwitches.BackgroundSync)
            LaunchedEffect(backgroundSync) {
                val on = backgroundSync ?: return@LaunchedEffect
                val app = applicationContext
                // Its wakes (reminders.push-choice): registered when it's turned on, let go when off.
                withContext(Dispatchers.IO) { runCatching { Wake.switched(app) { DeviceKeys(app).session() } } }
                // Only when signed in or out (not every state change); nothing while the start reads.
                SyncWork.follow(app, on, vm.states)
            }
            val look = loaded ?: Appearance()
            // A new text size reaches the content's context; the frame waits for the density it makes.
            val density = LocalDensity.current
            SideEffect {
                if (textScale.set(look.textSize.scale)) {
                    root.dispatchConfigurationChanged(textScale.resources.configuration)
                } else if (loaded != null && dev != null && density.fontScale > 0f) {
                    lookApplied = true
                }
            }
            // The system bars' icons follow the picked theme, not only the system's night mode.
            val dark = isDark(look.theme)
            LaunchedEffect(dark) {
                bars(dark)
            }
            // A task's Repeat page opens the routine editor filled in.
            val makeRoutine = remember(vm) { { given: RoutineGiven -> vm.routineEditor.open(RoutineEditing.New(given = given)) } }
            // Around the theme: its row words follow the synced time and date formats.
            CompositionLocalProvider(
                LocalSynced provides (settings ?: SettingsModel()),
                LocalDev provides (dev ?: DevState()),
                LocalMakeRoutine provides makeRoutine,
                LocalAttachLaunchers provides launchers,
                LocalLockControl provides lockHost.control,
                com.ensydo.nativeapp.ui.LocalAudio provides vm.audio,
                LocalKeyRouter provides keys,
            ) {
                EnsydoTheme(look, scaleText = false) {
                    // What shows beside the app on a phone on its side (keepClearOfSides).
                    val page = LocalColors.current.background.toArgb()
                    LaunchedEffect(page) { window.setBackgroundDrawable(page.toDrawable()) }
                    // The cold-start report: the open list is on screen as stored, and a frame has drawn it.
                    LaunchedEffect(Unit) {
                        if (reported) return@LaunchedEffect
                        vm.states.first { it.listPainted }
                        withFrameNanos { }
                        if (!reported) {
                            reported = true
                            reportFullyDrawn()
                            Log.i("EnsydoStart", "listPainted ${StartMarks.now()} ms")
                            Log.i("EnsydoStart", "steps ${StartMarks.report()}")
                        }
                    }
                    // Reminders need the permission to show (Android 13 on): asked once, with why first,
                    // when the phone first has one to fire.
                    NotifyExplain(vm.hasAlarms)
                    // @feature:app.move-in
                    // The old app's data waited for this log-in: a start of its own moves it, with nothing of this one's open.
                    val oldDataNext = vm.oldDataNext.collectAsState().value
                    LaunchedEffect(oldDataNext) {
                        if (oldDataNext) {
                            startActivity(Intent(this@MainActivity, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
                        }
                    }
                    EnsydoApp(vm)
                    StuckAlert()
                    LostSaid(vm.lost.state.collectAsState().value.said, vm.lost::heard)
                }
            }
        } }
        lockHost.attach(lock, shade, gate, CoverLook(appearance.state, ::dress))
    }

    /** Draws the app into the window; null once it does. */
    private var compose: (() -> Unit)? = null

    private val waiting: HeldIntents by viewModels()
    private val held get() = waiting.all

    /** Unlocked: what waited for it goes on. */
    private fun opened() {
        val waited = held.toList()
        held.clear()
        for (h in waited) follow(h.intent, h.started)
        compose?.let {
            compose = null
            it()
        }
    }

    /** The system bars' icons for a [dark] or light page. */
    private fun bars(dark: Boolean) = enableEdgeToEdge(
        SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT) { dark },
        // The scrims enableEdgeToEdge() draws behind three-button navigation by default.
        SystemBarStyle.auto(Color.argb(0xe6, 0xff, 0xff, 0xff), Color.argb(0x80, 0x1b, 0x1b, 0x1b)) { dark },
    )

    /** The window's own part of the look, for the lock's cover. */
    private fun dress(dark: Boolean, page: Int) {
        bars(dark)
        window.setBackgroundDrawable(page.toDrawable())
    }

    // @feature:app.move-in
    /** This start only moves the Capacitor app's data; the activity is made anew once it's here. */
    private var moving = false

    private fun moveIn() {
        val vm = ViewModelProvider(this)[MoveInViewModel::class.java]
        setContent {
            val ended = vm.ended.collectAsState().value
            LaunchedEffect(ended) { if (ended is Moved.Done && !ended.toSay) recreate() }
            val progress = Mover.progress.collectAsState()
            val copying = vm.copying.collectAsState().value
            CopyPicker(vm, copying)
            // A recovery key is typed or shown there: kept out of screenshots and the recent apps.
            val secret = copying is Copying.Key || ended is Moved.Locked && (ended.way == Moved.Way.RecoveryKey || ended.way == Moved.Way.Passphrase)
            SideEffect { SecretWindow.set(window, "move-in", secret) }
            val on = remember {
                MoveInActions(
                    onContinue = { vm.goOn(::recreate) },
                    onLogIn = { vm.logIn(it, ::recreate) },
                    onUnlock = vm::unlock,
                    onMoveRest = vm::moveTheRest,
                    onWithout = { vm.goOnWithout(it, ::recreate) },
                    onTryAgain = vm::tryAgain,
                    onSaveCopy = vm::saveCopy,
                    onCopyKey = vm::keyTyped,
                    onCopyCancel = vm::cancelCopy,
                    onReport = vm::report,
                )
            }
            val report = vm.report.collectAsState().value
            EnsydoTheme {
                MoveInScreen(ended, { progress.value }, on, copying)
                // No settings here: nothing to turn off.
                AskedReportSheet(report != null, report, shownServer(vm.reportServer), vm::sendReport, vm::reportAnswered, onNever = null)
            }
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        if (moving) outState.putBoolean(MOVING, true)
        if (held.isEmpty()) return
        // A link with a code in it isn't written down. Android keeps the one that started the app itself.
        outState.putBoolean(LINK_WAITS, held.any { it.started && !it.writable })
        val rest = held.filter { it.writable }
        outState.putParcelableArrayList(HELD, ArrayList(rest.map { it.intent }))
        outState.putBooleanArray(HELD_STARTED, rest.map { it.started }.toBooleanArray())
    }

    /** Takes back what waited for the lock as the activity went; whether the link that started the app does too. */
    private fun heldIn(state: Bundle): Boolean {
        // (Only the activity was made anew, a rotation: all of it is still here.)
        if (waiting.known) return false
        val started = state.getBooleanArray(HELD_STARTED) ?: BooleanArray(0)
        BundleCompat.getParcelableArrayList(state, HELD, Intent::class.java)?.forEachIndexed { i, it -> held += HeldIntents.Held(it, started.getOrElse(i) { false }) }
        return state.getBoolean(LINK_WAITS)
    }

    /** Set once the content has been composed with this device's look. */
    @Volatile
    private var lookApplied = false

    private fun holdFirstFrame() {
        val content = findViewById<View>(android.R.id.content)
        content.viewTreeObserver.addOnPreDrawListener(object : ViewTreeObserver.OnPreDrawListener {
            override fun onPreDraw(): Boolean {
                if (!lookApplied && !lockHost.coverDrawn) return false
                content.viewTreeObserver.removeOnPreDrawListener(this)
                StartMarks.mark("frame")
                return true
            }
        })
    }

    // A link while the app is open (singleTask).
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        // Taken when the app itself starts.
        if (moving) return setIntent(intent)
        // (Before onStart on some versions of Android: whether it's locked is known first.)
        lock.newIntent()
        lock.came(this)
        lockHost.follow()
        take(intent)
    }

    /** What [intent] brings: a share is kept at once, whatever else it asks for waits while the app is locked. */
    private fun take(intent: Intent?, started: Boolean = false) {
        if (intent == null || takeShare(intent)) return
        if (lock.locked.value) held += HeldIntents.Held(intent, started) else follow(intent, started)
    }

    private fun follow(intent: Intent, started: Boolean) {
        takeSeen(intent)
        openLink(intent, started)
        takeOld(intent, started)
    }

    /** A notification was tapped: what it told of is seen ([TapSeen]), so other devices drop theirs. */
    // @feature:reminders.notifications @feature:updates.shared-notices
    private fun takeSeen(intent: Intent?) {
        TapSeen.take(intent, System.currentTimeMillis())?.let(ViewModelProvider(this)[AppViewModel::class.java]::noticeSeen)
    }

    /** The launcher's shortcuts (Add to Inbox, Today) and quick add's Open in the app, asked as the Capacitor app's were. */
    // @feature:capture.launcher-shortcuts @feature:capture.quick-add-over-apps
    private fun takeOld(intent: Intent?, started: Boolean = false) {
        val vm = ViewModelProvider(this)[AppViewModel::class.java]
        when (val asked = OldIntents.take(intent)) {
            is OldIntents.Link -> vm.openLink(asked.url, fresh = started)
            // @feature:capture.list-widget
            is OldIntents.OpenList -> vm.openList(asked.id, fresh = started)
            is OldIntents.NewTask -> vm.quickAddAsk.value = QuickAddAsk(asked.text, asked.place)
            null -> Unit
        }
    }

    /** Text, a link or files shared from another app: an Inbox task of them (the core's), its card opened. */
    // @feature:capture.share-target
    private fun takeShare(intent: Intent?): Boolean {
        val shared = SharedIn.read(intent, packageName, System.currentTimeMillis()) ?: return false
        ViewModelProvider(this)[AppViewModel::class.java].shareTarget.take(shared)
        return true
    }

    /**
     * A VIEW intent's link goes to the view model, which reads it off the main thread; [started]: the
     * app started with it (a link to a view then takes the stack's place, so back leaves the app).
     */
    private fun openLink(intent: Intent?, started: Boolean = false) {
        // Reopened from Recents, Android hands over the link that first opened the app again: not a new one.
        val fresh = intent?.takeIf { it.action == Intent.ACTION_VIEW && it.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0 }
        val url = fresh?.dataString ?: return
        ViewModelProvider(this)[AppViewModel::class.java].openLink(url, fresh = started)
        // Taken: the activity's own intent no longer holds it (a sign-in's one-time code among them).
        if (fresh === this.intent) setIntent(Intent(fresh).setData(null))
    }

    /** The hardware keyboard's shortcuts (ui/Keys.kt): the keys nothing on screen took (a field types its own). */
    // @feature:keys.global
    private val keys = KeyRouter()

    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean =
        !(::lock.isInitialized && lock.locked.value) && keys.onKeyDown(event) || super.onKeyDown(keyCode, event)

    // The system's list of this app's keyboard shortcuts (Meta+/ or the keyboard's help key).
    // @feature:keys.shortcuts-dialog
    override fun onProvideKeyboardShortcuts(data: MutableList<KeyboardShortcutGroup>, menu: Menu?, deviceId: Int) {
        super.onProvideKeyboardShortcuts(data, menu, deviceId)
        data.addAll(KeyMap.systemGroups(this))
    }

    // The app on screen or off it: the sync poll polls only while it's on (the web's visibility).
    override fun onStart() {
        if (!moving) {
            // Before anything goes on drawing.
            lock.came(this)
            lockHost.started()
        }
        super.onStart()
        if (moving) return
        // Passkeys' system sheet shows over this activity while it's started.
        PasskeyHost.attach(this)
        ViewModelProvider(this)[AppViewModel::class.java].shown(true)
        lookForUpdate()
    }

    override fun onResume() {
        super.onResume()
        if (moving) return
        lock.resumed()
        lockHost.resumed()
    }

    override fun onActionModeStarted(mode: ActionMode) {
        super.onActionModeStarted(mode)
        TextMenu.started(mode)
    }

    override fun onActionModeFinished(mode: ActionMode) {
        super.onActionModeFinished(mode)
        TextMenu.finished(mode)
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (!moving) lockHost.focusChanged(hasFocus)
    }

    /** Every camera, picker and scanner is started by here, the ones Compose's launchers ask for too: the lock gives their way back some time. */
    @Deprecated("The activity result launchers call it")
    override fun startActivityForResult(intent: Intent, requestCode: Int, options: Bundle?) =
        forResult(requestCode) { @Suppress("DEPRECATION") super.startActivityForResult(intent, requestCode, options) }

    @Deprecated("The activity result launchers call it")
    override fun startIntentSenderForResult(intent: IntentSender, requestCode: Int, fillInIntent: Intent?, flagsMask: Int, flagsValues: Int, extraFlags: Int, options: Bundle?) =
        forResult(requestCode) { @Suppress("DEPRECATION") super.startIntentSenderForResult(intent, requestCode, fillInIntent, flagsMask, flagsValues, extraFlags, options) }

    /** (A plain start, for no result, comes by with -1.) */
    private fun forResult(code: Int, start: () -> Unit) {
        val lets = code >= 0 && ::lock.isInitialized && !lockHost.startsPage
        if (lets) lock.leavesForResult()
        var started = false
        try {
            start()
            started = true
        } finally {
            if (lets && !started) lock.staysAfterAll()
        }
    }

    /** Asks Google Play for its review card at the moment the view model says ([ReviewPrompt]), unless something is being typed. */
    private fun askForReviews() {
        val vm = ViewModelProvider(this)[AppViewModel::class.java]
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.RESUMED) {
                lock.locked.collectLatest { locked -> if (!locked) vm.reviewMoments.collect {
                    val typing = ViewCompat.getRootWindowInsets(window.decorView)?.isVisible(WindowInsetsCompat.Type.ime()) == true
                    if (typing || !hasWindowFocus()) return@collect
                    vm.reviewAsked()
                    // (Play's client asks the package manager.)
                    withContext(Dispatchers.IO) { Review.ask(this@MainActivity) {} }
                } }
            }
        }
    }

    /** What was typed into quick add during the move and nothing says whose it is: its card asks, one after the other. */
    private fun askWhoseQuickAdds() {
        val vm = ViewModelProvider(this)[AppViewModel::class.java]
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.RESUMED) {
                lock.locked.collectLatest { locked -> if (!locked) vm.quickAddOffers.collect { startActivity(QuickAddActivity.offer(this@MainActivity, it)) } }
            }
        }
    }

    /** A newer version of the app, looked for at a start and as the app comes back; not as the activity is only made anew. */
    // @feature:platform.update
    private fun lookForUpdate() {
        val left = leftAt
        val away = left?.let { SystemClock.elapsedRealtime() - it }
        if (looked && away == null) return
        looking?.cancel()
        looking = lifecycleScope.launch {
            // (Google Play's own page would come up over the lock's cover.)
            lock.awaitOpen()
            ViewModelProvider(this@MainActivity)[AppViewModel::class.java].lookForUpdate(away) { AppUpdate.startPlay(this@MainActivity) }
            // Only now: an activity made anew meanwhile (a rotation) ends this and looks itself.
            looked = true
            if (leftAt == left) leftAt = null
        }
    }

    private var looking: Job? = null

    override fun onStop() {
        if (!moving) {
            if (!isChangingConfigurations) lock.left(this)
            lockHost.stopped()
            ViewModelProvider(this)[AppViewModel::class.java].shown(false)
            PasskeyHost.detach(this)
            if (!isChangingConfigurations) leftAt = SystemClock.elapsedRealtime()
        }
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
        const val MOVING = "moving"
        const val HELD = "held"
        const val HELD_STARTED = "held-started"
        const val LINK_WAITS = "link-waits"

        /** Once per process: a rotation or a new activity doesn't report again. */
        @Volatile
        var reported = false

        /** This run of the app looked for a newer version. */
        var looked = false

        /** When the app left the screen ([SystemClock.elapsedRealtime]); null while it's on, or was only made anew. */
        var leftAt: Long? = null
    }
}
