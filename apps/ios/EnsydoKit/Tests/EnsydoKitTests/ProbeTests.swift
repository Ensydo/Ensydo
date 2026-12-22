import Testing

@testable import EnsydoKit

@Test func theCoreAnswers() { #expect(coreAnswers().contains("ensydo.com")) }
