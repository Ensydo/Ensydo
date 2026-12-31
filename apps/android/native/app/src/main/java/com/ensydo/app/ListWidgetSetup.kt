package com.ensydo.app

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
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
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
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
import kotlinx.coroutines.withContext

/**
 * Which list a list widget is of ([ListWidget]): asked by the launcher as it's placed (left without
 * a choice, it isn't placed) and from its Reconfigure, or by a tap on one whose list is gone. The
 * Inbox, Today and Upcoming, then the lists as Browse has them. With the app closed, what the
 * chosen one shows is worked out before the page goes, so the widget is never seen empty.
 */
// @feature:capture.list-widget
class ListWidgetSetup : ComponentActivity() {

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
        val c = applicationContext
        val appearance = AppearanceStore.of(this)
        appearance.load()
        setContent {
            val look = appearance.state.collectAsState().value ?: return@setContent
            // The system bars' icons follow the app's theme, not only the system's.
            val dark = isDark(look.theme)
            LaunchedEffect(dark) {
                val clear = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT) { dark }
                enableEdgeToEdge(clear, clear)
            }
            var page by remember { mutableStateOf<SetupPage>(SetupPage.Loading) }
            var picked by remember { mutableStateOf<GlancePlace?>(null) }
            val kept by GlanceBook.choicesKept.collectAsState()
            LaunchedEffect(kept) { page = withContext(Dispatchers.IO) { read(c, widget) } }
            LaunchedEffect(Unit) {
                // The lists as they are now, should the app be closed.
                withContext(Dispatchers.IO) { runCatching { ReminderActions.widgets(c) } }
                page = withContext(Dispatchers.IO) { read(c, widget) }
            }
            LaunchedEffect(picked) {
                val place = picked ?: return@LaunchedEffect
                withContext(Dispatchers.IO) {
                    WidgetPlaces.put(c, widget, place)
                    if (GlanceBook.load(c, place) == null) runCatching { ReminderActions.widgets(c) }
                    TodayWidget.update(c)
                }
                setResult(Activity.RESULT_OK, result)
                finish()
            }
            Setup(look, page, picked) { if (picked == null) picked = it }
        }
    }

    private fun read(c: Context, widget: Int): SetupPage {
        if (GlanceBook.signedIn(c) == null) return SetupPage.SignedOut
        val choices = GlanceBook.choices(c) ?: return SetupPage.Loading
        return SetupPage.Ready(choices, WidgetPlaces.of(c, widget))
    }

    companion object {
        /** Opens it for [widget], from a tap on it. */
        internal fun intent(c: Context, widget: Int): Intent = Intent(c, ListWidgetSetup::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widget)
    }
}

internal sealed interface SetupPage {
    data object Loading : SetupPage
    data object SignedOut : SetupPage

    /** The lists there are, and the widget's place [now]. */
    data class Ready(val choices: GlanceChoices, val now: GlancePlace?) : SetupPage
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
private fun rows(choices: GlanceChoices): List<BarRow> = listOf(
    BarRow(BarChoice("inbox", ChoiceKind.Inbox), null, "views", 0),
    BarRow(BarChoice("today", ChoiceKind.View), null, "views", 0),
    BarRow(BarChoice("upcoming", ChoiceKind.View), null, "views", 0),
) + choices.areas.filter { it.lists.isNotEmpty() }.flatMapIndexed { n, area ->
    // An area is a group of its own; without headings all are one.
    val group = if (choices.headings) "area-$n" else "lists"
    val head = if (choices.headings) listOf(BarRow(null, BarHeading(area.name, area.shared), group, 0)) else emptyList()
    head + area.lists.map { BarRow(BarChoice(it.id, ChoiceKind.List, it.name, it.icon, it.color), null, group, 0) }
}

private fun BarChoice.place(): GlancePlace = when (value) {
    "inbox" -> GlancePlace(GlancePlace.Kind.Inbox)
    "today" -> GlancePlace(GlancePlace.Kind.Today)
    "upcoming" -> GlancePlace(GlancePlace.Kind.Upcoming)
    else -> GlancePlace(GlancePlace.Kind.List, value)
}
