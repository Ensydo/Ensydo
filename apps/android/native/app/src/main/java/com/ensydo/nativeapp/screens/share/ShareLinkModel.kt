package com.ensydo.nativeapp.screens.share

import androidx.compose.runtime.Immutable
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.ScreenViewModel
import com.ensydo.nativeapp.screens.list.ListLook
import com.ensydo.nativeapp.screens.list.listKey
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject

/** A list's view-only link as the core's `shareLink` screen says it. */
@Immutable
data class ShareLinkModel(
    val owner: Boolean,
    val offline: Boolean,
    /** The server has said how the link is (not just the last sync). */
    val answered: Boolean,
    val on: Boolean,
    /** The link's address: the owner's only. It opens the list, so it's never logged. */
    val url: String?,
    val expiresAt: String?,
    val opens: Int?,
    val lastOpenedAt: String?,
    /** `list` or `board`, as the owner picked for the link. */
    val layout: String?,
) {
    // The address stays out of logs.
    override fun toString() = "ShareLinkModel(on=$on, owner=$owner)"

    companion object {
        fun parse(json: JSONObject): ShareLinkModel {
            val link = json.getJSONObject("link")
            fun text(key: String) = if (link.isNull(key)) null else link.optString(key).ifEmpty { null }
            return ShareLinkModel(
                owner = json.optBoolean("owner"),
                offline = json.optBoolean("offline"),
                answered = json.optString("fetch").let { it == "ready" || it == "refreshing" },
                on = link.optBoolean("on"),
                url = text("url"),
                expiresAt = text("expiresAt"),
                opens = if (link.isNull("opens")) null else link.optInt("opens"),
                lastOpenedAt = text("lastOpenedAt"),
                layout = text("layout"),
            )
        }
    }
}

/** A change to the link: on its way ([busy]), or ended refused or cut off ([failed]). */
@Immutable
data class LinkChange(val busy: Boolean = false, val failed: Boolean = false)

/**
 * The view-only link of list [listId] in its Share sheet: the core's `shareLink` screen (the core
 * asks the server itself while it's shown), and the view links feature's events.
 */
class ShareLinkViewModel(screens: ScreenSource, private val listId: String) :
    ScreenViewModel<ShareLinkModel>(screens, JSONObject().put("screen", "shareLink").put("list", listId).toString()) {

    private val _listLayout = MutableStateFlow("list")

    /** How this device shows the list (`list` or `board`): what a new link shows, until picked. */
    val listLayout: StateFlow<String> = _listLayout.asStateFlow()

    private val _change = MutableStateFlow(LinkChange())
    val change: StateFlow<LinkChange> = _change.asStateFlow()

    private var listWatch: AutoCloseable? = null

    init {
        // Subscribed at once (undispatched), before anything is sent, so no end is missed.
        viewModelScope.launch(Dispatchers.Default, start = CoroutineStart.UNDISPATCHED) {
            screens.viewLinksDone.collect(::ended)
        }
    }

    /** A change of this list's link ended (the screen's own `load`s aren't changes). */
    private fun ended(json: String) {
        val done = JSONObject(json)
        val call = done.optJSONObject("call") ?: return
        if (call.optString("list") != listId || call.optString("call") == "load") return
        _change.value = LinkChange(failed = done.optJSONObject("result")?.optString("outcome") == "failed")
    }

    override fun parse(json: JSONObject) = ShareLinkModel.parse(json)

    /** Reads how the list shows here: [look]'s layout, else the list's own (the core's list screen). */
    fun readLayout(look: () -> ListLook) {
        if (listWatch != null) return
        val changes = MutableStateFlow(0L)
        listWatch = AutoCloseable {}
        viewModelScope.launch(Dispatchers.Default) {
            val mine = look()
            mine.layout?.let {
                _listLayout.value = it
                return@launch
            }
            val key = listKey(listId, mine)
            listWatch = screens.watch(key) { changes.update { it + 1 } }
            changes.collectLatest {
                screens.read(key)?.let { json -> JSONObject(json).optString("layout").takeIf(String::isNotEmpty)?.let { _listLayout.value = it } }
            }
        }
    }

    fun create(days: Int?, layout: String) = event("create") { put("expiresInDays", days ?: JSONObject.NULL).put("layout", layout) }

    fun setExpiry(days: Int?) = event("setExpiry") { put("expiresInDays", days ?: JSONObject.NULL) }

    fun setLayout(layout: String) = event("setLayout") { put("layout", layout) }

    fun turnOff() = event("turnOff") { this }

    private fun event(name: String, fill: JSONObject.() -> JSONObject) {
        val now = System.currentTimeMillis()
        _change.value = LinkChange(busy = true)
        screens.send { JSONObject().put("feature", "viewLinks").put("event", name).put("now", now).put("list", listId).fill() }
    }

    override fun onCleared() {
        listWatch?.close()
        super.onCleared()
    }
}
