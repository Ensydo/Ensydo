package com.ensydo.nativeapp.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class RawJsonTest {
    /** A batch as the core writes one: a payload's key order and number spelling must survive. */
    private val batch = """[{"id":3,"effect":{"effect":"storage","op":"putIfUnchanged","rows":[{"record":""" +
        """{"payload":{"z":1.50,"a":"x]},\"y","n":1e3},"ciphertext":{"${'$'}bytes":[0,4]}}}]}},""" +
        """{"id":null,"effect":{"effect":"render"}} ]"""

    @Test
    fun splitsABatchIntoItsRequestsAsWritten() {
        val requests = RawJson.elements(batch)
        assertEquals(2, requests.size)
        assertEquals("3", RawJson.field(requests[0], "id"))
        val effect = RawJson.field(requests[0], "effect")!!
        // Byte for byte: no reordering, no 1.50 → 1.5, the escaped quote and bracket in a string kept.
        assertEquals(
            """{"effect":"storage","op":"putIfUnchanged","rows":[{"record":{"payload":{"z":1.50,"a":"x]},\"y","n":1e3},""" +
                """"ciphertext":{"${'$'}bytes":[0,4]}}}]}""",
            effect,
        )
        assertEquals("null", RawJson.field(requests[1], "id"))
        assertEquals("""{"effect":"render"}""", RawJson.field(requests[1], "effect"))
    }

    @Test
    fun readsEmptyArraysAndMissingFields() {
        assertEquals(emptyList<String>(), RawJson.elements(" [ ] "))
        assertNull(RawJson.field("""{"a":1}""", "b"))
        assertNull(RawJson.field("{}", "b"))
        assertEquals("true", RawJson.field("""{ "a" : [1,{"b":2}] , "c" : true }""", "c"))
    }

    @Test(expected = IllegalArgumentException::class)
    fun refusesWhatIsntAnArray() {
        RawJson.elements("""{"a":1}""")
    }
}
