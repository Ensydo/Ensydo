package com.ensydo.nativeapp.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.ensydo.nativeapp.CardLines
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.first

/**
 * The text of a field that adds one thing on Enter and stays, empty, for the next ("Add a subtask", the
 * checklist's line). A field keeps its own copy of the text until it's drawn again, so a key pressed before
 * that still comes with what was just added in front of it; only what's new of it is the next one's.
 */
@Stable
internal class AddLine {
    var text by mutableStateOf("")
        private set

    /** What the field itself holds, and what of that was added already (none, once it's drawn empty). */
    private var held = ""
    private var added = ""

    /** As [held], with its line breaks: what the next key is told from ([entered]). */
    private var raw = ""

    /** Something was typed here, or came back: what it holds counts, not what's saved. */
    var touched = false
        private set

    /** The field says it holds [now] (a line break in it is a space). */
    fun typed(now: String) {
        touched = true
        raw = now
        held = now.replace("\n", " ")
        text = newIn(added, held)
    }

    /** [typed], and whether that was Enter, sent as a line break ([enterIn]): that isn't typed, the line is to be added. */
    fun entered(now: String): Boolean {
        val line = enterIn(raw, now)
        typed(now)
        if (line == null) return false
        text = newIn(added, line.replace("\n", " "))
        // (Nothing to add: the field isn't drawn again for it.)
        if (text.isEmpty() && added.isEmpty()) drawn()
        return true
    }

    /** What's typed, to be added: the line is empty from here on. */
    fun take(): String {
        val line = text
        if (line.isNotEmpty()) added = held
        text = ""
        return line
    }

    /** The field is composed with [text], and holds that. */
    fun drawn() {
        held = text
        raw = text
        added = ""
    }
}

/**
 * An open card's [AddLine] in [field]. A line not added yet is saved on the device, sealed, under its task
 * ([CardLines]): Android can end the app at any moment, and the field, still in focus, was never blurred.
 * It stays with the card, also while its task goes to another list (CardFollow.kt).
 * Whatever has the focus, what's in it as the card closes goes to [add]: back from an ended app it hasn't.
 */
@Composable
internal fun rememberAddLine(field: String, add: (AddLine) -> Unit): AddLine {
    val lines = LocalAddLines.current
    val store = lines?.store
    val key = CardLines.key(field, lines?.task?.invoke())
    val line = remember { AddLine().apply { store?.value?.value?.get(key)?.let(::typed) } }
    val owner = LocalLifecycleOwner.current
    val last by rememberUpdatedState(add)
    val at = remember { arrayOf(key) }
    /** Untouched, it says nothing about what's saved: that may still be being read. */
    val keep = remember(line, lines) { { if (line.touched) store?.save(at[0], line.text, lines.account) } }
    SideEffect {
        if (at[0] == key) return@SideEffect
        if (line.touched) store?.save(at[0], "", lines.account)
        at[0] = key
        keep()
    }
    if (store != null) {
        LaunchedEffect(store, key) {
            val saved = store.value.first { line.touched || key in it }[key]
            if (!line.touched && saved != null) line.typed(saved)
        }
        LaunchedEffect(line, keep) {
            snapshotFlow { line.text }.collectLatest {
                // (Added, it's gone from there at once: not added again after a kill.)
                if (it.isNotEmpty()) delay(TITLE_SAVE_MS)
                keep()
            }
        }
        LifecycleEventEffect(Lifecycle.Event.ON_STOP) { keep() }
    }
    DisposableEffect(owner, lines) {
        val add = {
            last(line)
            keep()
        }
        lines?.fields?.add(add)
        onDispose {
            lines?.fields?.remove(add)
            if (owner.blurAdds()) add() else keep()
        }
    }
    return line
}

/**
 * The [AddLine]s on the open card of [task] (null: a new one's), saved in [store]. [add] adds what's in them now,
 * focused or not: before the card is sent, kept or closed, or something on it acts on its task, since a field
 * going later would come after that.
 */
@Stable
internal class AddLines(val store: CardLines? = null, val task: () -> String? = { null }) {
    /** The account it was opened for: signed out since, nothing more is saved. */
    val account = store?.account ?: 0
    internal val fields = mutableListOf<() -> Unit>()

    fun add() = fields.toList().forEach { it() }
}

internal val LocalAddLines = staticCompositionLocalOf<AddLines?> { null }

/** Where the cards' lines not added yet are saved. */
val LocalCardLines = staticCompositionLocalOf<CardLines?> { null }

/**
 * Whether leaving a field adds what's typed in it. Not once the app is off screen: the screen going then
 * (the app made anew for another text size, or ended) blurs the field too, and the line is saved.
 */
internal fun LifecycleOwner.blurAdds(): Boolean = lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)

/** What was typed into [before] to make it [now]; none when only something went. */
internal fun newIn(before: String, now: String): String {
    val start = before.commonPrefixWith(now)
    return now.drop(start.length).removeSuffix(before.drop(start.length).commonSuffixWith(now.drop(start.length)))
}
