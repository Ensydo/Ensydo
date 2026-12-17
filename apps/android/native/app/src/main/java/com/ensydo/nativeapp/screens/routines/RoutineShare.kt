package com.ensydo.nativeapp.screens.routines

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.ScreenViewModel
import com.ensydo.nativeapp.ui.Choice
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.Mail
import com.ensydo.nativeapp.ui.lucide.UserPlus
import com.ensydo.nativeapp.ui.outlinedButtonColors
import com.ensydo.nativeapp.ui.tap
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

/** A routine's Share sheet for these picks and mode: the core's `{"screen":"routineShare",…}` (none: as it opens). */
class RoutineShareViewModel(screens: ScreenSource, id: String, picks: List<SharePick>?, mode: String?) :
    ScreenViewModel<RoutineShareModel>(screens, key(id, picks, mode)) {
    override fun parse(json: JSONObject) = RoutineShareModel.parse(json)

    companion object {
        fun key(id: String, picks: List<SharePick>?, mode: String?): String = JSONObject().put("screen", "routineShare").put("id", id).apply {
            if (picks != null) put("picks", JSONArray().apply { picks.forEach { put(it.json()) } })
            if (mode != null) put("mode", mode)
        }.toString()
    }
}

/** What the sheet picked: who's ticked (null: as it opens) and the mode (null: as it is). */
@androidx.compose.runtime.Immutable
data class SharePicks(val picks: List<SharePick>? = null, val mode: String? = null)

/**
 * Share (`{"feature":"routine","event":"share",…}`): the sheet's key as it was when the button was
 * tapped; [widen]: its "Add … to all of {list}" instead; [local]: the profile has no account (the
 * core refuses). Timed now.
 */
fun ScreenSource.shareRoutine(id: String, picks: List<SharePick>, mode: String, widen: Boolean, local: Boolean) {
    val now = System.currentTimeMillis()
    val locale = emailLocale()
    send {
        JSONObject().put("feature", "routine").put("event", "share").put("id", id)
            .put("picks", JSONArray().apply { picks.forEach { put(it.json()) } })
            .put("mode", mode).put("widen", widen).put("locale", locale).put("local", local).put("now", now)
    }
}

/**
 * An invitation asked about after Share, answered yes (`{"feature":"routine","event":"answer",…}`):
 * the core sends it again and says how it went. Timed now.
 */
fun ScreenSource.answer(ask: ShareAsk) {
    val now = System.currentTimeMillis()
    val locale = emailLocale()
    send {
        JSONObject().put("feature", "routine").put("event", "answer").put("ask", ask.json()).put("locale", locale).put("now", now)
    }
}

/** The language of an invitation by email: `de` or `en`, as the app's. */
private fun emailLocale(): String = if (Locale.getDefault().language == "de") "de" else "en"

/** The Share sheet to draw: the core's [model], and whether it's [current]: for the picks as they are now, not the last ones'. */
@androidx.compose.runtime.Immutable
data class ShownShare(val model: RoutineShareModel, val current: Boolean)

/**
 * The sheet for [picks] while it shows, its view model cleared with it; while the core works out a
 * new key's sheet, the last one stays (not [ShownShare.current]: what it ticks and says may be
 * the last picks', so changes are built from the picks themselves and Share waits).
 */
@Composable
internal fun rememberShare(id: String, picks: SharePicks, make: (String, List<SharePick>?, String?) -> RoutineShareViewModel): ShownShare? {
    val store = remember(id, picks) { ViewModelStore() }
    DisposableEffect(store) { onDispose { store.clear() } }
    val owner = remember(store) { object : ViewModelStoreOwner { override val viewModelStore = store } }
    val m = viewModel(owner) { make(id, picks.picks, picks.mode) }
    val s by m.state.collectAsState()
    val ready = (s as? ScreenState.Ready)?.model
    var last by remember(id) { mutableStateOf<RoutineShareModel?>(null) }
    LaunchedEffect(ready) { if (ready != null) last = ready }
    return ready?.let { ShownShare(it, true) } ?: last?.let { ShownShare(it, false) }
}

/**
 * A routine's Share sheet (`HabitMoveDialog.svelte`): its title, then its two ways as the app's
 * segmented [Choice], With people ([people]) and In a list ([list]); [way] is the one shown (the
 * core's `opens` until one is picked, [onWay]).
 */
