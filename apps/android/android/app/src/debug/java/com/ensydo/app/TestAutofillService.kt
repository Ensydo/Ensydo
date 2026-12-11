package com.ensydo.app

import android.app.assist.AssistStructure
import android.os.CancellationSignal
import android.service.autofill.AutofillService
import android.service.autofill.FillCallback
import android.service.autofill.FillRequest
import android.service.autofill.SaveCallback
import android.service.autofill.SaveRequest
import android.util.Log
import androidx.annotation.RequiresApi

/**
 * Debug builds only: an autofill service that fills nothing and logs, per field, the web domain
 * and hints a password manager would see (tag `EnsydoAutofill`). Turn it on with
 * `adb shell settings put secure autofill_service com.ensydo.app/.TestAutofillService` (README.md,
 * "Password managers").
 */
@RequiresApi(26)
class TestAutofillService : AutofillService() {

    override fun onFillRequest(request: FillRequest, cancellation: CancellationSignal, callback: FillCallback) {
        val structure = request.fillContexts.last().structure
        for (i in 0 until structure.windowNodeCount) log(structure.getWindowNodeAt(i).rootViewNode)
        callback.onSuccess(null)
    }

    override fun onSaveRequest(request: SaveRequest, callback: SaveCallback) = callback.onSuccess()

    private fun log(node: AssistStructure.ViewNode) {
        val hints = node.autofillHints
        if (node.webDomain != null || hints != null) {
            Log.i(TAG, "field domain=${node.webDomain} hints=${hints?.joinToString(",")}")
        }
        for (i in 0 until node.childCount) log(node.getChildAt(i))
    }

    private companion object {
        const val TAG = "EnsydoAutofill"
    }
}
