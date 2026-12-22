package com.ensydo.nativeapp.screens.settings

import com.ensydo.nativeapp.screens.search.Ago
import com.ensydo.nativeapp.ui.account.DeviceName
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** Settings › API keys & agents read from the core's `Done` (access-done.json, written by the core's test). */
@RunWith(RobolectricTestRunner::class)
class AccessModelTest {
    private val done = JSONArray(javaClass.getResource("/access-done.json")!!.readText()).let { a ->
        List(a.length()) { AccessDone.parse(a.getJSONObject(it))!! }
    }

    // @feature:settings.api-keys
    @Test
    fun readsTheKeysWithTheirNamesAndWhenTheyWereMade() {
        val keys = done.first { it.call == "apiKeys" }
        assertNull(keys.agent)
        val list = (keys.outcome as AccessOutcome.Keys).keys
        assertEquals(1, list.size)
        assertEquals("Backup script", list[0].name)
        assertEquals(Ago(1, Ago.Unit.Hour), list[0].created)
        assertFalse(list[0].usedEver)
    }

    // @feature:settings.agents
    @Test
    fun readsTheAgentsWithTheMachinesTheyreOn() {
        val agents = (done.first { it.call == "agents" }.outcome as AccessOutcome.Agents).agents
        assertEquals(1, agents.size)
        assertEquals("Build bot", agents[0].name)
        assertEquals(1, agents[0].sessions.size)
        assertTrue(agents[0].sessions[0].name is DeviceName)
    }

    // @feature:settings.api-keys
    @Test
    fun aFailureKeepsItsCode() {
        val last = done.last()
        assertEquals("addApiKey", last.call)
        assertEquals(AccessOutcome.Failed("too_many_api_keys"), last.outcome)
    }

    // @feature:settings.agents
    @Test
    fun aKeyOrCodeStaysOutOfTheLogs() {
        val key = AccessOutcome.parse(JSONObject().put("outcome", "keyAdded").put("id", "k1").put("key", "ensydo_key_secret"))
        assertEquals("ensydo_key_secret", (key as AccessOutcome.KeyAdded).key)
        assertFalse(key.toString().contains("secret"))
        val code = AccessOutcome.parse(JSONObject().put("outcome", "paired").put("code", "ABCD-1234").put("expiresAt", "2026-12-22T12:00:00Z"))
        assertFalse(code.toString().contains("ABCD"))
        assertNull(AccessDone.parse(JSONObject().put("op", "other")))
    }
}
