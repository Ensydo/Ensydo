package com.ensydo.app

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.lock.AppLock
import com.ensydo.nativeapp.lock.AppShade
import com.ensydo.nativeapp.lock.CoverLook
import com.ensydo.nativeapp.lock.LockGate
import com.ensydo.nativeapp.lock.LockHost
import com.ensydo.nativeapp.reminders.ReminderActions
import com.ensydo.nativeapp.screens.bar.BarChoice
import com.ensydo.nativeapp.screens.bar.BarHeading
import com.ensydo.nativeapp.screens.bar.BarRow
import com.ensydo.nativeapp.screens.bar.ChoiceKind
import com.ensydo.nativeapp.ui.Appearance
import com.ensydo.nativeapp.ui.AppearanceStore
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LegacyLanguage
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.PlaceRows
import com.ensydo.nativeapp.ui.SheetHead
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.isDark
import com.ensydo.nativeapp.widget.GlanceBook
import com.ensydo.nativeapp.widget.GlanceChoices
import com.ensydo.nativeapp.widget.GlancePlace
import com.ensydo.nativeapp.widget.WidgetPlaces
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Which list a list widget is of ([ListWidget]): asked by the launcher as it's placed (left without
 * a choice, it isn't placed) and from its Reconfigure, or by a tap on one whose list is gone. The
 * Inbox, Today and Upcoming, then the lists as Browse has them. With the app closed, what the
 * chosen one shows is worked out before the page goes, so the widget is never seen empty.
 *
 * It names every list, so the app's lock covers it as it covers the app, also when the widgets show
 * their tasks: nothing is read or drawn before it's open ([LockHost]).
 */
// @feature:capture.list-widget @feature:settings.app-lock
class ListWidgetSetup : ComponentActivity() {
    private lateinit var lock: AppLock
    private val lockHost = LockHost(this, ::opened, leave = ::finish) { drawn }

    /** Draws the page into the window; null once it does. */
    private var compose: (() -> Unit)? = null

    /** The page is drawn in this phone's look: the lock's cover may go. */
    private var drawn = false

    override fun attachBaseContext(newBase: Context) {
        super.attachBaseContext(LegacyLanguage.wrap(newBase))
    }

    override fun onCreate(state: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(state)
        val widget = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
        val result = Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widget)
        setResult(Activity.RESULT_CANCELED, result)
        if (widget == AppWidgetManager.INVALID_APPWIDGET_ID) return finish()
        lock = AppLock.of(this)
        // Not the way back from a photo, which the app gives some time for: the launcher asked.
        if (state == null) lock.newIntent()
        lock.came(this)
        val c = applicationContext
        val appearance = AppearanceStore.of(this)
        appearance.load()
        lifecycleScope.launch(Dispatchers.IO) { lock.load() }
        val root = ComposeView(this)
        val shade = AppShade(this).also { it.addView(root) }
        setContentView(shade)
        compose = { root.setContent {
            val look = appearance.state.collectAsState().value ?: return@setContent
            // The system bars' icons follow the app's theme, not only the system's.
            val dark = isDark(look.theme)
            LaunchedEffect(dark) { bars(dark) }
            SideEffect { drawn = true }
            var page by remember { mutableStateOf<SetupPage>(SetupPage.Loading) }
            // (Kept over a turn of the phone: the choice is on its way.)
            var chosen by rememberSaveable { mutableStateOf<String?>(null) }
            val picked = GlancePlace.of(chosen)
            val kept by GlanceBook.choicesKept.collectAsState()
            LaunchedEffect(kept) { page = withContext(Dispatchers.IO) { read(c, widget) } }
            LaunchedEffect(Unit) {
                // The lists as they are now, should the app be closed; again while there are none
                // to choose from yet, as long as the page is seen.
                repeatOnLifecycle(Lifecycle.State.STARTED) {
                    while (true) {
                        val done = work(c)
                        page = withContext(Dispatchers.IO) { read(c, widget) }
                        if (done || (page as? SetupPage.Ready)?.choices != null) break
                        delay(RETRY_MS)
                    }
                }
            }
            LaunchedEffect(picked) {
                val place = picked ?: return@LaunchedEffect
                withContext(Dispatchers.IO) {
                    WidgetPlaces.put(c, widget, place)
                }
                setResult(Activity.RESULT_OK, result)
                // Shown at once if it can be; else the app or the next sync works it out.
                var tries = 0
                while (withContext(Dispatchers.IO) { GlanceBook.load(c, place) } == null && !work(c) && ++tries < TRIES) delay(RETRY_MS)
                withContext(Dispatchers.IO) { TodayWidget.update(c) }
                finish()
            }
            Setup(look, page, picked) { if (chosen == null) chosen = it.text }
        } }
        lockHost.attach(lock, shade, LockGate(lifecycle), CoverLook(appearance.state) { dark, _ -> bars(dark) })
    }

    private fun opened() {
        compose?.let {
            compose = null
            it()
        }
    }

    private fun bars(dark: Boolean) {
        val clear = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT) { dark }
        enableEdgeToEdge(clear, clear)
    }

    override fun onStart() {
        lock.came(this)
        lockHost.started()
        super.onStart()
    }

    override fun onResume() {
        super.onResume()
        lock.resumed()
        lockHost.resumed()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        lockHost.focusChanged(hasFocus)
    }

    override fun onStop() {
        // (Turned or in another look it's made anew, and never left.)
        if (!isChangingConfigurations) lock.left(this)
        lockHost.stopped()
        super.onStop()
    }

    private fun read(c: Context, widget: Int): SetupPage {
        if (GlanceBook.signedIn(c) == null) return SetupPage.SignedOut
        return SetupPage.Ready(GlanceBook.choices(c), WidgetPlaces.of(c, widget))
    }

    private suspend fun work(c: Context): Boolean = withContext(Dispatchers.IO) { runCatching { ReminderActions.widgets(c) }.getOrDefault(false) }

    companion object {
        /** Between two tries while the app or another action has the core. */
        private const val RETRY_MS = 1_000L
        private const val TRIES = 3

        /** Opens it for [widget], from a tap on it. */
        internal fun intent(c: Context, widget: Int): Intent = Intent(c, ListWidgetSetup::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widget)
    }
}

