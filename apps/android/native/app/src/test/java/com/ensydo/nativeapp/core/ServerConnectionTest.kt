package com.ensydo.nativeapp.core

import android.app.Application
import android.content.pm.PackageManager
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.net.InetAddress

/** Which servers the app talks to, and the app's half of the link to the default one's website. */
@RunWith(RobolectricTestRunner::class)
class ServerConnectionTest {
    private fun open(url: String, vararg addresses: String) =
        serverConnection(url) { addresses.map(InetAddress::getByName).toTypedArray() }.url.toString()

    @Test
    fun plain_http_never_goes_to_the_internet() {
        for (to in listOf("93.184.216.34", "2606:2800:220:1::1")) {
            assertThrows(PlainHttpRefused::class.java) { open("http://tasks.example.com/api/login", to) }
        }
        assertTrue(plainHttpRefused("http://93.184.216.34/app-signin"))
        assertThrows(PlainHttpRefused::class.java) { Http("http://93.184.216.34", "token").send("GET", "/me") }
        // Android's client would go to the host, not to the phone itself.
        assertThrows(PlainHttpRefused::class.java) { open("http:///tasks.example.com/api", "127.0.0.1") }
        assertThrows(PlainHttpRefused::class.java) { SyncStream.http("http://93.184.216.34") { "token" }() }
    }

    // @feature:account.login-other-server
    @Test
    fun plain_http_reaches_a_server_at_home_and_https_any() {
        for (at in listOf("127.0.0.1", "10.0.2.2", "100.100.1.2", "fd00::5")) {
            assertEquals("http://home.lan:8080/api", open("http://home.lan:8080/api", at))
        }
        // A public IPv6 address beside its own one, as many have at home: only the own one is used.
        assertEquals("http://10.0.2.2:8080/api", open("http://home.lan:8080/api", "2606:2800:220:1::1", "10.0.2.2"))
        assertEquals("http://[fd00:0:0:0:0:0:0:5]/api", open("http://home.lan/api", "2606:2800:220:1::1", "fd00::5"))
        assertFalse(plainHttpRefused("http://127.0.0.1:8080/app-signin"))
        assertEquals("https://tasks.example.com/api", open("https://tasks.example.com/api", "93.184.216.34"))
    }

    // @feature:account.login-other-server
    @Test
    fun a_server_typed_without_https_gets_it() {
        for ((typed, server) in listOf(
            "tasks.example.com" to "https://tasks.example.com",
            " Tasks.Example.com/ " to "https://tasks.example.com",
            "tasks.example.com:8443" to "https://tasks.example.com:8443",
            "https://tasks.example.com:443/login" to "https://tasks.example.com",
            // At home too: http is what somebody types, not what is tried next.
            "10.0.2.2:8080" to "https://10.0.2.2:8080",
            "[fd00::5]:8080" to "https://[fd00::5]:8080",
            "http://10.0.2.2:8080/" to "http://10.0.2.2:8080",
            "http:///tasks.example.com" to "http://tasks.example.com",
            "Http://home.lan" to "http://home.lan",
            "" to "",
            "tasks.example.com:port" to "https://tasks.example.com:port",
        )) {
            assertEquals(server, typedServer(typed))
        }
        // http typed for a server on the internet stays http, so it is refused, not sent.
        assertThrows(PlainHttpRefused::class.java) { open(typedServer("http://tasks.example.com") + "/api/login", "93.184.216.34") }
    }

    /** Google Password Manager offers a website's passwords only where the app names the site too. */
    @Test
    fun the_app_names_the_website_whose_passwords_it_shares() {
        val app = ApplicationProvider.getApplicationContext<Application>()
        val meta = app.packageManager.getApplicationInfo(app.packageName, PackageManager.GET_META_DATA).metaData
        assertEquals(
            """[{"include": "https://app.ensydo.com/.well-known/assetlinks.json"}]""",
            app.getString(meta.getInt("asset_statements")),
        )
    }
}