// @feature:habits.share
@Composable
fun ColumnScope.RoutineShareTabs(
    name: String,
    way: ShareWay,
    onWay: (ShareWay) -> Unit,
    people: @Composable ColumnScope.() -> Unit,
    list: @Composable ColumnScope.() -> Unit,
) {
    val c = LocalColors.current
    Txt(
        stringResource(R.string.habit_share_title, name.ifEmpty { stringResource(R.string.untitled) }),
        Type.sheetTitle,
        c.foreground,
        Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 2.dp, bottom = 8.dp),
    )
    val desc = stringResource(R.string.habit_share_desc)
    Box(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 12.dp).semantics { contentDescription = desc }) {
        Choice(
            listOf("people", "list"),
            if (way == ShareWay.List) "list" else "people",
            "routine-share-way",
            label = { stringResource(if (it == "list") R.string.routine_share_way_list else R.string.routine_share_way_people) },
        ) { onWay(if (it == "list") ShareWay.List else ShareWay.People) }
    }
    when (way) {
        ShareWay.People -> people()
        ShareWay.List -> list()
    }
}

/**
 * A routine's Share, With people (`HabitMoveDialog.svelte`'s "With people" at phone width): its
 * people, each ticked or not with a check, and for each one ticked whether they do it too or only
 * watch (`RoutineRoleSwitch`); Someone new… (an address, ticked like the others); the core's note
 * of what Share does; Who counts? when it ends up in a list; the core's "Add … to all of {list}
 * instead"; and the button saying what Share does. A change sends new picks, built from [picks]
 * (the sheet's own, not the model's: it may be the last picks' while the core works) with each
 * person's core-given pick, to [onPicks], or a mode to [onMode]: the core answers with the sheet
 * for them. [onShare] (widen or not) shares as the sheet is; it waits while the model isn't [current].
 */
// @feature:habits.share @feature:share.routines
@Composable
fun RoutineShare(
    model: RoutineShareModel,
    picks: List<SharePick>,
    current: Boolean,
    onPicks: (List<SharePick>) -> Unit,
    onMode: (String) -> Unit,
    onShare: (widen: Boolean) -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = LocalColors.current
    val nameOf: @Composable (SharePerson) -> String = { it.name.ifEmpty { stringResource(R.string.untitled) } }
    val untitled = stringResource(R.string.untitled)
    Column(modifier.fillMaxWidth().navigationBarsPadding().padding(bottom = 8.dp).testTag("routine-share")) {
        Column(
            Modifier.weight(1f, fill = false).fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Column(Modifier.fillMaxWidth().testTag("routine-share-people")) {
                for (p in model.people) {
                    // Ticked or not as the picks are now (the core's pick in them), not as the last model said.
                    val ticked = picks.any { it.same(p.pick) }
                    PersonRow(p, nameOf(p), model.via, onTick = {
                        val rest = picks.filterNot { it.same(p.pick) }
                        onPicks(if (ticked) rest else rest + p.pick)
                    }) { watches ->
                        onPicks(picks.map { if (it.same(p.pick)) it.copy(watches = watches) else it })
                    }
                }
                SomeoneNew { address -> onPicks(picks + SharePick(email = address)) }
            }
            if (model.note.isNotEmpty()) Note(model.note, "routine-share-note")
            if (model.byEmail.isNotEmpty()) {
                Txt(stringResource(R.string.routine_share_by_email, model.byEmail.joinToString(", ")), Type.xs, c.mutedForeground, maxLines = 4)
            }
            if (model.watchNote.isNotEmpty()) Note(model.watchNote, "routine-share-watch-note")
            if (model.inList) WhoCounts(model.mode, "routine-share-mode", onMode)
            model.widen?.let { w ->
                val names = w.names.joinToString(", ") { it.ifEmpty { untitled } }
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    OutlinedButton(
                        onClick = { onShare(true) },
                        enabled = current,
                        modifier = Modifier.fillMaxWidth().testTag("routine-share-widen"),
                        colors = outlinedButtonColors(),
                    ) { Text(stringResource(R.string.routine_share_widen, names, w.listName.ifEmpty { untitled }), maxLines = 1) }
                    Txt(stringResource(R.string.routine_share_widen_desc), Type.xs, c.mutedForeground)
                }
            }
        }
        PrimaryButton(actionLabel(model.action), "routine-share-go", enabled = model.canShare && current) { onShare(false) }
    }
}

