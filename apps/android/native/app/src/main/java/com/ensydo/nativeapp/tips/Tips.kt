package com.ensydo.nativeapp.tips

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import com.ensydo.nativeapp.guide.Guide
import com.ensydo.nativeapp.guide.Offers
import org.json.JSONObject

/**
 * One-time tips on the faster ways (features `onboarding.tips`, `onboarding.help-tips`; the web's
 * `tips.svelte.ts`): the core's `tips` feature counts the slow ways, keeps what's seen (synced)
 * and says which tips are due and whether one may show now ([answer]); this draws the bubble at
 * the button ([TipHost]) once the screen is calm, and tells the core what happened.
 *
 * One for the app: the gestures that teach a tip ([slow], [learned]) are deep in the rows and the
 * bar, which only need one line each.
 */
object Tips {
    /** Each tip's button, by its [tipAnchor] key: the phone's tips only (the web's phone build). */
    val anchorOf: Map<String, String> = mapOf(
        "add-drag" to PLUS,
        "bar-slide" to BROWSE,
        "swipe" to TASK,
        "quick-add" to PLUS,
        "go-sections" to JUMP,
    )

    /** What a checklist and a subtask are (the core's `EXPLAIN`), at the row of the first one started. */
    private val explains = mapOf(EXPLAIN_CHECKLIST to CHECKLIST, EXPLAIN_SUBTASK to SUBTASK)

    /** The tips due, in the core's order (`Call::Tips`). */
    var due by mutableStateOf<List<String>>(emptyList())
        private set

    /** A bubble may show now (tips on, not the first start, none today). */
    var allowed by mutableStateOf(false)
        private set

    /** The bubble shown. */
    var current by mutableStateOf<TipShown?>(null)
        private set

    /** Where the bubble is (root), so a touch on it doesn't put it away. */
    internal var bubble: Rect? = null

    /** The app's bounds (root), from [TipHost]: an anchor is in sight inside them. */
    internal var window: Rect? = null
        set(value) {
            if (value != field) sighted.clear()
            field = value
            current?.let { shownAt = inSight(it.anchor) }
        }

    /** Touches while a tip waits for a calm moment: each starts the wait again. */
    var touches by mutableIntStateOf(0)
        private set

    /** An anchor a waiting tip wants moved or came: whether it's in sight now is looked at again. */
    var anchorTick by mutableIntStateOf(0)
        private set

    /** Where the bubble's button is now (null: not in sight). */
    var shownAt by mutableStateOf<Rect?>(null)
        private set

    private var sink: ((() -> JSONObject) -> Boolean)? = null

    /** Tips learned in this process: told once, not on each swipe. */
    private val told = HashSet<String>()

    /** The anchors on screen: key → (each one → its bounds in the root). */
    private val anchors = HashMap<String, HashMap<Any, Rect>>()

    /** The core's [send] ([AppViewModel]'s driver) while one is open; [start] counts this start. */
    fun attach(send: (() -> JSONObject) -> Boolean) {
        sink = send
        event("start")
    }

    fun detach() {
        sink = null
        due = emptyList()
        allowed = false
        current = null
        told.clear()
        followed = null
    }

    /** The synced settings as last followed: the switch, and the tips seen on any device. */
    private var followed: Pair<Boolean, Set<String>>? = null

    /**
     * The settings record changed ([TipHost] follows [com.ensydo.nativeapp.screens.settings.LocalSynced]):
     * tips turned off put the bubble away at once (the web's `set on(false)`), and the core answers
     * again from the record (the switch, a tip seen on another device).
     */
    fun follow(on: Boolean, seen: Set<String>) {
        val was = followed
        followed = on to seen
        if (!on) {
            allowed = false
            // Only as the switch goes off: a Help card's Try it still shows while tips are off.
            if (was?.first != false) current = null
        }
        // A tip no longer seen (Show all tips again on another device) may teach here again.
        was?.second?.forEach { if (it !in seen) told.remove(it) }
        if (was != null && was != followed) event("settings")
    }

    /**
     * Settings › Help's Show all tips again: the bubble goes, the tips learned here may teach
     * again, and the core starts over ([resetEvent], its `tips.reset`).
     */
    fun reset() {
        told.clear()
        due = emptyList()
        current = null
    }

    /** The core said ([com.ensydo.nativeapp.core.SyncNote.Tips]). */
    fun answer(due: List<String>, allowed: Boolean, explain: String? = null) {
        this.due = due.filter { it in anchorOf }
        this.allowed = allowed
        val field = explains[explain]
        if (explain == null || field == null || current != null) return
        current = TipShown(explain, field, tried = false)
        shownAt = inSight(field)
    }

    /**
     * A checklist or a subtask was started on task [task] (empty: a new one; [id]: of [explains]): what it is, at its
     * field, if the core says so (the first time only). Not while another bubble shows.
     */
    fun explain(id: String, task: String) {
        if (current != null || Guide.running || Offers.current != null || id in told) return
        event("explain", id) { put("task", task) }
    }

    /** Whether the bubble shows at an open card's field, not on a calm page. */
    internal val explaining: Boolean get() = explains(current)

