package com.ensydo.nativeapp.screens.share

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The core's members screen read into the Share sheet's people, in the core's order. */
@RunWith(RobolectricTestRunner::class)
class SharePeopleModelTest {
    @Test
    fun the_rows_come_in_the_cores_order_with_what_the_user_may_do() {
        val p = SharePeople.parse(SharePeopleFixtures.owner())
        assertFalse(p.loading || p.failed)
        assertEquals(listOf("u1", "u2", "a1", "u4"), p.people.map { it.id })
        assertEquals(listOf(PersonRole.Owner, PersonRole.Editor, PersonRole.Editor, PersonRole.InvitedToWatch), p.people.map { it.role })
        val bob = p.people[1]
        assertTrue(bob.keyChanged && bob.canMakeOwner && bob.canRemove)
        assertEquals("BB", bob.avatar.letters)
        assertTrue(p.people[0].me && p.people[0].avatar.you)
        assertNull(p.people[2].email)
        assertTrue(p.people[3].invited)
        assertEquals(listOf(SharePending("p1", "erin@example.com", admin = false, canWithdraw = true, looks = false, canSetRole = true)), p.pending)
        assertEquals(listOf(false, true, true, true), p.people.map { it.canSetRole })
        assertEquals(listOf(false, false, false, true), p.people.map { it.looks })
        assertFalse(p.canLeave)
    }

    @Test
    fun before_the_first_answer_it_is_loading_and_offline_it_failed() {
        val empty = """{"screen":"members","list":"l1","people":[],"pending":[],"canLeave":true,"watching":true,"ownerName":null}"""
        val loading = SharePeople.parse(JSONObject(empty).put("fetch", "loading"))
        assertTrue(loading.loading && loading.canLeave && loading.watching)
        assertNull(loading.ownerName)
        assertTrue(SharePeople.parse(JSONObject(empty).put("fetch", "failed")).failed)
    }
}
