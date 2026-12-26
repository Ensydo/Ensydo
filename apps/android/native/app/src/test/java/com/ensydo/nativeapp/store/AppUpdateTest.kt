package com.ensydo.nativeapp.store

import java.io.IOException
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** Which newer version is offered, and when Play's screen comes by itself (the web's play-update.test.ts and update.test.ts). */
@RunWith(RobolectricTestRunner::class)
class AppUpdateTest {
    private val hour = 60 * 60_000L
    private val minute = 60_000L

    private fun play(state: String, immediate: Boolean = true) = JSONObject().put("state", state).put("versionCode", 9).put("immediate", immediate)

    private fun release(n: String, draft: Boolean = false, pre: Boolean = false, url: String = "https://example.org/$n") =
        """{"tag_name":"$n","html_url":"$url","draft":$draft,"prerelease":$pre}"""

    // @feature:platform.update
    @Test
    fun aNewVersionIsOfferedAndOneLeftHalfWayGoesOn() {
        val now = 10 * hour
        assertEquals(PlayPlan.Offer, AppUpdate.playPlan(play("available"), now, null, null))
        assertEquals(PlayPlan.None, AppUpdate.playPlan(play("available", immediate = false), now, null, null))
        assertEquals(PlayPlan.None, AppUpdate.playPlan(play("current"), now, null, null))
        assertEquals("at a start", PlayPlan.Resume, AppUpdate.playPlan(play("inProgress"), now, null, null))
        assertEquals("back from a file picker", PlayPlan.None, AppUpdate.playPlan(play("inProgress"), now, null, 5 * minute - 1))
        assertEquals("back after a while", PlayPlan.Resume, AppUpdate.playPlan(play("inProgress"), now, null, 5 * minute))
        assertEquals("shown just now", PlayPlan.None, AppUpdate.playPlan(play("inProgress"), now, now - hour + 1, 10 * minute))
        assertEquals(PlayPlan.Resume, AppUpdate.playPlan(play("inProgress"), now, now - hour, 10 * minute))
    }

    // @feature:platform.update
    @Test
    fun theNewestReleaseAboveThisOne() {
        val all = listOf(release("android-12"), release("android-14"), release("android-99", draft = true), release("android-98", pre = true), release("v7"), release("android-13"))
        assertEquals("https://example.org/android-14", AppUpdate.newerRelease("[${all.joinToString(",")}]", 12))
        assertNull(AppUpdate.newerRelease("[${all.joinToString(",")}]", 14))
        assertNull("not a page", AppUpdate.newerRelease("[${release("android-14", url = "intent://x")}]", 1))
        assertNull("in the clear", AppUpdate.newerRelease("[${release("android-14", url = "http://example.org/x")}]", 1))
        assertNull(AppUpdate.newerRelease("""{"error":"x"}""", 1))
        assertNull(AppUpdate.newerRelease("", 1))
    }

    private class Asked(val state: JSONObject, val json: String? = null, installed: Int = 12) {
        var time = 100 * 60 * 60_000L
        val servers = mutableListOf<String>()
        var resumed = 0
        val updates = AppUpdate({ state }, { servers += it; json ?: throw IOException("offline") }, installed, { time })
        fun check(server: String? = null, away: Long? = null) = runBlocking { updates.check(server, away) { resumed++ } }
        val offer get() = updates.offer.value
    }

    // @feature:platform.update
    @Test
    fun onlyAnAppPlayDidntInstallAsksTheReleases() {
        val ours = Asked(play("unavailable"), "[${release("android-14")}]")
        ours.check("https://tasks.example")
        assertEquals(UpdateOffer.Release("https://example.org/android-14"), ours.offer)
        assertEquals(listOf("https://tasks.example"), ours.servers)
        ours.check()
        assertEquals("not again so soon", 1, ours.servers.size)
        ours.time += 10 * minute
        ours.check()
        assertEquals("without an account, the app's own server", "https://app.ensydo.com", ours.servers.last())

        val plays = Asked(play("available"), "[${release("android-14")}]")
        plays.check()
        assertEquals(UpdateOffer.Play, plays.offer)
        assertEquals(emptyList<String>(), plays.servers)
        val failed = Asked(play("failed"), "[${release("android-14")}]")
        failed.check()
        assertNull(failed.offer)
        assertEquals(emptyList<String>(), failed.servers)
        // A local build, or the app beside the Capacitor app.
        val local = Asked(play("unavailable"), "[${release("android-14")}]", installed = 1)
        local.check()
        assertEquals(emptyList<String>(), local.servers)
    }

    // @feature:platform.update
    @Test
    fun offlineNothingHappens() {
        val off = Asked(play("unavailable"))
        off.check()
        assertNull(off.offer)
        assertNull(runBlocking { off.updates.find(null) })
    }

    // @feature:platform.update
    @Test
    fun anUpdateLeftHalfWayGoesOnOncePerHour() {
        val half = Asked(play("inProgress"))
        half.check()
        half.check(away = hour / 2)
        assertEquals(1, half.resumed)
        half.time += hour
        half.check(away = hour / 2)
        assertEquals(2, half.resumed)
    }

    // @feature:sync.update-required
    @Test
    fun updateTappedLooksForOneNow() {
        val ours = Asked(play("unavailable"), "[${release("android-14")}]")
        ours.check()
        ours.time += 1
        assertEquals(UpdateOffer.Release("https://example.org/android-14"), runBlocking { ours.updates.find(null) })
        assertEquals(UpdateOffer.Play, runBlocking { Asked(play("inProgress")).updates.find(null) })
        assertNull(runBlocking { Asked(play("current")).updates.find(null) })
    }
}
