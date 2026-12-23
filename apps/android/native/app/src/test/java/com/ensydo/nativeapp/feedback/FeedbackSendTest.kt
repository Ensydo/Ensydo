package com.ensydo.nativeapp.feedback

import com.ensydo.nativeapp.core.SyncNote
import com.ensydo.nativeapp.core.syncNote
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** Send feedback's event for the core, and its end as the app reads it; org.json is Robolectric's. */
@RunWith(RobolectricTestRunner::class)
class FeedbackSendTest {
    // @feature:feedback.send
    @Test
    fun theCoresEventCarriesWhatTheFormSends() {
        val device = FeedbackDevice("2026.12.3", "Android 15 (Android app)", "Pixel 8", "de (de-DE)")
        val json = FeedbackDraft("Hi", "de", device, " me@example.com ").event(7, "https://app.ensydo.com", "", true)
        assertEquals("feedback", json.getString("feature"))
        assertEquals("send", json.getString("event"))
        assertEquals(7L, json.getLong("now"))
        assertEquals("https://app.ensydo.com", json.getString("server"))
        assertEquals("", json.getString("home"))
        assertTrue(json.getBoolean("local"))
        assertEquals("Hi", json.getString("text"))
        assertEquals("de", json.getString("locale"))
        assertEquals("me@example.com", json.getString("email"))
        val d = json.getJSONObject("device")
        assertEquals(listOf("2026.12.3", "Android 15 (Android app)", "Pixel 8", "de (de-DE)"), listOf("version", "platform", "device", "language").map(d::getString))
        // Off, and no address: neither goes.
        val bare = FeedbackDraft("Hi", "en", null, null).event(7, "https://app.ensydo.com", "https://app.ensydo.com", false)
        assertFalse(bare.has("device"))
        assertFalse(bare.has("email"))
        assertFalse(bare.has("screenshot"))
        // No model: no `device` in the device info.
        assertFalse(device.copy(device = null).toJson().has("device"))
    }

    // @feature:feedback.send
    @Test
    fun theCoresEndIsSentLaterOrRefused() {
        fun read(json: String) = syncNote(JSONObject(json))
        assertEquals(SyncNote.Feedback("sent"), read("""{"op":"done","call":{"call":"feedback","outcome":"sent"},"error":null}"""))
        assertEquals(SyncNote.Feedback("refused"), read("""{"op":"done","call":{"call":"feedback","outcome":"refused"}}"""))
        // A flow that couldn't start (no engine): later.
        assertEquals(SyncNote.Feedback("later"), read("""{"op":"done","call":{"call":"feedback","outcome":"later"},"error":"the engine isn't open"}"""))
        assertEquals(FeedbackSend.Sent, FeedbackSend.of("sent"))
        assertEquals(FeedbackSend.Refused, FeedbackSend.of("refused"))
        assertEquals(FeedbackSend.Later, FeedbackSend.of("later"))
        assertEquals(FeedbackSend.Kept, FeedbackSend.of("kept"))
    }

    // @feature:feedback.thread
    @Test
    fun theCoresThreads() {
        val note = syncNote(JSONObject("""{"op":"done","error":null,"call":{"call":"feedbackThreads","unread":["a"],"threads":[
            {"id":"a","status":"fixed","fixedIn":"2026.12.4","createdAt":"2026-12-20T09:12:00.000Z","messages":[
              {"id":"a","team":false,"text":"Hi","at":"2026-12-20T09:12:00.000Z","waiting":false,"failed":false,"screenshot":true,"error":false},
              {"id":"b","team":true,"text":"Fixed","at":"2026-12-21T09:12:00.000Z","waiting":false,"failed":false,"screenshot":false,"error":false}]},
            {"id":"c","status":"waiting","fixedIn":null,"createdAt":"2026-12-19T09:12:00.000Z","messages":[]}]}}""")) as SyncNote.Threads
        val (a, c) = note.threads!!.threads
        assertEquals("2026.12.4", a.fixedIn)
        assertTrue(a.unread)
        assertEquals(listOf(false, true), a.messages.map { it.team })
        assertTrue(a.messages[0].screenshot)
        assertEquals(null, c.fixedIn)
        assertFalse(c.unread)
        assertTrue(note.threads!!.unread)
        // One that failed changes nothing.
        assertEquals(null, (syncNote(JSONObject("""{"op":"done","error":"x","call":{"call":"feedbackThreads","unread":[],"threads":[]}}""")) as SyncNote.Threads).threads)
    }

    // @feature:feedback.send
    @Test
    fun addressesAndServers() {
        assertTrue(feedbackEmailOk(""))
        assertTrue(feedbackEmailOk(" anna@mail.example.com "))
        assertFalse(feedbackEmailOk("anna@example"))
        assertFalse(feedbackEmailOk("anna example.com"))
        assertTrue(sameServer("https://App.Ensydo.com/", "https://app.ensydo.com"))
        assertFalse(sameServer("", "https://app.ensydo.com"))
        assertFalse(sameServer("https://tasks.example.org", "https://app.ensydo.com"))
    }
}
