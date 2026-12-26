package com.ensydo.nativeapp.watch

import android.content.Context
import android.net.Uri
import com.ensydo.nativeapp.R
import com.ensydo.wear.ListenerService
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.common.api.GoogleApi
import com.google.android.gms.common.data.AbstractDataBuffer
import com.google.android.gms.common.data.DataHolder
import com.google.android.gms.tasks.Task
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.Asset
import com.google.android.gms.wearable.CapabilityClient
import com.google.android.gms.wearable.CapabilityInfo
import com.google.android.gms.wearable.DataClient
import com.google.android.gms.wearable.DataEvent
import com.google.android.gms.wearable.DataEventBuffer
import com.google.android.gms.wearable.DataItem
import com.google.android.gms.wearable.DataItemAsset
import com.google.android.gms.wearable.DataItemBuffer
import com.google.android.gms.wearable.MessageClient
import com.google.android.gms.wearable.MessageEvent
import com.google.android.gms.wearable.Node
import com.google.android.gms.wearable.NodeClient
import com.google.android.gms.wearable.PutDataRequest
import com.google.android.gms.wearable.Wearable
import java.io.IOException
import java.util.concurrent.ConcurrentSkipListMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CopyOnWriteArraySet
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadow.api.Shadow

/**
 * In Google's Data Layer's place, between a phone and a watch ([WatchTogetherTest]): it carries paths
 * and bytes and nothing else, and keeps to what Google documents. An item is there for a watch that
 * comes back later, one put again unchanged isn't told, and holds 100 KB at most
 * (developer.android.com/training/wearables/data/data-items); a message only goes to a phone in reach.
 * Not here: one that Google's library reports as sent and the phone's app never gets. The watch lets go
 * of what was sent, so that one is lost, as it always was with this watch app.
 */
class Air(private val c: Context, private val phone: WearService, private val watch: ListenerService) {
    /** What was put, by path: the bytes as the phone's Google library wrote them. */
    val items = ConcurrentSkipListMap<String, ByteArray>()

    /** What of it got to the watch: what it reads when it opens. */
    private val onTheWatch = ConcurrentSkipListMap<String, ByteArray>()

    /** Every message that went, in order. */
    val messages = CopyOnWriteArrayList<Pair<String, ByteArray>>()

    /** What either app's service threw: on a device it would have crashed that app, here its caller may catch it. */
    val crashes = CopyOnWriteArrayList<Throwable>()

    /** The two are in reach of each other. */
    @Volatile
    var inReach = true
        private set

    /** The next message to each of these paths arrives, but the watch doesn't hear that it did. */
    val losesAnswerTo = CopyOnWriteArraySet<String>()

    /** The phone is there, without the app on it. */
    @Volatile
    var withoutTheApp = false

    private val untold = mutableSetOf<String>()

    fun away() {
        inReach = false
    }

    /** Back in reach: the watch gets the items it missed, and hears that the phone is there. */
    fun back() {
        inReach = true
        val missed = synchronized(this) { untold.toList().also { untold.clear() } }
        if (missed.isNotEmpty()) tell(missed)
        onAThread { watch.onCapabilityChanged(phones()) }
    }

    private fun tell(paths: List<String>) = onAThread {
        for (p in paths) onTheWatch[p] = items.getValue(p)
        watch.onDataChanged(rows<DataEventBuffer>(paths.map(::event)))
    }

    /** As the listener services get them: not on the main thread, one after the other. */
    private fun onAThread(work: () -> Unit) {
        var failed: Throwable? = null
        Thread(work).apply { setUncaughtExceptionHandler { _, e -> failed = e } }.apply { start() }.join()
        failed?.let {
            crashes += it
            throw it
        }
    }

    private fun item(path: String): DataItem {
        val bytes = onTheWatch.getValue(path)
        return object : DataItem {
            override fun getUri(): Uri = Uri.parse("wear://phone$path")
            override fun getData() = bytes
            override fun getAssets(): Map<String, DataItemAsset> = emptyMap()
            override fun setData(data: ByteArray?) = no()
            override fun freeze() = this
            override fun isDataValid() = true
        }
    }

    private fun event(path: String): DataEvent {
        val item = item(path)
        return object : DataEvent {
            override fun getType() = DataEvent.TYPE_CHANGED
            override fun getDataItem() = item
            override fun freeze() = this
            override fun isDataValid() = true
        }
    }

    private val here = object : Node {
        override fun getId() = "phone"
        override fun getDisplayName() = "Phone"
        override fun isNearby() = true
    }

    private fun phones(): CapabilityInfo {
        return object : CapabilityInfo {
            // What the phone's app says of itself in its resources.
            override fun getName(): String = c.resources.getStringArray(R.array.android_wear_capabilities).single()
            override fun getNodes(): Set<Node> = if (inReach && !withoutTheApp) setOf(here) else emptySet()
        }
    }

