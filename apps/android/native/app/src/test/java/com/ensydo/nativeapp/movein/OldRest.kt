package com.ensydo.nativeapp.movein

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.shared.Vault
import javax.crypto.spec.SecretKeySpec

/** Runs [test] with a profile here of which the move left [n] entries behind; it gets the sentence a question has to say. */
fun withOldRest(n: Int, test: (String) -> Unit) {
    val app = ApplicationProvider.getApplicationContext<Application>()
    Vault.testKey = SecretKeySpec(ByteArray(32) { 7 }, "AES")
    MoveGate.successor = { true }
    try {
        MoveGate.settle(app, n.toLong(), DeviceKeys(app).localProfile().userId)
        test(app.resources.getQuantityString(R.plurals.move_in_only_there, n, n))
    } finally {
        MoveGate.forget()
        MoveGate.successor = { false }
        Vault.testKey = null
    }
}
