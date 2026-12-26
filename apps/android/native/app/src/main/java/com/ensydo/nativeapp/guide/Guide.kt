package com.ensydo.nativeapp.guide

import android.app.Activity
import android.content.ContextWrapper
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalContext
import org.json.JSONObject

/**
 * The guide for someone new (feature `onboarding.guide`; the web's `guide.svelte.ts`): the first
 * minutes as seven short bubbles on the real screen. The core's `guide` feature keeps where it
 * stands and decides where each step leads ([answer]); this tells it what happened, and
 * [GuideHost] draws the bubble at the thing to tap ([guideAnchor]).
 *
 * One for the app, as [com.ensydo.nativeapp.tips.Tips]: what it points at is deep in the rows, the
 * card and the bar, which need one line each.
 */
object Guide {
    /** Where it stands; null: it isn't running here. */
    var state by mutableStateOf<GuideState?>(null)
        private set

    /** The core said where it stands once (the start's `load`). */
    var loaded by mutableStateOf(false)
        private set

    val running: Boolean get() = state != null

    /** The bubble on screen, with where its button is ([GuideHost]). */
    var shown by mutableStateOf<GuideBubble?>(null)
        internal set

    /** The bubble whose first touch came: its dimming is gone. */
    var undimmed by mutableStateOf<String?>(null)
        internal set

    /** The bubble whose button is pressed: away until the press leads on. */
    internal var pressed by mutableStateOf<String?>(null)

    /** Welcome was said: a task was begun. */
    internal var welcomed by mutableStateOf(false)

    /** The new task card's title now; null: none open. */
    var draft by mutableStateOf<String?>(null)
        private set

    /** Text the guide put there itself (a date word, an example): it's settled at once. */
    internal var given by mutableStateOf<String?>(null)
        private set

    /** Where the undo toast is: the bubble keeps clear of it. */
    var toast by mutableStateOf<Rect?>(null)
        internal set

    internal var bubble: Rect? = null

    /** The date button's bubble was on screen for this task: its card closed after that goes on. */
    private var sawWhen = false

    private var write: ((String) -> Unit)? = null
    private var sink: ((() -> JSONObject) -> Boolean)? = null

    /** What's on screen: key → where. Rows and buttons add themselves only while the guide wants them. */
    private val anchors = mutableStateMapOf<String, Rect>()
    private val owners = HashMap<String, Any>()

    /** The core's [send] while one is open. */
    fun attach(send: (() -> JSONObject) -> Boolean) {
        sink = send
        load()
    }

    fun detach() {
        sink = null
        loaded = false
        answer(null)
        Offers.clear()
    }

    /** Reads again where it stands (at the start, and when it ended on another device). */
    fun load() = event("load")

    /** A fresh account: the first step. */
    fun begin() = event("begin")

    /** From the start, on a new task (Settings › Help). */
    fun restart() {
        welcomed = false
        event("restart")
    }

    /** Undo of Skip, with what its toast kept. */
    fun resume(undo: String) = event("resume") { put("undo", JSONObject(undo)) }

    /** The core said where it stands now ([com.ensydo.nativeapp.core.SyncNote.Guide]). */
    fun answer(json: JSONObject?) {
        val next = json?.let(GuideState::parse)
        if (next?.taskId != state?.taskId || next == null) sawWhen = false
        if (next != null && next.beat != Beat.Add) welcomed = true
        state = next
        loaded = sink != null
        if (next == null) {
            shown = null
            undimmed = null
            pressed = null
            given = null
        }
    }

    /** A step the core's guide screen read from the data: sent back as it is. */
    internal fun data(step: JSONObject) = event("step") { put("step", step) }

    private fun step(type: String, more: JSONObject.() -> Unit = {}) {
        if (state != null) data(JSONObject().put("type", type).apply(more))
    }

    fun added(id: String?) {
        if (id != null && state?.beat == Beat.Add) step("added") { put("id", id) }
    }

    /** Task [id]'s card opened, or the open one closed (null). */
    fun opened(id: String?) = if (id != null) step("opened") { put("id", id) } else step("closed") { put("saw", sawWhen) }

    fun completed(id: String) {
        if (state?.taskId == id) step("completed") { put("id", id) }
    }

    /** Routines or the calendar is on screen. */
    fun went() {
        if (state?.beat == Beat.Routines || state?.beat == Beat.Calendar) step("went")
    }

    fun ok() = state?.let { s -> step("ok") { put("beat", s.beat.id) } }