    val data = object : DataClient(c, GoogleApi.Settings.DEFAULT_SETTINGS) {
        override fun putDataItem(r: PutDataRequest): Task<DataItem> {
            val path = r.uri.path!!
            val bytes = r.data!!
            if (bytes.size > 100 * 1024) return Tasks.forException(IOException("too large: ${bytes.size}"))
            val changed = !bytes.contentEquals(items[path])
            items[path] = bytes
            if (changed && inReach) tell(listOf(path)) else if (changed) synchronized(this@Air) { untold += path }
            return Tasks.forResult(null)
        }

        override fun getDataItems(): Task<DataItemBuffer> = Tasks.forResult(rows<DataItemBuffer>(onTheWatch.keys.map(::item)))
        override fun getDataItems(uri: Uri) = no()
        override fun getDataItems(uri: Uri, filter: Int) = no()
        override fun getDataItem(uri: Uri) = no()
        override fun deleteDataItems(uri: Uri) = no()
        override fun deleteDataItems(uri: Uri, filter: Int) = no()
        override fun getFdForAsset(a: Asset) = no()
        override fun getFdForAsset(a: DataItemAsset) = no()
        override fun addListener(l: OnDataChangedListener) = no()
        override fun addListener(l: OnDataChangedListener, uri: Uri, filter: Int) = no()
        override fun removeListener(l: OnDataChangedListener) = no()
    }

    val message = object : MessageClient(c, GoogleApi.Settings.DEFAULT_SETTINGS) {
        override fun sendMessage(node: String, path: String, bytes: ByteArray?): Task<Int> {
            if (!inReach || withoutTheApp || node != "phone") return Tasks.forException(IOException("not in reach"))
            messages += path to (bytes ?: ByteArray(0))
            onAThread {
                phone.onMessageReceived(object : MessageEvent {
                    override fun getRequestId() = messages.size
                    override fun getPath() = path
                    override fun getData() = bytes ?: ByteArray(0)
                    override fun getSourceNodeId() = "watch"
                })
            }
            if (losesAnswerTo.remove(path)) {
                return Tasks.forException(IOException("cut off"))
            }
            return Tasks.forResult(messages.size)
        }

        override fun sendRequest(node: String, path: String, bytes: ByteArray?) = no()
        override fun addListener(l: OnMessageReceivedListener) = no()
        override fun addListener(l: OnMessageReceivedListener, uri: Uri, filter: Int) = no()
        override fun removeListener(l: OnMessageReceivedListener) = no()
        override fun addRpcService(s: RpcService, path: String) = no()
        override fun addRpcService(s: RpcService, path: String, node: String) = no()
        override fun removeRpcService(s: RpcService) = no()
    }

    val capability = object : CapabilityClient(c, GoogleApi.Settings.DEFAULT_SETTINGS) {
        override fun getCapability(name: String, filter: Int): Task<CapabilityInfo> {
            val all = phones()
            return Tasks.forResult(
                if (name == all.name) {
                    all
                } else {
                    object : CapabilityInfo {
                        override fun getName() = name
                        override fun getNodes(): Set<Node> = emptySet()
                    }
                },
            )
        }

        override fun getAllCapabilities(filter: Int) = no()
        override fun addListener(l: OnCapabilityChangedListener, name: String) = no()
        override fun addListener(l: OnCapabilityChangedListener, uri: Uri, filter: Int) = no()
        override fun addLocalCapability(name: String) = no()
        override fun removeListener(l: OnCapabilityChangedListener) = no()
        override fun removeListener(l: OnCapabilityChangedListener, name: String) = no()
        override fun removeLocalCapability(name: String) = no()
    }

    val node = object : NodeClient(c, GoogleApi.Settings.DEFAULT_SETTINGS) {
        override fun getConnectedNodes(): Task<List<Node>> = Tasks.forResult(if (inReach) listOf(here) else emptyList())
        override fun getLocalNode() = no()
        override fun getNodeId(name: String) = no()
        override fun getCompanionPackageForNode(node: String) = no()
    }

    private fun no(): Nothing = throw UnsupportedOperationException("neither app uses this")

    companion object {
        lateinit var now: Air
    }
}

/** Both apps get [Air] from Google's library. */
@Implements(Wearable::class)
object ShadowWearable {
    @JvmStatic
    @Implementation
    fun getDataClient(c: Context): DataClient = Air.now.data

    @JvmStatic
    @Implementation
    fun getMessageClient(c: Context): MessageClient = Air.now.message

    @JvmStatic
    @Implementation
    fun getCapabilityClient(c: Context): CapabilityClient = Air.now.capability

    @JvmStatic
    @Implementation
    fun getNodeClient(c: Context): NodeClient = Air.now.node
}

/** A phone with Play services. */
@Implements(GoogleApiAvailability::class)
class ShadowPlayServices {
    @Implementation
    fun isGooglePlayServicesAvailable(c: Context): Int = ConnectionResult.SUCCESS
}

/**
 * Google's list of items or events, holding [rows]: the real one reads them from a class that the
 * desktop's Java refuses to load (DataHolder, as Google's build wrote its constructor).
 */
@Implements(AbstractDataBuffer::class)
open class ShadowRows {
    var rows: List<Any> = emptyList()

    @Implementation
    fun iterator(): Iterator<Any> = rows.iterator()

    @Implementation
    fun release() = Unit
}

@Implements(DataItemBuffer::class)
class ShadowItems : ShadowRows() {
    @Implementation
    @Suppress("FunctionName", "UNUSED_PARAMETER")
    fun __constructor__(rows: DataHolder?) = Unit
}

@Implements(DataEventBuffer::class)
class ShadowEvents : ShadowRows() {
    @Implementation
    @Suppress("FunctionName", "UNUSED_PARAMETER")
    fun __constructor__(rows: DataHolder?) = Unit
}

private inline fun <reified B : AbstractDataBuffer<*>> rows(rows: List<Any>): B =
    Shadow.newInstance(B::class.java, arrayOf(DataHolder::class.java), arrayOf(null)).also { Shadow.extract<ShadowRows>(it).rows = rows }
