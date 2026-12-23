package com.ensydo.nativeapp.ui

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** Quick edit's model as the core's `quickEdit` screen gives it. */
@RunWith(RobolectricTestRunner::class)
class QuickEditModelTest {
    // @feature:tasks.quick-edit
    @Test
    fun parsesTheCoresGroups() {
        val m = QuickEditModel.parse(
            JSONObject(
                """{"screen":"quickEdit","groups":[
                {"kind":"when","options":[{"id":"today","name":null,"current":true},{"id":"week","name":null,"current":false}]},
                {"kind":"section","options":[{"id":"s:","name":null,"current":false},{"id":"s:a","name":"","current":true}]}]}""",
            ),
        )
        assertEquals(listOf("when", "section"), m.groups.map { it.kind })
        assertEquals(QuickOption("today", null, true), m.groups[0].options[0])
        assertEquals(QuickOption("s:a", "", true), m.groups[1].options[1])
        assertEquals("""{"screen":"quickEdit","id":"t1"}""", QuickEditModel.key("t1"))
    }
}