    fun skip() = step("skip")

    /** The bubble [now] is up. */
    internal fun show(now: GuideBubble?) {
        shown = now
        if (now?.key == Beat.When.id) sawWhen = true
    }

    /** The new task card's title, and how to change it; null: it closed. */
    internal fun drafting(text: String?, set: ((String) -> Unit)? = null) {
        write = set
        if (text != null) welcomed = true
        if (draft != text) draft = text
        if (text == null) given = null
    }

    /** Puts [text] into the new task's title as settled. */
    fun give(text: String) {
        given = text
        write?.invoke(text)
    }

    /** A touch at [at] (root): the first one ends the dimming, one on the button puts the bubble away. */
    internal fun touched(at: Offset) {
        val b = shown ?: return
        undimmed = b.key
        val on = b.anchor?.let(anchors::get) ?: return
        if (bubble?.contains(at) == true || !on.contains(at)) return
        if (b.anchor == TITLE) return
        pressed = b.key
        // What it opens is the lesson: the next step waits behind it.
        if (b.key == Beat.When.id || b.key == Beat.More.id) ok()
    }

    /** Whether [key] is wanted now, for task [id] when it's a row's. */
    internal fun watching(key: String, id: String?): Boolean {
        val s = state ?: return Offers.watching(key, id)
        return id == null || id == s.taskId
    }

    internal fun place(key: String, who: Any, at: Rect) {
        owners[key] = who
        if (anchors[key] != at) anchors[key] = at
    }

    internal fun forget(key: String, who: Any) {
        if (owners[key] !== who) return
        owners.remove(key)
        anchors.remove(key)
    }

    /** Where [key] is now; null: not on screen. */
    fun at(key: String?): Rect? = key?.let(anchors::get)?.takeIf { it.width >= 1f && it.height >= 1f }

    /** For tests: as at a fresh start. */
    internal fun clear() {
        detach()
        anchors.clear()
        owners.clear()
        welcomed = false
        draft = null
        write = null
        toast = null
        bubble = null
    }

    private fun event(name: String, more: JSONObject.() -> Unit = {}) {
        val at = System.currentTimeMillis()
        sink?.invoke { JSONObject().put("feature", "guide").put("event", name).put("now", at).apply(more) }
    }

    const val PLUS = "plus"
    const val TITLE = "title"
    const val WHEN = "when"
    const val MORE = "more"
    const val ROW = "row"
    const val CHECK = "check"
    const val BROWSE = "browse"
    const val ROUTINES = "browse-routines"
    const val CALENDAR = "browse-calendar"
    const val VIEW = "view"

    /** A place on the bar, by its choice's value (the Inbox: [GuideTask.INBOX]). */
    fun slot(value: String): String = "slot:$value"
}

/**
 * Marks something the guide points at ([key]; a row's with its task's [id]), measured only while
 * the guide or an offer wants it, so a row costs one state read otherwise.
 */
@Composable
fun Modifier.guideAnchor(key: String?, id: String? = null): Modifier {
    val on by remember(key, id) { derivedStateOf { key != null && Guide.watching(key, id) } }
    if (!on || key == null) return this
    val me = remember { Any() }
    DisposableEffect(key) { onDispose { Guide.forget(key, me) } }
    return this.onGloballyPositioned { if (it.isAttached) Guide.place(key, me, it.boundsInRoot()) }
}

/** Tells the guide which task's card is open ([taskId]; null: none). A rotation doesn't close it: the next activity shows it again. */
@Composable
fun GuideCard(taskId: String?) {
    val context = LocalContext.current
    DisposableEffect(taskId) {
        if (taskId != null) Guide.opened(taskId)
        onDispose {
            val activity = generateSequence(context) { (it as? ContextWrapper)?.baseContext }.filterIsInstance<Activity>().firstOrNull()
            if (taskId != null && activity?.isChangingConfigurations != true) Guide.opened(null)
        }
    }
}

/**
 * A new task's card tells the guide what's typed ([title]), and takes its words ([set]). At the steps
 * after the first, only that it's open: their bubble at the first task's row would lie over it (RnuUe3AC).
 */
@Composable
fun GuideDrafting(title: () -> String, set: (String) -> Unit) {
    val beat = Guide.state?.beat ?: return
    val put by rememberUpdatedState(set)
    val typed = if (beat == Beat.Add) title() else ""
    SideEffect { Guide.drafting(typed) { put(it) } }
    DisposableEffect(Unit) { onDispose { Guide.drafting(null) } }
}