    /** Whether [tip] says what a checklist or a subtask is. */
    internal fun explains(tip: TipShown?): Boolean = tip?.id in explains

    /** The app is in front again: a day may have passed, so the core says again whether a bubble may show. */
    internal fun back() {
        if (!allowed) event("settings")
    }

    /** The slow way of [id] was used once more. */
    fun slow(id: String) {
        if (id in due || id in told) return
        event("slow", id)
    }

    /** The fast way of [id] was used: it never shows. */
    fun learned(id: String) {
        if (current?.id == id) current = null
        due = due - id
        if (told.add(id)) event("learned", id)
    }

    /** Shows due tip [id] at its button. */
    fun show(id: String) {
        due = due - id
        current = TipShown(id, anchorOf[id], tried = false)
        shownAt = inSight(anchorOf[id])
        event("shown", id)
    }

    /** Got it: seen on every device. */
    fun ok() {
        val shown = current ?: return
        current = null
        if (told.add(shown.id)) event("learned", shown.id)
    }

    /** Put away without Got it: snoozed (a Help card's Try it was asked for: nothing to snooze). */
    fun hide() {
        val shown = current ?: return
        current = null
        if (!shown.tried && (shown.id in anchorOf || shown.id in explains)) event("hidden", shown.id)
    }

    /** A Help card's Try it: once Settings has closed, the bubble points at the real button. */
    fun point(card: HelpCard) {
        card.tip?.let(::learned)
        current = TipShown(card.id, card.anchor, tried = true)
        shownAt = inSight(card.anchor)
    }

    /** Settings › Help's Show all tips again (the core's `tips.reset`). */
    fun resetEvent(at: Long): JSONObject = JSONObject().put("feature", "tips").put("event", "reset").put("now", at)

    /** A touch at [at] (root): it's not calm now, and a touch off the bubble puts it away. */
    internal fun touched(at: Offset) {
        if (current != null && bubble?.contains(at) != true) hide()
        if (current == null && allowed && due.isNotEmpty()) touches++
    }

    /** Whether [key]'s anchors are wanted now: a due tip's, or the bubble's. */
    internal fun watching(key: String): Boolean =
        current?.anchor == key || allowed && due.any { anchorOf[it] == key }

    internal fun place(key: String, who: Any, at: Rect) {
        if (anchors.getOrPut(key) { HashMap() }.put(who, at) != at) moved(key, at)
    }

    internal fun forget(key: String, who: Any) {
        if (anchors[key]?.remove(who) != null) moved(key, null)
    }

    /** Whether each key had an anchor in sight when last looked at, while no bubble shows. */
    private val sighted = HashMap<String, Boolean>()

    /**
     * An anchor of [key] moved to [at] (null: gone). With a bubble, it follows its button. Without,
     * a waiting tip only needs to know when its button comes into sight or leaves it, so a list
     * scrolling under the due swipe tip writes no state on each frame (each row is an anchor).
     */
    private fun moved(key: String, at: Rect?) {
        val shown = current
        if (shown != null) {
            if (shown.anchor == key) shownAt = inSight(key)
            return
        }
        val seen = (at != null && fits(at)) || inSight(key) != null
        if (sighted.put(key, seen) != seen) anchorTick++
    }

    private fun fits(r: Rect): Boolean {
        val window = window ?: return false
        return r.width >= 1f && r.height >= 1f && r.top >= window.top && r.bottom <= window.bottom && r.left >= window.left && r.right <= window.right
    }

    /** [key]'s first anchor fully inside the [window], from the top; null: none in sight. */
    internal fun inSight(key: String?): Rect? = anchors[key]?.values?.filter(::fits)?.minByOrNull { it.top }

    /** For tests: as at a fresh start. */
    internal fun clear() {
        detach()
        told.clear()
        anchors.clear()
        sighted.clear()
        bubble = null
        window = null
        shownAt = null
    }

    internal fun event(name: String, id: String? = null, more: JSONObject.() -> Unit = {}) {
        val at = System.currentTimeMillis()
        sink?.invoke {
            JSONObject().put("feature", "tips").put("event", name).put("now", at).apply { if (id != null) put("id", id) }.apply(more)
        }
    }

    const val PLUS = "plus"
    const val BROWSE = "browse"
    const val TASK = "task"
    const val JUMP = "jump"
    const val CHECKLIST = "checklist"
    const val SUBTASK = "subtask"
    const val EXPLAIN_CHECKLIST = "explain-checklist"
    const val EXPLAIN_SUBTASK = "explain-subtask"
}

/** The bubble: tip or Help card [id], at its [anchor] (none: low in the middle), [tried] from a Help card. */
@Immutable
data class TipShown(val id: String, val anchor: String?, val tried: Boolean)

/**
 * Marks the button a tip points at ([Tips.anchorOf]); measured only while a tip wants it, so a
 * row costs one state read otherwise (task rows carry it: a list opening does no more).
 */
@Composable
fun Modifier.tipAnchor(key: String): Modifier {
    if (!Tips.watching(key)) return this
    val me = remember { Any() }
    DisposableEffect(key) { onDispose { Tips.forget(key, me) } }
    return this.onGloballyPositioned { if (it.isAttached) Tips.place(key, me, it.boundsInRoot()) }
}
