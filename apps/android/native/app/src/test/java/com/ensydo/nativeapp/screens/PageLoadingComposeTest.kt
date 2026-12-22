package com.ensydo.nativeapp.screens

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.today.TodayContent
import com.ensydo.nativeapp.screens.today.TodayModel
import com.ensydo.nativeapp.screens.today.sampleToday
import com.ensydo.nativeapp.screens.upcoming.UpcomingContent
import com.ensydo.nativeapp.screens.upcoming.UpcomingModel
import com.ensydo.nativeapp.screens.upcoming.sampleUpcoming
import com.ensydo.nativeapp.screens.view.ViewPageContent
import com.ensydo.nativeapp.screens.view.ViewPageModel
import com.ensydo.nativeapp.screens.view.sampleTagView
import com.ensydo.nativeapp.screens.view.viewEmpty
import com.ensydo.nativeapp.screens.view.viewHead
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Test
import org.robolectric.annotation.Config

/** Today, Upcoming and a view with no frame from the core yet show a list's spinner; empty ones and failed ones don't (SGDiVQ6Z). */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class PageLoadingComposeTest : NotesComposeTest() {
    private fun spinners(page: @Composable () -> Unit): Int {
        rule.setContent { EnsydoTheme { page() } }
        return count("page-loading")
    }

    @Composable
    private fun Today(state: ScreenState<TodayModel>) =
        TodayContent(state, remember { Chrome() }, rememberLazyListState(), {}, { _, _ -> })

    @Composable
    private fun Upcoming(state: ScreenState<UpcomingModel>) =
        UpcomingContent(state, remember { Chrome() }, rememberLazyListState(), {}, { _, _ -> })

    @Composable
    private fun Anytime(state: ScreenState<ViewPageModel>) =
        ViewPageContent(state, viewHead(Route.ViewKind.Anytime), viewEmpty(Route.ViewKind.Anytime), "route-anytime", remember { Chrome() }, rememberLazyListState(), {}, { _, _ -> })

    // @feature:lists.loading
    @Test
    fun todayWaitingShowsTheSpinner() = assertEquals(1, spinners { Today(ScreenState.Loading) })

    // @feature:lists.loading
    @Test
    fun upcomingWaitingShowsTheSpinner() = assertEquals(1, spinners { Upcoming(ScreenState.Loading) })

    // @feature:lists.loading
    @Test
    fun aViewWaitingShowsTheSpinner() = assertEquals(1, spinners { Anytime(ScreenState.Loading) })

    // @feature:lists.loading
    @Test
    fun anEmptyTodayShowsNoSpinner() = assertEquals(0, spinners { Today(ScreenState.Ready(sampleToday.copy(groups = emptyList()))) })

    // @feature:lists.loading
    @Test
    fun anEmptyUpcomingShowsNoSpinner() = assertEquals(0, spinners { Upcoming(ScreenState.Ready(sampleUpcoming.copy(parts = emptyList()))) })

    // @feature:lists.loading
    @Test
    fun anEmptyViewShowsNoSpinner() = assertEquals(0, spinners { Anytime(ScreenState.Ready(sampleTagView.copy(parts = emptyList()))) })

    // @feature:lists.loading
    @Test
    fun aFailedPageShowsNoSpinner() = assertEquals(0, spinners { Today(ScreenState.Failed) })
}
