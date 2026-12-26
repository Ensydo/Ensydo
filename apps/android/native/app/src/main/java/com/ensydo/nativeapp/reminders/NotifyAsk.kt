package com.ensydo.nativeapp.reminders

import android.Manifest
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.OffMain
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.PressBox
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.tokens.Radii
import com.ensydo.shared.Alarms
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Whether reminders can show on this phone, and turning them on the Android way: its prompt while
 * it still asks (Android 13 on), else its notification settings. Read off the main thread (they're
 * calls into the system).
 */
object NotifyAsk {
    private const val PREFS = "ensydo-notify"
    private const val ASKED = "asked"

    /** Turned off in the app itself: only the Capacitor app could, and its choice came along (movein/OldSettings). */
    private const val OFF = "off"

    /** Reminders were turned off on this phone in the old app: none shows until they're turned on. */
    fun off(c: Context): Boolean = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(OFF, false)

    /** Ends [off], and arms the next reminder; whether they can show now (false when they weren't [off]). */
    fun backOn(c: Context): Boolean {
        OffMain.check("NotifyAsk.backOn")
        if (!off(c)) return false
        c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(OFF).commit()
        Notices.arm(c)
        return allowed(c)
    }

    /** They aren't [off], Android lets the app post notifications, and neither reminders' channel (tasks', routines') is turned off. */
    fun allowed(c: Context): Boolean {
        OffMain.check("NotifyAsk.allowed")
        val nm = c.getSystemService(NotificationManager::class.java)
        return runCatching { !off(c) && nm.areNotificationsEnabled() && !channelOff(c) }.getOrDefault(false)
    }

    /** The app may post, but a reminders' channel (or its group) was turned off in the system's settings. */
    fun channelOff(c: Context): Boolean = offChannel(c) != null

    /** The first reminders' channel that's off (the tasks', then the routines'), or blocked with its group (28 on); null: none. */
    fun offChannel(c: Context): String? {
        if (Build.VERSION.SDK_INT < 26) return null
        val nm = c.getSystemService(NotificationManager::class.java)
        return listOf(Alarms.CHANNEL, Alarms.ROUTINES_CHANNEL).firstOrNull { isOff(nm, it) }
    }

    /** What's posted on [channel] shows, whether or not the other reminders' channel is off. */
    fun shows(c: Context, channel: String): Boolean {
        OffMain.check("NotifyAsk.shows")
        val nm = c.getSystemService(NotificationManager::class.java)
        return runCatching { !off(c) && nm.areNotificationsEnabled() && (Build.VERSION.SDK_INT < 26 || !isOff(nm, channel)) }.getOrDefault(false)
    }

    private fun isOff(nm: NotificationManager, id: String): Boolean {
        val ch = nm.getNotificationChannel(id) ?: return false
        return ch.importance == NotificationManager.IMPORTANCE_NONE ||
            Build.VERSION.SDK_INT >= 28 && ch.group != null && nm.getNotificationChannelGroup(ch.group)?.isBlocked == true
    }

    /** The permission isn't given yet (Android 13 on): turning them on starts with Android's prompt. */
    fun needsPermission(c: Context): Boolean =
        Build.VERSION.SDK_INT >= 33 && c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED

    /** The app explained and asked once (or was told "Skip"): it doesn't ask by itself again. */
    fun asked(c: Context): Boolean = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(ASKED, false)

    fun markAsked(c: Context) {
        c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(ASKED, true).apply()
    }

    /** The system's notification settings: the reminders' channel's when it's the one turned off. */
    fun settings(c: Context): Intent {
        val off = offChannel(c)
        val i = if (Build.VERSION.SDK_INT >= 26 && off != null) {
            Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_CHANNEL_ID, off)
        } else {
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
        }
        return i.putExtra(Settings.EXTRA_APP_PACKAGE, c.packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
}

/**
 * Turns notifications on: only the old app's switch was off ([NotifyAsk.off]), then that's all; else Android's prompt while the permission isn't given, else its settings
 * page. A refusal for good shows no prompt (Android's "would explain" is false before and after
 * it): its settings page is where they're allowed then; a refusal in the prompt itself is the
 * user's answer. [onDone] after either, to read them again.
 */
@Composable
fun rememberTurnOnNotifications(onDone: () -> Unit): () -> Unit {
    val context = LocalContext.current
    val activity = LocalActivity.current
    val scope = rememberCoroutineScope()
    val explains = suspend {
        activity?.let { a -> withContext(Dispatchers.IO) { a.shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS) } } ?: false
    }
    val settingsPage = suspend {
        val i = withContext(Dispatchers.IO) { NotifyAsk.settings(context) }
        runCatching { context.startActivity(i) }
    }
    var explainedBefore by remember { mutableStateOf(false) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        onDone()
        if (!granted) scope.launch { if (!explainedBefore && !explains()) settingsPage() }
    }
    return {
        scope.launch {
            val (on, needs) = withContext(Dispatchers.IO) {
                NotifyAsk.markAsked(context)
                NotifyAsk.backOn(context) to NotifyAsk.needsPermission(context)
            }
            if (on) {
                onDone()
            } else if (needs) {
                explainedBefore = explains()
                ask.launch(Manifest.permission.POST_NOTIFICATIONS)
            } else {
                settingsPage()
            }
        }
    }
}

