package com.ensydo.nativeapp.screens.bins

import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenViewModel
import org.json.JSONObject

/** The Archive's or the Trash's lists ([route]), parsed off the main thread into [BinModel]s. */
class BinViewModel(screens: ScreenSource, route: Route.Bin) : ScreenViewModel<BinModel>(screens, route.coreKey) {
    override fun parse(json: JSONObject) = BinModel.parse(json)
}
