package com.ensydo.nativeapp.ui.account

import com.ensydo.nativeapp.core.AccountNote
import com.ensydo.nativeapp.core.accountResult
import com.ensydo.nativeapp.screens.search.Ago
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The core's device list (crates/ensydo-core `features/account/devices.rs`) read into Kotlin values. */
@RunWith(RobolectricTestRunner::class)
class DevicesModelTest {
    // @feature:account.logout-others
    @Test
    fun readsTheCoresDevicesInItsOrder() {
        val json = """{"outcome":"sessions","sessions":[],"devices":{"rows":[
            {"id":"s1","name":{"kind":"browser","browser":"Firefox","os":"Android"},"mobile":true,"current":true,"active":null,"created":{"count":3,"unit":"day"}},
            {"id":"s2","name":{"kind":"browser","browser":null,"os":null},"mobile":false,"current":false,"active":{"count":5,"unit":"minute"},"created":{"count":2,"unit":"hour"}},
            {"id":"s3","name":{"kind":"extension","browser":"Chrome"},"mobile":false,"current":false,"active":null,"created":null},
            {"id":"s4","name":{"kind":"app"},"mobile":true,"current":false,"active":null,"created":null},
            {"id":"s5","name":{"kind":"cli"},"mobile":false,"current":false,"active":null,"created":null},
            {"id":"s6","name":{"kind":"unknown"},"mobile":false,"current":false,"active":null,"created":null}
          ],"others":4}}"""
        val note = accountResult(JSONObject(json)) as AccountNote.Sessions
        val d = note.devices
        assertEquals(listOf("s1", "s2", "s3", "s4", "s5", "s6"), d.rows.map { it.id })
        assertEquals(4, d.others)
        assertEquals(
            listOf(
                DeviceName.Browser("Firefox", "Android"),
                DeviceName.Browser(null, null),
                DeviceName.Extension("Chrome"),
                DeviceName.App,
                DeviceName.Cli,
                DeviceName.Unknown,
            ),
            d.rows.map { it.name },
        )
        val first = d.rows[0]
        assertEquals(true, first.current)
        assertEquals(true, first.mobile)
        assertEquals(null, first.active)
        assertEquals(Ago(3, Ago.Unit.Day), first.created)
        assertEquals(Ago(5, Ago.Unit.Minute), d.rows[1].active)
    }

    // @feature:account.privacy-note
    @Test
    fun readsWhatTheServerSaysAboutItself() {
        val note = accountResult(
            JSONObject("""{"outcome":"instance","info":{"operatorName":"Ada","operatorEmail":null,"telemetry":"none","usageStats":true,"email":false,"fcm":false}}"""),
        )
        assertEquals(AccountNote.Instance(InstanceInfo("Ada", null, "none", usageStats = true, email = false, fcm = false)), note)
    }

    // @feature:settings.privacy-security
    @Test
    fun readsWhetherTheServerTakesUsageStatistics() {
        assertEquals(
            AccountNote.Telemetry(available = true, on = false, usageStats = true),
            accountResult(JSONObject("""{"outcome":"telemetry","available":true,"on":false,"usageStats":true}""")),
        )
        // A change says nothing of them: what was read stays.
        assertEquals(AccountNote.Telemetry(available = true, on = true), accountResult(JSONObject("""{"outcome":"telemetry","available":true,"on":true}""")))
    }

    // @feature:account.logout-others
    @Test
    fun readsHowManySessionsEnded() {
        assertEquals(AccountNote.SessionsEnded(2), accountResult(JSONObject("""{"outcome":"revoked","ended":2}""")))
        assertEquals(AccountNote.Failed("unreachable"), accountResult(JSONObject("""{"outcome":"failed","code":"unreachable"}""")))
    }
}