/** The core's note: its sentences in a paragraph, the lead ones in the foreground and medium (the web's `lead`). */
@Composable
private fun Note(parts: List<NotePart>, tag: String) {
    val c = LocalColors.current
    val words = parts.map { it.lead to noteText(it) }
    val text = buildAnnotatedString {
        words.forEachIndexed { i, (lead, w) ->
            if (i > 0) append(" ")
            if (lead) withStyle(SpanStyle(color = c.foreground, fontWeight = FontWeight.Medium)) { append(w) } else append(w)
        }
    }
    Text(text, style = Type.xs, color = c.mutedForeground, modifier = Modifier.testTag(tag))
}

/** A sentence of the note, in the web's words. */
@Composable
private fun noteText(p: NotePart): String {
    val untitled = stringResource(R.string.untitled)
    val names: (List<String>) -> String = { n -> n.joinToString(", ") { it.ifEmpty { untitled } } }
    val or: (String) -> String = { it.ifEmpty { untitled } }
    return when (p) {
        is NotePart.Loses -> stringResource(R.string.routine_share_loses, names(p.names), or(p.name))
        is NotePart.Leaves -> stringResource(R.string.routine_share_leaves, or(p.list), names(p.names))
        is NotePart.RoleMoves -> stringResource(R.string.routine_share_role_moves, or(p.name), names(p.names), or(p.list))
        is NotePart.NotInOne -> stringResource(R.string.routine_share_not_in_one, or(p.name), or(p.list))
        is NotePart.NotInMany -> stringResource(R.string.routine_share_not_in_many, names(p.names), or(p.list))
        is NotePart.OwnList -> stringResource(R.string.routine_share_own_list, or(p.name), names(p.names), or(p.list))
        is NotePart.Sees -> stringResource(R.string.habit_move_sees, names(p.names))
        NotePart.SeesNobody -> stringResource(R.string.habit_move_sees_nobody)
        is NotePart.DoesNow -> stringResource(R.string.routine_share_does_now, names(p.names))
        NotePart.Yours -> stringResource(R.string.habit_move_yours)
        is NotePart.Stays -> stringResource(R.string.routine_share_stays, p.category)
        NotePart.Prefs -> stringResource(R.string.habit_move_prefs)
        NotePart.Out -> stringResource(R.string.habit_move_out)
        is NotePart.Watch -> stringResource(R.string.routine_share_watch, names(p.names), or(p.name))
    }
}

/** What the button says, from the core's `action`. */
@Composable
private fun actionLabel(a: ShareAction): String = when (a) {
    ShareAction.Save -> stringResource(R.string.action_save)
    is ShareAction.ShareWith -> a.name?.takeIf { a.count == 1 }?.let { stringResource(R.string.routine_share_with_one, it.ifEmpty { stringResource(R.string.untitled) }) }
        ?: stringResource(R.string.routine_share_with_many, a.count.toString())
    is ShareAction.MoveTo -> a.listName?.let { stringResource(R.string.habit_move_to_list, it.ifEmpty { stringResource(R.string.untitled) }) }
        ?: stringResource(R.string.habit_move_to_me)
    ShareAction.Share -> stringResource(R.string.habit_share_action)
}

