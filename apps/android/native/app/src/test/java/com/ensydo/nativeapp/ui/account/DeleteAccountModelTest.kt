package com.ensydo.nativeapp.ui.account

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The core's Delete account screen (crates/ensydo-core `screens/delete_account.rs`) read into Kotlin values, and its key. */
@RunWith(RobolectricTestRunner::class)
class DeleteAccountModelTest {
    // @feature:account.delete
    @Test
    fun readsTheListsTheirHeirsAndWhatTheDeleteSends() {
        val json = """{"screen":"deleteAccount","lists":[
            {"id":"l1","name":"Groceries","heirs":[{"id":"u2","name":"bob"},{"id":"u3","name":"carol"}],"to":"u3"},
            {"id":"l2","name":"","heirs":[{"id":"u4","name":"dave"}],"to":null}
          ],"handovers":[{"list":"l1","to":"u3"},{"list":"l2","to":null}],"fetch":"ready","ready":true}"""
        val m = DeleteAccountModel.parse(JSONObject(json))
        assertEquals(
            listOf(
                HandoverRow("l1", "Groceries", listOf(Heir("u2", "bob"), Heir("u3", "carol")), "u3"),
                HandoverRow("l2", "", listOf(Heir("u4", "dave")), null),
            ),
            m.lists,
        )
        assertEquals(listOf(Handover("l1", "u3"), Handover("l2", null)), m.handovers)
        assertTrue(m.ready)
        assertFalse(m.failed)
        val offline = DeleteAccountModel.parse(JSONObject("""{"screen":"deleteAccount","lists":[],"handovers":[],"fetch":"failed","ready":false}"""))
        assertTrue(offline.failed && !offline.ready)
    }

    // @feature:account.delete
    @Test
    fun theKeyCarriesThePicks() {
        assertEquals("""{"screen":"deleteAccount"}""", DeleteAccountViewModel.key(emptyList()))
        assertEquals(
            """{"screen":"deleteAccount","picks":[{"list":"l1","to":"u3"},{"list":"l2","to":null}]}""",
            DeleteAccountViewModel.key(listOf(Handover("l1", "u3"), Handover("l2", null))),
        )
    }
}
