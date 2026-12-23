package com.ensydo.nativeapp.screens.today

import android.content.Context
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.RouteScope
import com.ensydo.nativeapp.screens.list.PrefsListStore
import com.ensydo.nativeapp.screens.routines.RoutineLayerViewModel
import com.ensydo.nativeapp.screens.smart.PrefsSmartLookStore
import com.ensydo.nativeapp.ui.BarShape
import com.ensydo.nativeapp.ui.LocalBarShape

/** The today routes, registered with App.kt's Destination ([RouteScope]). */
fun RouteScope.todayRoutes() {
    on<Route.Today> {
        val trial = LocalBarShape.current == BarShape.Five
        val context = LocalContext.current.applicationContext
        TodayScreen(
            // The routines' fold is kept with the lists' folded sections; Today's look on this device (4jaNp1Lu).
            vm = LocalContext.current.let { context -> viewModel { TodayViewModel(vm.screens, PrefsListStore(context), PrefsSmartLookStore(context), tasksAdded = vm.addEnds.added) } },
            // @feature:habits.today-strip
            routines = viewModel { RoutineLayerViewModel(vm.screens, vm.shareAsks) },
            local = state.session == null || state.localProfile,
            onAllRoutines = if (trial) ({ vm.nav.go(Route.Routines) }) else null,
            hint = if (trial) viewModel { RoutineHintViewModel(vm.screens, RoutineHintStore { context.getSharedPreferences(RoutineHintStore.PREFS, Context.MODE_PRIVATE) }) } else null,
            ui = ui,
            onOpenTask = onOpenTask,
            onCheck = onCheck,
            onDrop = vm::dropToday,
            onDropColumn = vm::dropColumn,
            onReschedule = vm::reschedule,
        )
    }
}