/**
 * Under a task's reminders while they can't show here (`ReminderPanel.svelte`): "Notifications
 * are off on this device. Turn on". Read off the main thread, and again when the app comes back
 * (from the prompt or the system's settings).
 */
// @feature:reminders.notifications
@Composable
fun NotificationsOffNote(modifier: Modifier = Modifier) {
    val context = LocalContext.current
    var allowed by remember { mutableStateOf<Boolean?>(null) }
    val scope = rememberCoroutineScope()
    val read: () -> Unit = { scope.launch { allowed = withContext(Dispatchers.IO) { NotifyAsk.allowed(context) } } }
    LifecycleResumeEffect(Unit) {
        read()
        onPauseOrDispose { }
    }
    val turnOn = rememberTurnOnNotifications(read)
    if (allowed == false) NotificationsOff(turnOn, modifier)
}

/** "Notifications are off on this device." and its Turn on. */
@Composable
fun NotificationsOff(onTurnOn: () -> Unit, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    Row(
        modifier.testTag("reminders-notifications-off"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Txt(stringResource(R.string.notifications_off), Type.meta, c.mutedForeground, Modifier.weight(1f, fill = false), maxLines = 3)
        PressBox(onClick = onTurnOn, modifier = Modifier.testTag("reminders-notifications-on"), shape = RoundedCornerShape(Radii.radiusSm)) {
            Txt(
                stringResource(R.string.turn_on),
                Type.meta.copy(textDecoration = TextDecoration.Underline),
                c.foreground,
                Modifier.padding(horizontal = 4.dp, vertical = 6.dp),
            )
        }
    }
}

/**
 * Asking for notifications in context, once (Android's way, with the reason first): the first time
 * the phone has a reminder to fire ([hasAlarms]) and may not show it, "Turn on reminders: Due
 * tasks reach you, even with Ensydo closed." with Allow notifications, which goes on to Android's
 * prompt, or Skip. Either way it isn't asked by itself again; Settings and a task's reminders
 * still turn them on.
 */
// @feature:reminders.notifications
@Composable
fun NotifyExplain(hasAlarms: StateFlow<Boolean>) {
    val context = LocalContext.current
    var show by remember { mutableStateOf(false) }
    LaunchedEffect(hasAlarms) {
        hasAlarms.first { it }
        show = withContext(Dispatchers.IO) { NotifyAsk.needsPermission(context) && !NotifyAsk.asked(context) }
    }
    val turnOn = rememberTurnOnNotifications {}
    val scope = rememberCoroutineScope()
    if (show) {
        NotifyExplainDialog(
            onAllow = {
                show = false
                turnOn()
            },
            onSkip = {
                show = false
                scope.launch(Dispatchers.IO) { NotifyAsk.markAsked(context) }
            },
        )
    }
}

@Composable
fun NotifyExplainDialog(onAllow: () -> Unit, onSkip: () -> Unit) {
    AlertDialog(
        onDismissRequest = onSkip,
        title = { Text(stringResource(R.string.start_step_reminders)) },
        text = { Text(stringResource(R.string.start_step_reminders_desc)) },
        confirmButton = {
            TextButton(onAllow, Modifier.testTag("notify-explain-allow")) { Text(stringResource(R.string.start_step_reminders_go)) }
        },
        dismissButton = {
            TextButton(onSkip, Modifier.testTag("notify-explain-skip")) { Text(stringResource(R.string.start_skip)) }
        },
        // A window of its own: the root's testTagsAsResourceId doesn't reach it.
        modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("notify-explain"),
    )
}
