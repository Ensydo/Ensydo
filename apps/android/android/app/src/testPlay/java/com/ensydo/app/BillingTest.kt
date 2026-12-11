package com.ensydo.app

import com.android.billingclient.api.BillingClient.BillingResponseCode
import com.android.billingclient.api.Purchase
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class BillingTest : AppTest() {

    /** A purchase as Play hands it over (its JSON: purchaseState 0 purchased, 4 pending) */
    private fun purchase(state: Int, acknowledged: Boolean = false) = Purchase(
        """{"orderId":"GPA.1","packageName":"com.ensydo.app","productId":"sync",""" +
            """"productIds":["sync"],"purchaseTime":1,"purchaseState":$state,""" +
            """"purchaseToken":"tok-$state","obfuscatedAccountId":"acc-1",""" +
            """"acknowledged":$acknowledged,"autoRenewing":true}""",
        "sig",
    )

    @Test
    fun thePlayBuildSells() = assertTrue(Billing.BUILD)

    @Test
    fun aPurchaseGoesToTheWebCodeWithItsTokenAndAccount() {
        val r = Billing.sheetResult(BillingResponseCode.OK, listOf(purchase(0)))
        assertEquals("purchased", r.getString("result"))
        val p = r.getJSONArray("purchases").getJSONObject(0)
        assertEquals("tok-0", p.getString("token"))
        assertEquals("sync", p.getJSONArray("products").getString(0))
        assertEquals("acc-1", p.getString("accountId"))
        assertEquals("purchased", p.getString("state"))
        assertEquals(false, p.getBoolean("acknowledged"))
    }

    @Test
    fun aPendingPaymentIsNotPurchasedYet() =
        assertEquals("pending", Billing.sheetResult(BillingResponseCode.OK, listOf(purchase(4))).getString("result"))

    @Test
    fun closingTheSheetCancels() =
        assertEquals("cancelled", Billing.sheetResult(BillingResponseCode.USER_CANCELED, emptyList()).getString("result"))

    @Test
    fun anOwnedPlanSaysSo() =
        assertEquals("owned", Billing.sheetResult(BillingResponseCode.ITEM_ALREADY_OWNED, emptyList()).getString("result"))

    @Test
    fun noPlayServicesIsUnavailable() {
        val r = Billing.sheetResult(BillingResponseCode.BILLING_UNAVAILABLE, emptyList())
        assertEquals("failed", r.getString("result"))
        assertEquals("unavailable", r.getString("error"))
    }
}
