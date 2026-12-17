package com.ensydo.nativeapp.screens.card

import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.CardScreen
import com.ensydo.nativeapp.screens.CardViewModel
import com.ensydo.nativeapp.screens.RouteScope

/** The card routes, registered with App.kt's Destination ([RouteScope]). */
fun RouteScope.cardRoutes() {
    on<Route.Card> { route ->
        CardScreen(viewModel { CardViewModel(vm.screens, route) }, onBack = { vm.nav.back() })
    }
}
