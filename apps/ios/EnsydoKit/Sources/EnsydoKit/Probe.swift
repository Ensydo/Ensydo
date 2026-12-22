import EnsydoCore

/// The core answers (a pure reader, no store): the first thing the app proved.
public func coreAnswers() -> String {
  titleLinks(title: "Read https://ensydo.com", server: "https://app.ensydo.com")
}
