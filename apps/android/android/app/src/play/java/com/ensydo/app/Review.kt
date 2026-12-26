package com.ensydo.app

import android.app.Activity
import com.ensydo.shared.Installer
import com.google.android.play.core.review.ReviewManagerFactory

/**
 * The store review prompt in the Play build: Google's In-App Review API, its own card over the
 * app (BSEQ5pHl). Never our own question first (Google forbids review
 * gating). The web code decides when (review-prompt.ts); Play decides whether the card shows (its
 * own quota) and never says whether it did. Only when Play installed the app (Installer).
 */
object Review {
    const val BUILD = true

    /** `done`: "launched" (the flow ran, shown or not), "unavailable" or "failed" */
    fun ask(a: Activity, done: (String) -> Unit) {
        if (!Installer.fromPlay(a)) return done("unavailable")
        val manager = ReviewManagerFactory.create(a)
        manager.requestReviewFlow().addOnCompleteListener { request ->
            if (!request.isSuccessful) return@addOnCompleteListener done("failed")
            manager.launchReviewFlow(a, request.result).addOnCompleteListener { done("launched") }
        }
    }
}
