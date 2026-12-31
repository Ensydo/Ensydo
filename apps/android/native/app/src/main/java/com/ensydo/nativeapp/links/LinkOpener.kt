package com.ensydo.nativeapp.links

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Nav
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withContext
import org.json.JSONObject

/**
 * Links to views and tasks the app is opened with (views.url-links, the web's routes.ts): the core
 * reads where one leads ([LinkPlace]), the place goes on the back stack ([Nav.open]) and its task's
 * card opens over it ([arrival], which the app's screens make way for: `LinkArrival`). A task or list
 * this device doesn't have is said so ([onUnknown]).
 */
// @feature:views.url-links
class LinkOpener(
    private val screens: ScreenSource,
    private val nav: Nav,
    private val onUnknown: () -> Unit,
) {
    private val _arrival = MutableStateFlow<LinkArrived?>(null)

    /** The latest link that opened a place, until its page is seen and its task's card is open ([arrived]). */
    val arrival: StateFlow<LinkArrived?> = _arrival.asStateFlow()

    /** [link] is shown, its task's card open; a later one stays asked for. */
    fun arrived(link: LinkArrived) {
        // (The card that closed for it has let go of the comment it asks for.)
        if (_arrival.compareAndSet(link, null) && link.aim != null) _aim.value = link.aim
    }

    private val _aim = MutableStateFlow<CommentAim?>(null)

    /** The comment a link asked for (`#c-<code>`), until its card has shown it ([aimed]). */
    // @feature:comments.links
    val aim: StateFlow<CommentAim?> = _aim.asStateFlow()

    /**
     * A link to task [task] was opened (in the app, or from outside): to its comment [code], or
     * (none) to the task, and a comment an earlier link asked for isn't any more.
     */
    fun aimAt(task: String, code: String?) {
        _aim.value = code?.let { CommentAim(task, it) }
    }

    /** The comment asked for was shown, or won't come: not asked for again. */
    fun aimed() {
        _aim.value = null
    }

    /**
     * Where [url] leads, read off the main thread; null without a core, or when the records
     * weren't read in time (a start that takes that long: the link is dropped, as on the web
     * before its data).
     */
    suspend fun resolve(url: String): LinkPlace? = withContext(Dispatchers.Default) {
        val input = JSONObject().put("url", url).toString()
        repeat(LOAD_TRIES) {
            val place = screens.link(input)?.let { LinkPlace.parse(JSONObject(it)) } ?: return@withContext null
            if (!place.loading) return@withContext place
            // (The core reads every record once at the start: a cold start's link waits for it.)
            delay(LOAD_WAIT_MS)
        }
        null
    }

    /**
     * Opens [place]: its routes on top of the stack ([fresh]: in its place, so back leaves the app)
     * and its task's card. False when it's nothing the app opens (not one of ours, or a view it has
     * no page for without a task).
     */
    fun open(place: LinkPlace, fresh: Boolean): Boolean {
        if (place.unknown) {
            onUnknown()
            return true
        }
        val routes = place.routes()
        if (routes.isEmpty() && place.row == null) return false
        nav.open(routes, fresh)
        val task = place.task
        val aim = if (task != null && place.comment != null) CommentAim(task, place.comment) else null
        _aim.value = aim
        _arrival.value = LinkArrived(place.row, aim, place.id.takeIf { place.view == "habits" })
        return true
    }

    /** Reads [url] and opens it ([resolve], [open]); false when nothing opened. */
    suspend fun open(url: String, fresh: Boolean): Boolean {
        val place = resolve(url) ?: return false
        return open(place, fresh)
    }

    /** Opens list [list] by its ID (a widget's tap), as its own link does. */
    // @feature:capture.list-widget
    suspend fun openList(list: String, fresh: Boolean): Boolean = share(list, null, null)?.let { open(it, fresh) } ?: false

    /** The link to share of list [list], or of its task [task], on [server] (null: local data, the default server's). */
    suspend fun share(list: String, task: String?, server: String?): String? = withContext(Dispatchers.Default) {
        val input = JSONObject().put("list", list).put("task", task ?: JSONObject.NULL).put("server", server ?: JSONObject.NULL)
        screens.shareLink(input.toString())?.let { ShareLink.parse(JSONObject(it)).url }
    }

    private companion object {
        const val LOAD_TRIES = 200
        const val LOAD_WAIT_MS = 50L
    }
}

/** A link that opened a place, the task whose card goes over it and the comment asked for there, or the routine whose details do. Not a data class: the same link again is another one. */
@Immutable
class LinkArrived(val task: TaskRow?, val aim: CommentAim? = null, val routine: String? = null)

/** A comment a link asked for: comment [code] (the link's `#c-<code>`) of task [task] (its id). */
@Immutable
data class CommentAim(val task: String, val code: String)
