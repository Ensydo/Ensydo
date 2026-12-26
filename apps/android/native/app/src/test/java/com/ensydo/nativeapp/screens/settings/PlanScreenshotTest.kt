package com.ensydo.nativeapp.screens.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.plan.PlanBanners
import com.ensydo.nativeapp.plan.PlanBannersView
import com.ensydo.nativeapp.plan.PlanNotice
import com.ensydo.nativeapp.plan.PlanPage
import com.ensydo.nativeapp.plan.Said
import com.ensydo.nativeapp.plan.TrialDays
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.GreyPage
import com.ensydo.nativeapp.ui.LocalColors
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.After
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.util.TimeZone

/** The plan at the phone's 412 dp, light and dark: its banners, and Settings › Plan offering the trial and on it. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PlanScreenshotTest {
    private val day = 86_400_000L
    private val until = 1_798_761_600_000L
    private val zone = TimeZone.getDefault()

    @After
    fun tearDown() = TimeZone.setDefault(zone)

    private fun capture(name: String, body: @Composable () -> Unit) {
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"))
        captureRoboImage("screenshots/$name.png") {
            EnsydoTheme {
                GreyPage {
                    Column(Modifier.fillMaxWidth().background(LocalColors.current.background).padding(vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) { body() }
                }
            }
        }
    }

    private val shared = PlanNotice("plan-shared", Said("notice_shared_paused"), Said("notice_shared_paused_detail"), false, null)

    /** No plan: the trial's offer, beside a problem. */
    private val offer = PlanBannersView(
        listOf(PlanNotice("plan-sync", Said("notice_sync_offer"), Said("notice_sync_offer_detail", days = 14), true, "trial"), shared),
        {},
        {},
    )

    /** On the trial: its end, beside a problem. */
    private val ends = PlanBannersView(
        listOf(PlanNotice("plan-trial-ends", Said("notice_trial_ends", date = until), Said("notice_trial_ends_play"), true, null), shared),
        {},
        {},
    )

    private val offered = PlanPage(
        listOf(Said("plan_none")),
        Said("plan_none_desc"),
        null,
        null,
        Said("sync_trial_go", days = 14) to Said("sync_trial_note_play", date = until),
    )

    private val onTrial = PlanPage(
        listOf(Said("plan_free_until", date = until)),
        Said("plan_trial_play"),
        TrialDays(3, until - 14 * day, until, 786),
        Said("plan_trial_after", date = until),
        null,
    )

    // @feature:billing.plan-notices
    @Test
    @Config(qualifiers = "w412dp-h400dp-xxhdpi")
    fun bannersLight() = capture("plan-banners-light") { PlanBanners(offer, Modifier.padding(horizontal = 8.dp)) }

    // @feature:billing.plan-notices
    @Test
    @Config(qualifiers = "w412dp-h400dp-night-xxhdpi")
    fun bannersDark() = capture("plan-banners-dark") { PlanBanners(ends, Modifier.padding(horizontal = 8.dp)) }

    // @feature:billing.trial
    @Test
    @Config(qualifiers = "w412dp-h600dp-xxhdpi")
    fun offerLight() = capture("plan-offer-light") { PlanSettings(PlanSettingsView(offered)) }

    // @feature:billing.trial
    @Test
    @Config(qualifiers = "w412dp-h600dp-night-xxhdpi")
    fun offerDark() = capture("plan-offer-dark") { PlanSettings(PlanSettingsView(offered, failed = true)) }

    // @feature:billing.plan
    @Test
    @Config(qualifiers = "w412dp-h800dp-xxhdpi")
    fun trialLight() = capture("plan-trial-light") { PlanSettings(PlanSettingsView(onTrial)) }

    // @feature:billing.plan
    @Test
    @Config(qualifiers = "w412dp-h800dp-night-xxhdpi")
    fun trialDark() = capture("plan-trial-dark") { PlanSettings(PlanSettingsView(onTrial)) }
}
