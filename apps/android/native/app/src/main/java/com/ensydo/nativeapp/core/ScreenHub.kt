package com.ensydo.nativeapp.core

import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.emptyFlow
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.CopyOnWriteArrayList

/**
 * The core's screens as a screen of the app sees them (crates/ensydo-core/src/screens): a screen
 * watches its key while it's on, reads the model the core published for it, and sends events.
 * [ScreenHub] is the app's; a preview or a test passes a fake.
 */
interface ScreenSource : ScreenReaders {
    /**
     * Shows [key] (a screen key's JSON, `{"screen":"today"}`) while the returned handle is open:
     * the core keeps its model up to date, and [onChange] runs each time it changed, and once at
     * the start, and when the core closes. It runs on any thread (the core's, often): it only
     * signals, it reads nothing.
     */
    fun watch(key: String, onChange: () -> Unit): AutoCloseable

    /** The model the core published for [key], as JSON; null until it has one. Never on the main thread. */
    fun read(key: String): String?

    /** Sends an event to the core; [event] is built on the core's thread (take the tap's time before). */
    fun send(event: () -> JSONObject)

    /** Returns once the store has answered all that was sent before, however long that takes ([Driver.written]). */
    suspend fun written() = Unit

    /** How routine writes ended (the core's `{"call":"checkin",…}`, `{"call":"routineSet",…}`, `{"call":"routineSaved",…}` and `{"call":"routineMoved",…}`): what to ask or toast next. */
    val checkins: Flow<String> get() = emptyFlow()

    /** Sections a lists `addSection` made (the core's `added`): the list page opens one for renaming; null: a lists call ended without one (failed, or wrote nothing). */
    val sectionsAdded: Flow<String?> get() = emptyFlow()

    /** How access flows ended (the core's `{"effect":"access","op":"done",…}`: API keys, agents), as JSON. */
    val accessDone: Flow<String> get() = emptyFlow()

    /** How groups events ended (the core's `{"effect":"groups","op":"done",…}`), as JSON. */
    val groupsDone: Flow<String> get() = emptyFlow()

    /** How view link events ended (the core's `{"effect":"viewLinks","op":"done",…}`), as JSON. */
    val viewLinksDone: Flow<String> get() = emptyFlow()
}

/**
 * The app's [ScreenSource]: which keys are watched, by whom, over the core that's open now. It
 * holds no app logic: the core decides what a screen shows and when it changed; this only sends
 * `show` and `hide` and passes the core's `changed` on to the watchers of those keys.
 *
 * Keys are matched as JSON values (the core writes them in its own field order, and may write out
 * the fields a key left at nothing: [plain]).
 */
class ScreenHub : ScreenSource {
    private class Watch(val key: String, val onChange: () -> Unit) {
        /** The key as the core's `changed` names it. */
        val named = canonical(plain(JSONObject(key)))
    }

    private val watches = CopyOnWriteArrayList<Watch>()

    @Volatile
    private var driver: Driver? = null

    /** A core opened (and its screens started), or closed (null): every watched key is shown on the new one, and every watcher told. */
    fun attach(d: Driver?) {
        driver = d
        // Closed: the watchers read again and find nothing, so no screen keeps the last account's model.
        if (d != null) for (key in watches.map { it.key }.distinct()) d.send { screens("show").put("key", JSONObject(key)) }
        for (w in watches) w.onChange()
    }

    /** Whether the screens are on [d]'s core. */
    fun on(d: Driver): Boolean = driver === d

    /** The core's `{"effect":"screens","changed":[…]}`, on the core's thread. */
    fun changed(keys: JSONArray) {
        val changed = (0 until keys.length()).mapNotNull { keys.optJSONObject(it)?.let { k -> canonical(plain(k)) } }.toSet()
        for (w in watches) if (w.named in changed) w.onChange()
    }

