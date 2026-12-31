import AuthenticationServices
import CryptoKit
import EnsydoKit
import UIKit

/// iOS's passkey sheet.
///
/// An app may use a domain's passkeys only if each names the other: the app in its entitlements
/// (`webcredentials:<domain>`, which a paid Apple account signs), the domain's server in
/// `/.well-known/apple-app-site-association`. A server of the user's own is never among them: its
/// passkeys are used through the browser's sign-in.
// @feature:account.passkeys
struct SystemPasskeys: PasskeySheet {
  /// The servers whose domain names this app, and that the app is signed for. None yet; with the
  /// first one come its entitlement and the server's file.
  static let servers: Set<String> = []

  func serves(_ host: String) -> Bool { Launch.passkeys || Self.servers.contains(host) }

  func ask(_ ask: PasskeyAsk) async -> PasskeyAnswer { await Asking.answer(ask) }
}

/// One time the sheet is up. The controller holds its delegate weakly, so this holds itself until
/// iOS has answered.
@MainActor private final class Asking: NSObject, ASAuthorizationControllerDelegate,
  ASAuthorizationControllerPresentationContextProviding
{
  private var answered: CheckedContinuation<PasskeyAnswer, Never>?
  private var itself: Asking?

  static func answer(_ ask: PasskeyAsk) async -> PasskeyAnswer {
    await withCheckedContinuation { Asking().begin(ask, $0) }
  }

  private func begin(_ ask: PasskeyAsk, _ answered: CheckedContinuation<PasskeyAnswer, Never>) {
    self.answered = answered
    itself = self
    let controller = ASAuthorizationController(authorizationRequests: [Self.request(ask)])
    controller.delegate = self
    controller.presentationContextProvider = self
    controller.performRequests()
  }

  private static func request(_ ask: PasskeyAsk) -> ASAuthorizationRequest {
    let provider = ASAuthorizationPlatformPublicKeyCredentialProvider(
      relyingPartyIdentifier: ask.domain)
    let inputs = ask.inputs.first.map {
      ASAuthorizationPublicKeyCredentialPRFAssertionInput.InputValues.saltInput1(
        $0, saltInput2: ask.inputs.dropFirst().first)
    }
    func known(_ ids: [Data]) -> [ASAuthorizationPlatformPublicKeyCredentialDescriptor] {
      ids.map { ASAuthorizationPlatformPublicKeyCredentialDescriptor(credentialID: $0) }
    }
    switch ask.kind {
    case .create(let name, let user, let except):
      let request = provider.createCredentialRegistrationRequest(
        challenge: ask.challenge, name: name, userID: user)
      request.userVerificationPreference = .required
      request.excludedCredentials = known(except)
      request.prf = inputs.map { .inputValues($0) } ?? .checkForSupport
      return request
    case .get(let among):
      let request = provider.createCredentialAssertionRequest(challenge: ask.challenge)
      request.userVerificationPreference = .required
      request.allowedCredentials = known(among)
      request.prf = inputs.map { .inputValues($0) }
      return request
    }
  }

  private func end(_ answer: PasskeyAnswer) {
    answered?.resume(returning: answer)
    answered = nil
    itself = nil
  }

  func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let scene = scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
    return scene?.keyWindow ?? ASPresentationAnchor()
  }

  func authorizationController(
    controller: ASAuthorizationController, didCompleteWithAuthorization done: ASAuthorization
  ) {
    switch done.credential {
    case let made as ASAuthorizationPlatformPublicKeyCredentialRegistration:
      guard let attestation = made.rawAttestationObject else { return end(.failed("failed")) }
      end(
        .created(
          id: made.credentialID, client: made.rawClientDataJSON, attestation: attestation,
          prf: made.prf?.isSupported == true, secrets: Self.secrets(made.prf?.first, made.prf?.second)))
    case let signed as ASAuthorizationPlatformPublicKeyCredentialAssertion:
      end(
        .signed(
          id: signed.credentialID, client: signed.rawClientDataJSON,
          authenticator: signed.rawAuthenticatorData, signature: signed.signature,
          user: signed.userID, secrets: Self.secrets(signed.prf?.first, signed.prf?.second)))
    default: end(.failed("failed"))
    }
  }

  func authorizationController(
    controller: ASAuthorizationController, didCompleteWithError error: any Error
  ) {
    switch (error as? ASAuthorizationError)?.code {
    // iOS doesn't tell a closed sheet from one that had no passkey to show.
    case .canceled: end(.failed("cancelled"))
    case .matchedExcludedCredential: end(.failed("exists"))
    default: end(.failed("failed"))
    }
  }

  private static func secrets(_ first: SymmetricKey?, _ second: SymmetricKey?) -> [Data] {
    [first, second].compactMap { $0?.withUnsafeBytes { Data($0) } }
  }
}
