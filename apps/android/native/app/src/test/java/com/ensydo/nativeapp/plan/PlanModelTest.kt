package com.ensydo.nativeapp.plan

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The core's plan (crates/ensydo-core `features/plan.rs`, `Call::Plan`) read into Kotlin values, and its texts. */
@RunWith(RobolectricTestRunner::class)
class PlanModelTest {
    // @feature:billing.plan
    @Test
    fun readsTheBannersThePageAndTheTrialsStart() {
        val view = PlanView.parse(
            JSONObject(
                """
                {"notices":[
                  {"key":"plan-sync","message":{"message":"notice_sync_offer"},"detail":{"message":"notice_sync_offer_detail","days":14},"offer":true,"action":"trial"},
                  {"key":"plan-trial-ends","message":{"message":"notice_trial_ends","date":1798761600000},"detail":{"message":"notice_trial_ends_play"},"offer":true}
                ],
                "page":{"status":[{"message":"plan_free_until","date":1798761600000}],"desc":{"message":"plan_trial_play"},
                  "trial":{"left":3,"since":1797552000000,"until":1798761600000,"progress":786},
                  "after":{"message":"plan_trial_after","date":1798761600000}},
                "trial":"started"}
                """,
            ),
        )
        assertEquals(listOf("plan-sync", "plan-trial-ends"), view.notices.map { it.key })
        assertEquals(PlanNotice("plan-sync", Said("notice_sync_offer"), Said("notice_sync_offer_detail", days = 14), true, "trial"), view.notices[0])
        assertEquals(Said("notice_trial_ends", date = 1798761600000), view.notices[1].message)
        assertNull(view.notices[1].action)
        val page = checkNotNull(view.page)
        assertEquals(listOf(Said("plan_free_until", date = 1798761600000)), page.status)
        assertEquals(Said("plan_trial_play"), page.desc)
        assertEquals(TrialDays(3, 1797552000000, 1798761600000, 786), page.trial)
        assertEquals(Said("plan_trial_after", date = 1798761600000), page.after)
        assertNull(page.offer)
        assertEquals(TrialStart.Started, view.trial)
    }

    // @feature:billing.trial
    @Test
    fun readsTheTrialsOffer() {
        val page = PlanView.parse(
            JSONObject(
                """
                {"notices":[],"page":{"status":[{"message":"plan_none"}],"desc":{"message":"plan_none_desc"},
                  "offer":{"go":{"message":"sync_trial_go","days":14},"note":{"message":"sync_trial_note_play","date":1798761600000}}},
                 "trial":"refused"}
                """,
            ),
        )
        assertEquals(Said("sync_trial_go", days = 14) to Said("sync_trial_note_play", date = 1798761600000), page.page?.offer)
        assertEquals(Said("plan_none_desc"), page.page?.desc)
        assertEquals(TrialStart.Refused, page.trial)
    }

    // @feature:billing.trial
    @Test
    fun readsWhenTheServerCopyGoes() {
        assertEquals("2027-02-01T00:00:00.000Z", PlanView.parse(JSONObject("""{"notices":[],"deletes":"2027-02-01T00:00:00.000Z"}""")).deletes)
        assertNull(PlanView.parse(JSONObject("""{"notices":[],"deletes":null}""")).deletes)
        assertNull(PlanView.parse(JSONObject("""{"notices":[]}""")).deletes)
    }

    // @feature:billing.plan
    @Test
    fun withoutBillingThereIsNothing() {
        val view = PlanView.parse(JSONObject("""{"notices":[]}"""))
        assertEquals(PlanView(), view)
    }

    /** Every message the core names for the plan (`features/plan.rs`) has its text here. */
    // @feature:billing.plan
    @Test
    fun everyMessageTheCoreSaysHasItsText() {
        val missing = listOf(
            "notice_free_ends", "notice_free_ends_detail", "notice_payment_failed", "notice_payment_failed_detail",
            "notice_shared_paused", "notice_shared_paused_detail", "notice_sync_none", "notice_sync_offer",
            "notice_sync_offer_detail", "notice_sync_paused", "notice_sync_paused_play", "notice_trial_ends",
            "notice_trial_ends_play", "notice_trial_paused_play", "plan_ends", "plan_ends_play", "plan_free",
            "plan_free_admin", "plan_free_given", "plan_free_until", "plan_month", "plan_none", "plan_none_desc",
            "plan_paid_play", "plan_past_due", "plan_paused", "plan_paused_desc", "plan_renews", "plan_trial_after",
            "plan_trial_after_short", "plan_trial_play", "plan_year", "sync_trial_go", "sync_trial_note_play",
        ).filter { saidRes(it) == null }
        assertEquals(emptyList<String>(), missing)
    }
}
