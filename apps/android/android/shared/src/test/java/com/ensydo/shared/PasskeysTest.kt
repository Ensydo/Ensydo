package com.ensydo.shared

import androidx.credentials.exceptions.CreateCredentialCancellationException
import androidx.credentials.exceptions.CreateCredentialNoCreateOptionException
import androidx.credentials.exceptions.CreateCredentialUnknownException
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialUnknownException
import androidx.credentials.exceptions.NoCredentialException
import androidx.credentials.exceptions.domerrors.InvalidStateError
import androidx.credentials.exceptions.publickeycredential.CreatePublicKeyCredentialDomException
import org.junit.Assert.assertEquals
import org.junit.Test

/** Credential Manager's failures as the apps' codes (the web's PasskeyCancelled and PasskeyFailed). */
class PasskeysTest {
    @Test
    fun creatingOne() {
        assertEquals("cancelled", Passkeys.createCode(CreateCredentialCancellationException()))
        assertEquals("none", Passkeys.createCode(CreateCredentialNoCreateOptionException()))
        assertEquals("exists", Passkeys.createCode(CreatePublicKeyCredentialDomException(InvalidStateError())))
        assertEquals("failed", Passkeys.createCode(CreateCredentialUnknownException()))
    }

    @Test
    fun usingOne() {
        assertEquals("cancelled", Passkeys.getCode(GetCredentialCancellationException()))
        assertEquals("none", Passkeys.getCode(NoCredentialException()))
        assertEquals("failed", Passkeys.getCode(GetCredentialUnknownException()))
    }
}