    override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
        val w = Watch(canonical(JSONObject(key)), onChange)
        val first = watches.none { it.key == w.key }
        watches.add(w)
        val d = driver
        if (d != null) {
            if (first) d.send { screens("show").put("key", JSONObject(w.key)) }
            // What the core has for it already (a screen shown before, or by another watcher).
            onChange()
        }
        return AutoCloseable {
            watches.remove(w)
            if (watches.none { it.key == w.key }) driver?.send { screens("hide").put("key", JSONObject(w.key)) }
        }
    }

    override fun read(key: String): String? = driver?.screen(key)

    /**
     * Every text in the models that are on, the sidebar's included. The core words nothing itself
     * (its screens hold the user's texts, ids and wire words), so whatever the user named is in
     * here. Never on the main thread.
     */
    // @feature:feedback.screenshot-take
    fun words(): Set<String> =
        (watches.map { it.key }.distinct() + Driver.BROWSE).flatMapTo(HashSet()) { key -> read(key)?.let { texts(JSONObject(it)) }.orEmpty() }

    override val readers: CoreReaders? get() = driver

    override fun send(event: () -> JSONObject) {
        driver?.send(event)
    }

    override suspend fun written() {
        driver?.written()
    }

    /**
     * The task the card shows (null: it closed): while it's open the smart views keep it where it
     * was, even once it no longer belongs, as the web's (the core's `cardTask`, dZMelzwY).
     */
    fun cardTask(id: String?) = send { cardTaskEvent(id) }

    private val ended = MutableSharedFlow<String>(extraBufferCapacity = 16)

    override val checkins: Flow<String> = ended.asSharedFlow()

    /** A check-in ended ([SyncNote.Checkin]), on any thread: passed on to the screen that's on. */
    fun checkin(call: String) {
        ended.tryEmit(call)
    }

    private val added = MutableSharedFlow<String?>(extraBufferCapacity = 16)

    override val sectionsAdded: Flow<String?> = added.asSharedFlow()

    /** A section was added ([SyncNote.SectionAdded]), or a lists call ended without one (null), on any thread: passed on to the list that's on. */
    fun sectionAdded(id: String?) {
        added.tryEmit(id)
    }

    private val access = MutableSharedFlow<String>(extraBufferCapacity = 16)

    override val accessDone: Flow<String> = access.asSharedFlow()

    /** An access flow ended, on any thread: passed on to Settings › API keys & agents. */
    fun access(done: String) {
        access.tryEmit(done)
    }

    private val groups = MutableSharedFlow<String>(extraBufferCapacity = 16)

    override val groupsDone: Flow<String> = groups.asSharedFlow()

    /** A groups event ended, on any thread: passed on to Settings › Groups. */
    fun groups(done: String) {
        groups.tryEmit(done)
    }

    private val viewLinks = MutableSharedFlow<String>(extraBufferCapacity = 16)

    override val viewLinksDone: Flow<String> = viewLinks.asSharedFlow()

    /** A view link event ended, on any thread: passed on to the Share sheet's link. */
    fun viewLinks(done: String) {
        viewLinks.tryEmit(done)
    }

    companion object {
        internal fun cardTaskEvent(id: String?) = screens("cardTask").put("id", id ?: JSONObject.NULL)

        private fun screens(event: String) = JSONObject().put("feature", "screens").put("event", event)

        /**
         * [key] without its fields that are null or false: what leaving them out means. The core
         * names a changed screen with every field some keys have (Get started's, the tag sheet's),
         * so the short key an app watches would never match. Only for that: two keys that differ
         * in such a field are told of each other's changes, which does no harm.
         */
        private fun plain(key: JSONObject): JSONObject = JSONObject().apply {
            for (name in key.keys()) {
                val value = key.get(name)
                if (value != JSONObject.NULL && value != false) put(name, value)
            }
        }

        /** Every text in [value], however deep. */
        internal fun texts(value: Any?): Set<String> = when (value) {
            is JSONObject -> value.keys().asSequence().flatMapTo(HashSet()) { texts(value.get(it)) }
            is JSONArray -> (0 until value.length()).flatMapTo(HashSet()) { texts(value.get(it)) }
            is String -> setOf(value.trim())
            else -> emptySet()
        }

        /** A JSON value with its objects' fields sorted, as one string: equal keys, equal strings. */
        fun canonical(value: Any?): String = when (value) {
            is JSONObject -> value.keys().asSequence().sorted()
                .joinToString(",", "{", "}") { JSONObject.quote(it) + ":" + canonical(value.get(it)) }
            is JSONArray -> (0 until value.length()).joinToString(",", "[", "]") { canonical(value.get(it)) }
            is String -> JSONObject.quote(value)
            null, JSONObject.NULL -> "null"
            else -> value.toString()
        }
    }
}
