package com.ensydo.nativeapp.store

import android.app.Activity
import android.content.Context
import com.android.billingclient.api.BillingClient
import com.android.billingclient.api.BillingClient.BillingResponseCode
import com.android.billingclient.api.BillingClient.ProductType
import com.android.billingclient.api.BillingClientStateListener
import com.android.billingclient.api.BillingFlowParams
import com.android.billingclient.api.BillingFlowParams.SubscriptionUpdateParams.ReplacementMode
import com.android.billingclient.api.BillingResult
import com.android.billingclient.api.PendingPurchasesParams
import com.android.billingclient.api.ProductDetails
import com.android.billingclient.api.Purchase
import com.android.billingclient.api.QueryProductDetailsParams
import com.android.billingclient.api.QueryPurchasesParams
import org.json.JSONArray
import org.json.JSONObject

/**
 * Ensydo Sync bought in the Play build (H4wPz55r): Google Play Billing,
 * thin on purpose, as in the Capacitor app. No screen buys yet: the plan page (VGdZPQAR) will pick
 * the price and the offer (the web's lib/store/google-play.ts) and send the purchase token to the
 * server (POST /api/billing/verify), which checks it with Google and acknowledges it. Here: Play's products with their offers and localized prices, the purchase
 * sheet, and the purchases this Google account holds. Play's subscriptions page is a link.
 */
object Billing {
    const val BUILD = true

    private var client: BillingClient? = null
    /** The purchase sheet's answer goes here (one sheet at a time) */
    private var sheet: ((JSONObject) -> Unit)? = null
    /** Product details from the last query: a purchase needs Play's own object */
    private val details = mutableMapOf<String, ProductDetails>()

    /** Calls waiting for the connection being set up (one setup at a time) */
    private val waiting = mutableListOf<(BillingClient?, String?) -> Unit>()

    /** Purchases that changed with no sheet open (a pending payment that went through) */
    var onUpdate: ((JSONObject) -> Unit)? = null

    @Synchronized
    private fun connect(context: Context, ready: (BillingClient?, String?) -> Unit) {
        val c = client ?: BillingClient.newBuilder(context.applicationContext)
            .setListener { result, purchases -> answer(result, purchases) }
            .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
            .enableAutoServiceReconnection()
            .build()
            .also { client = it }
        if (c.isReady) return ready(c, null)
        waiting.add(ready)
        // Already being set up: its answer goes to everyone waiting.
        if (waiting.size > 1) return
        c.startConnection(object : BillingClientStateListener {
            /** Play calls this again after a reconnect: only the first answer counts */
            private var answered = false

            override fun onBillingSetupFinished(result: BillingResult) {
                val calls = synchronized(this@Billing) {
                    if (answered) return
                    answered = true
                    waiting.toList().also { waiting.clear() }
                }
                val ok = result.responseCode == BillingResponseCode.OK
                for (r in calls) if (ok) r(c, null) else r(null, failure(result.responseCode))
            }

            override fun onBillingServiceDisconnected() {}
        })
    }

    private fun answer(result: BillingResult, purchases: List<Purchase>?) {
        val done = sheet
        sheet = null
        val out = sheetResult(result.responseCode, purchases.orEmpty())
        if (done != null) done(out)
        else if (result.responseCode == BillingResponseCode.OK) onUpdate?.invoke(out)
    }

    /** `{ products: [{ product, basePlan, offerId, tags, phases }] }`, or `{ error }` */
    fun products(context: Context, ids: List<String>, done: (JSONObject) -> Unit) {
        connect(context) { c, error ->
            if (c == null) return@connect done(JSONObject().put("error", error))
            val params = QueryProductDetailsParams.newBuilder().setProductList(
                ids.distinct().map {
                    QueryProductDetailsParams.Product.newBuilder()
                        .setProductId(it).setProductType(ProductType.SUBS).build()
                },
            ).build()
            c.queryProductDetailsAsync(params) { result, res ->
                if (result.responseCode != BillingResponseCode.OK)
                    return@queryProductDetailsAsync done(JSONObject().put("error", failure(result.responseCode)))
                val out = JSONArray()
                for (p in res.productDetailsList) {
                    details[p.productId] = p
                    for (o in p.subscriptionOfferDetails.orEmpty()) out.put(offerJson(p.productId, o))
                }
                done(JSONObject().put("products", out))
            }
        }
    }

    private fun offerJson(product: String, o: ProductDetails.SubscriptionOfferDetails): JSONObject {
        val phases = JSONArray()
        for (ph in o.pricingPhases.pricingPhaseList)
            phases.put(
                JSONObject()
                    .put("micros", ph.priceAmountMicros)
                    .put("currency", ph.priceCurrencyCode)
                    .put("formatted", ph.formattedPrice)
                    .put("period", ph.billingPeriod)
                    .put("cycles", ph.billingCycleCount),
            )
        return JSONObject()
            .put("product", product)
            .put("basePlan", o.basePlanId)
            .put("offerId", o.offerId ?: JSONObject.NULL)
            .put("tags", JSONArray(o.offerTags))
            .put("phases", phases)
    }

