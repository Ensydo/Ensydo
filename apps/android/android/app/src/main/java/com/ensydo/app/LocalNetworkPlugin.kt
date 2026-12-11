package com.ensydo.app

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Build
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import java.net.Inet4Address
import java.net.InetSocketAddress
import java.net.Socket
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Ask's model on a home computer from the phone (t0eCIQXR; web `lib/ai/lan.ts`):
 *
 * - `scan`: finds computers on this Wi-Fi that answer on the given ports (Ollama's 11434, LM
 *   Studio's 1234). They don't announce themselves, so it tries every address of the subnet (at
 *   most the /24 around the phone). Only on the person's tap in Settings › AI, only on Wi-Fi or
 *   Ethernet (never mobile data), on that network itself even while a VPN is on.
 * - `request`: one plain-http request to such a computer (LanHttp: private addresses only), not
 *   over mobile data unless a VPN carries it (a carrier's NAT uses private-looking addresses too).
 *   `cancel` closes it (Ask closed, a find that took too long).
 *
 * Android 17 asks for the local network (ACCESS_LOCAL_NETWORK, the Nearby devices group) from
 * apps that target it; before that the INTERNET permission covers it, so it's asked only then.
 */
@CapacitorPlugin(
    name = "LocalNetwork",
    permissions = [Permission(alias = "localNetwork", strings = [LocalNetworkPlugin.ACCESS_LOCAL_NETWORK])],
)
class LocalNetworkPlugin : Plugin() {

    private val requests = Executors.newCachedThreadPool()
    private val open = ConcurrentHashMap<String, Socket>()
    /** Cancelled before their socket was made (it's closed as it's made) */
    private val cancelled = ConcurrentHashMap.newKeySet<String>()

    private val cm get() = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager

    private fun asksForLocalNetwork() =
        Build.VERSION.SDK_INT >= 37 && context.applicationInfo.targetSdkVersion >= 37

    @PluginMethod
    fun scan(call: PluginCall) {
        if (asksForLocalNetwork() && getPermissionState("localNetwork") != PermissionState.GRANTED) {
            requestPermissionForAlias("localNetwork", call, "scanAllowed")
            return
        }
        scanNow(call)
    }

    @PermissionCallback
    private fun scanAllowed(call: PluginCall) {
        if (getPermissionState("localNetwork") != PermissionState.GRANTED) {
            call.resolve(JSObject().put("network", "denied").put("hosts", JSArray()))
            return
        }
        scanNow(call)
    }

    /** The phone's Wi-Fi or Ethernet itself (not a VPN over it), if it's on one */
    private fun localNetwork(): Network? {
        @Suppress("DEPRECATION")
        return cm.allNetworks.firstOrNull { n ->
            val caps = cm.getNetworkCapabilities(n) ?: return@firstOrNull false
            !caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) &&
                (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))
        }
    }

    private fun scanNow(call: PluginCall) {
        val ports = call.getArray("ports")?.toList<Any>()?.mapNotNull { (it as? Number)?.toInt() }.orEmpty()
        val timeout = call.getInt("timeoutMs") ?: 400
        requests.execute {
            val network = localNetwork()
            val own = network?.let { cm.getLinkProperties(it) }?.linkAddresses
                ?.firstOrNull { it.address is Inet4Address && !it.address.isLoopbackAddress }
            if (network == null || own == null) {
                call.resolve(JSObject().put("network", if (cm.activeNetwork == null) "none" else "other").put("hosts", JSArray()))
                return@execute
            }
            val address = own.address as Inet4Address
            val targets = LanHttp.hosts(address, own.prefixLength)
            // Each try mostly waits on a timeout: many at once, still a few seconds in all. Through
            // the Wi-Fi's own sockets, so a VPN that takes all traffic doesn't carry them away.
            val pool = Executors.newFixedThreadPool(64)
            val found = java.util.Collections.synchronizedList(mutableListOf<Pair<String, Int>>())
            for (host in targets) for (port in ports) {
                pool.execute {
                    try {
                        network.socketFactory.createSocket().use { it.connect(InetSocketAddress(host, port), timeout) }
                        found.add(host.hostAddress!! to port)
                    } catch (_: Exception) {
                    }
                }
            }
            pool.shutdown()
            pool.awaitTermination(60, TimeUnit.SECONDS)
            val hosts = JSArray()
            for ((h, p) in found.sortedWith(compareBy({ it.second }, { it.first }))) {
                hosts.put(JSObject().put("host", h).put("port", p))
            }
            call.resolve(
                JSObject().put("network", "local").put("address", address.hostAddress).put("hosts", hosts),
            )
        }
    }

    @PluginMethod
    fun request(call: PluginCall) {
        val url = call.getString("url") ?: return call.reject("No url")
        val id = call.getString("id")
        val method = call.getString("method") ?: "GET"
        val body = call.getString("body")
        val headerObj = call.getObject("headers") ?: JSObject()
        val headers = headerObj.keys().asSequence().associateWith { headerObj.getString(it).orEmpty() }
        val timeout = call.getInt("timeoutMs") ?: 300_000
        requests.execute {
            try {
                val caps = cm.activeNetwork?.let { cm.getNetworkCapabilities(it) }
                if (caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) &&
                    !caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
                ) {
                    throw LanHttp.Refused("Not over mobile data: connect to your Wi-Fi")
                }
                val reply = LanHttp.request(url, method, headers, body, 3000, timeout) { s ->
                    if (id != null) {
                        open[id] = s
                        if (cancelled.remove(id)) s.close()
                    }
                }
                call.resolve(JSObject().put("status", reply.status).put("body", reply.body))
            } catch (e: LanHttp.Refused) {
                call.reject(e.message, "refused")
            } catch (e: Exception) {
                call.reject(e.message ?: e.javaClass.simpleName, "unreachable")
            } finally {
                id?.let { open.remove(it) }
            }
        }
    }

    /** Stops a request under way: its socket closes, the request ends as unreachable */
    @PluginMethod
    fun cancel(call: PluginCall) {
        call.getString("id")?.let { id ->
            val s = open.remove(id)
            if (s != null) runCatching { s.close() } else cancelled.add(id)
        }
        call.resolve()
    }

    override fun handleOnDestroy() {
        open.values.forEach { runCatching { it.close() } }
        requests.shutdownNow()
        super.handleOnDestroy()
    }

    companion object {
        /** Manifest.permission.ACCESS_LOCAL_NETWORK (API 37), by name: the SDK we build with is 36 */
        const val ACCESS_LOCAL_NETWORK = "android.permission.ACCESS_LOCAL_NETWORK"
    }
}