internal sealed interface SetupPage {
    data object Loading : SetupPage
    data object SignedOut : SetupPage

    /** The lists there are (null: still being worked out; the other places are there already), and the widget's place [now]. */
    data class Ready(val choices: GlanceChoices?, val now: GlancePlace?) : SetupPage
}

@Composable
internal fun Setup(look: Appearance, page: SetupPage, picked: GlancePlace?, onPick: (GlancePlace) -> Unit) = EnsydoTheme(look) {
    val c = LocalColors.current
    Column(Modifier.fillMaxSize().background(c.background).safeDrawingPadding().testTag("widget-setup")) {
        Box(Modifier.padding(top = 12.dp)) { SheetHead(stringResource(R.string.widget_choose)) }
        when (page) {
            SetupPage.Loading -> Said(stringResource(R.string.loading))
            SetupPage.SignedOut -> Said(stringResource(R.string.open_to_log_in))
            is SetupPage.Ready -> {
                val ui = remember { Chrome() }
                val rows = remember(page.choices) { rows(page.choices) }
                val now = (picked ?: page.now)?.let { p -> rows.firstNotNullOfOrNull { r -> r.choice?.takeIf { it.place() == p } } }
                Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 8.dp)) {
                    Txt(stringResource(R.string.widget_choose_seen), Type.label, c.mutedForeground, Modifier.padding(start = 12.dp, end = 12.dp, bottom = 12.dp), maxLines = 3)
                    PlaceRows(rows, ui, now) { value -> rows.firstNotNullOfOrNull { r -> r.choice?.takeIf { it.value == value } }?.let { onPick(it.place()) } }
                    if (page.choices == null) Txt(stringResource(R.string.loading), Type.label, c.mutedForeground, Modifier.padding(12.dp))
                }
            }
        }
    }
}

@Composable
private fun Said(text: String) = Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
    Txt(text, Type.body, LocalColors.current.mutedForeground)
}

/** The Inbox, Today and Upcoming, then the lists, under their areas when there's more than one. */
private fun rows(choices: GlanceChoices?): List<BarRow> = listOf(
    BarRow(BarChoice("inbox", ChoiceKind.Inbox), null, "views", 0),
    BarRow(BarChoice("today", ChoiceKind.View), null, "views", 0),
    BarRow(BarChoice("upcoming", ChoiceKind.View), null, "views", 0),
) + choices?.areas.orEmpty().filter { it.lists.isNotEmpty() }.flatMapIndexed { n, area ->
    // An area is a group of its own; without headings all are one.
    val group = if (choices?.headings == true) "area-$n" else "lists"
    val head = if (choices?.headings == true) listOf(BarRow(null, BarHeading(area.name, area.shared), group, 0)) else emptyList()
    head + area.lists.map { BarRow(BarChoice(it.id, ChoiceKind.List, it.name, it.icon, it.color), null, group, 0) }
}

private fun BarChoice.place(): GlancePlace = when (value) {
    "inbox" -> GlancePlace(GlancePlace.Kind.Inbox)
    "today" -> GlancePlace(GlancePlace.Kind.Today)
    "upcoming" -> GlancePlace(GlancePlace.Kind.Upcoming)
    else -> GlancePlace(GlancePlace.Kind.List, value)
}