    /**
     * Opens Play's purchase sheet for `product`'s `basePlan` (and `offerId`, a free-trial offer),
     * for the billing account `accountId` (Play's obfuscatedAccountId: the server checks it).
     * `oldToken`: a plan bought here before, replaced now (month → year; Play credits what's left).
     * Answers `sheetResult`'s object once the sheet closes.
     */
    fun buy(
        activity: Activity,
        product: String,
        basePlan: String,
        offerId: String?,
        accountId: String,
        oldToken: String?,
        done: (JSONObject) -> Unit,
    ) {
        connect(activity) { c, error ->
            if (c == null) return@connect done(JSONObject().put("result", "failed").put("error", error))
            val p = details[product]
                ?: return@connect done(JSONObject().put("result", "failed").put("error", "unknown_product"))
            val offer = p.subscriptionOfferDetails.orEmpty()
                .firstOrNull { it.basePlanId == basePlan && it.offerId == offerId }
                ?: return@connect done(JSONObject().put("result", "failed").put("error", "unknown_offer"))
            val params = BillingFlowParams.newBuilder()
                .setProductDetailsParamsList(
                    listOf(
                        BillingFlowParams.ProductDetailsParams.newBuilder()
                            .setProductDetails(p).setOfferToken(offer.offerToken).build(),
                    ),
                )
                .setObfuscatedAccountId(accountId)
            if (oldToken != null)
                params.setSubscriptionUpdateParams(
                    BillingFlowParams.SubscriptionUpdateParams.newBuilder()
                        .setOldPurchaseToken(oldToken)
                        .setSubscriptionReplacementMode(ReplacementMode.WITH_TIME_PRORATION)
                        .build(),
                )
            activity.runOnUiThread {
                sheet?.invoke(JSONObject().put("result", "cancelled"))
                sheet = done
                val launched = c.launchBillingFlow(activity, params.build())
                if (launched.responseCode != BillingResponseCode.OK) answer(launched, null)
            }
        }
    }

    /** The subscriptions this Google account holds in this app: `{ purchases }` or `{ error }` */
    fun purchases(context: Context, done: (JSONObject) -> Unit) {
        connect(context) { c, error ->
            if (c == null) return@connect done(JSONObject().put("error", error))
            c.queryPurchasesAsync(
                QueryPurchasesParams.newBuilder().setProductType(ProductType.SUBS).build(),
            ) { result, list ->
                if (result.responseCode != BillingResponseCode.OK)
                    return@queryPurchasesAsync done(JSONObject().put("error", failure(result.responseCode)))
                done(JSONObject().put("purchases", JSONArray(list.map(::purchaseJson))))
            }
        }
    }

    /** What the sheet came to: "purchased", "pending", "cancelled", "owned" or "failed" */
    fun sheetResult(code: Int, purchases: List<Purchase>): JSONObject {
        val out = JSONObject().put("purchases", JSONArray(purchases.map(::purchaseJson)))
        return when (code) {
            BillingResponseCode.OK -> out.put(
                "result",
                if (purchases.any { it.purchaseState == Purchase.PurchaseState.PURCHASED }) "purchased"
                else if (purchases.isNotEmpty()) "pending"
                else "failed",
            )
            BillingResponseCode.USER_CANCELED -> out.put("result", "cancelled")
            BillingResponseCode.ITEM_ALREADY_OWNED -> out.put("result", "owned")
            else -> out.put("result", "failed").put("error", failure(code))
        }
    }

    fun purchaseJson(p: Purchase): JSONObject = JSONObject()
        .put("token", p.purchaseToken)
        .put("products", JSONArray(p.products))
        .put("state", if (p.purchaseState == Purchase.PurchaseState.PURCHASED) "purchased" else "pending")
        .put("acknowledged", p.isAcknowledged)
        .put("accountId", p.accountIdentifiers?.obfuscatedAccountId ?: JSONObject.NULL)

    private fun failure(code: Int): String = when (code) {
        BillingResponseCode.BILLING_UNAVAILABLE, BillingResponseCode.FEATURE_NOT_SUPPORTED -> "unavailable"
        BillingResponseCode.SERVICE_UNAVAILABLE, BillingResponseCode.SERVICE_DISCONNECTED,
        BillingResponseCode.NETWORK_ERROR -> "offline"
        BillingResponseCode.ITEM_UNAVAILABLE -> "unknown_product"
        else -> "error_$code"
    }
}