/** A person: their circle (an envelope for an address), name (· the list's when they're in it) and a check; ticked, Does it too | Watches under it. [onTick] flips them. */
@Composable
private fun PersonRow(p: SharePerson, name: String, via: String?, onTick: () -> Unit, onWatches: (Boolean) -> Unit) {
    val c = LocalColors.current
    Column(Modifier.fillMaxWidth().testTag("routine-share-person")) {
        Row(
            Modifier.fillMaxWidth().tap(role = Role.Checkbox) { onTick() }.padding(vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (p.byEmail) {
                Box(Modifier.size(28.dp).background(c.fillQuiet, CircleShape), contentAlignment = Alignment.Center) { Ico(LucidePaths.Mail, c.foreground, 15.dp) }
            } else {
                Face(p.avatar, c)
            }
            Column(Modifier.weight(1f)) {
                Txt(name + if (via != null && p.inList) " · $via" else "", Type.body, c.foreground, maxLines = 1)
                p.email?.let { Txt(it, Type.xs, c.mutedForeground, maxLines = 1) }
            }
            Checkbox(checked = p.ticked, onCheckedChange = { onTick() }, modifier = Modifier.testTag("routine-share-tick"))
        }
        if (p.ticked && !p.byEmail) {
            val label = stringResource(R.string.routine_role_of, name)
            Row(Modifier.padding(start = 38.dp, bottom = 6.dp).semantics { contentDescription = label }) {
                Choice(
                    listOf("does", "watches"),
                    if (p.watches) "watches" else "does",
                    "routine-share-role",
                    label = { stringResource(if (it == "watches") R.string.routine_role_watches else R.string.routine_role_does) },
                ) { onWatches(it == "watches") }
            }
        }
    }
}

/** Someone new…: a button at the rows' edge, then an address field with Add in its place ([onAdd] with what was typed). */
@Composable
private fun SomeoneNew(onAdd: (String) -> Unit) {
    val c = LocalColors.current
    var adding by rememberSaveable { mutableStateOf(false) }
    var address by rememberSaveable { mutableStateOf("") }
    if (!adding) {
        TextButton(
            { adding = true },
            Modifier.testTag("routine-share-someone-new"),
            // Its icon on the rows' edge, under the faces.
            contentPadding = PaddingValues(end = 12.dp),
        ) {
            Box(Modifier.size(28.dp), contentAlignment = Alignment.Center) { Ico(LucidePaths.UserPlus, LocalContentColor.current, 16.dp) }
            Spacer(Modifier.width(10.dp))
            Text(stringResource(R.string.routine_share_someone_new))
        }
        return
    }
    val add = {
        if (address.isNotBlank()) {
            onAdd(address.trim())
            address = ""
            adding = false
        }
    }
    Row(Modifier.padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedTextField(
            value = address,
            onValueChange = { address = it },
            modifier = Modifier.weight(1f).testTag("routine-share-new-email"),
            placeholder = { Txt(stringResource(R.string.share_email_placeholder), Type.body, c.mutedForeground) },
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { add() }),
        )
        Button(onClick = add, enabled = address.isNotBlank(), modifier = Modifier.testTag("routine-share-new-add")) {
            Text(stringResource(R.string.share_add))
        }
    }
}

/**
 * After Share, about one invitation (stock M3 dialog): a key that changed, with its security code,
 * to trust and invite; or an address with no account, to email an invitation. [onYes] sends it.
 */
// @feature:share.routines
@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun ShareAskDialog(ask: ShareAsk, onYes: () -> Unit, onNo: () -> Unit) {
    val c = LocalColors.current
    // The theme's dialog: the popover, its corners and text colours (ui/Material.kt).
    AlertDialog(
        onDismissRequest = onNo,
        // A window of its own: the root's testTagsAsResourceId doesn't reach it.
        modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("routine-share-ask"),
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                when (ask) {
                    is ShareAsk.KeyChanged -> {
                        Text(stringResource(R.string.share_key_changed, ask.email))
                        Txt(stringResource(R.string.share_security_code), Type.rowMedium, c.foreground)
                        Txt(ask.fingerprint, Type.body, c.foreground, Modifier.testTag("routine-share-fingerprint"))
                        Txt(stringResource(R.string.share_security_hint), Type.xs, c.mutedForeground, maxLines = 3)
                    }
                    is ShareAsk.NoAccount -> {
                        Text(stringResource(R.string.share_new_none, ask.email))
                        Txt(stringResource(R.string.share_new_email_desc), Type.xs, c.mutedForeground, maxLines = 4)
                    }
                }
            }
        },
        dismissButton = {
            TextButton(onClick = onNo, modifier = Modifier.testTag("routine-share-ask-no")) {
                Text(stringResource(R.string.action_cancel))
            }
        },
        confirmButton = {
            TextButton(onClick = onYes, modifier = Modifier.testTag("routine-share-ask-yes")) {
                val yes = if (ask is ShareAsk.KeyChanged) R.string.share_trust_and_invite else R.string.share_new_email
                Text(stringResource(yes))
            }
        },
    )
}

/** What Share's toast says: who was invited, that someone couldn't be, or where it moved. */
@Composable
internal fun shareToastText(t: ShareToast): String {
    val untitled = stringResource(R.string.untitled)
    return when (t) {
        is ShareToast.Invited -> stringResource(R.string.routine_share_invited, t.names.joinToString(", ") { it.ifEmpty { untitled } }, t.listName.ifEmpty { untitled })
        ShareToast.Failed -> stringResource(R.string.routine_share_invite_failed)
        is ShareToast.Moved -> {
            val name = t.name.ifEmpty { untitled }
            t.listName?.let { stringResource(R.string.toast_habit_moved, name, it.ifEmpty { untitled }) }
                ?: stringResource(R.string.toast_habit_moved_me, name)
        }
    }
}
