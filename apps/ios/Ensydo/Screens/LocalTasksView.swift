import EnsydoKit
import SwiftUI

/// After a log-in on a phone that has tasks of its own: whether they go into the account. Shown
/// before the account's own pages, so nothing is mixed up before it's answered.
// @feature:sync.local-tasks-choice
struct LocalTasksPage: View {
  let tasks: LocalTasks
  @Environment(Session.self) private var session
  @State private var deleting = false

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 16) {
        VStack(alignment: .leading, spacing: 6) {
          Text("This phone already has tasks").type(Typography.title)
            .foregroundStyle(Tone.foreground)
            .accessibilityAddTraits(.isHeader)
          if let made {
            FormText("Made here before you logged in to \(account): \(made).")
          } else {
            FormText("Tasks were made here before you logged in to \(account).")
          }
        }
        .padding(.top, 32)
        FormCard {
          line("Inbox tasks go into your Inbox")
          line("Lists come over as they are, next to yours")
          line("Nothing in your account is changed or replaced")
        }
        if tasks.partly {
          FormText(
            "Some of them are in this account already. Adding them again doesn’t copy those, and keeping this phone only leaves them in the account too."
          )
        }
        FormError(words: tasks.problem.map(Self.words))
        FormButton("Add them to my account", busy: tasks.busy) {
          Task { await session.addLocalTasks() }
        }
        .accessibilityIdentifier("add local tasks")
        VStack(spacing: 0) {
          TextAction("Keep using this phone only") { Task { await session.keepLocalOnly() } }
            .accessibilityIdentifier("keep local tasks")
          Button { deleting = true } label: {
            Text("Delete them from this phone…").type(Typography.bodyMedium)
              .foregroundStyle(Tone.destructive)
              .frame(minHeight: ControlSize.control).contentShape(.rect)
          }
          .buttonStyle(.plain)
          .accessibilityIdentifier("delete local tasks")
        }
        .frame(maxWidth: .infinity)
        .disabled(tasks.busy)
      }
      .padding(.horizontal, 16)
      .padding(.bottom, 20)
      .frame(maxWidth: 480)
      .frame(maxWidth: .infinity)
    }
    .background(Tone.ground.ignoresSafeArea())
    .alert("Delete the tasks made here?", isPresented: $deleting) {
      Button("Delete them", role: .destructive) { Task { await session.deleteLocalTasks() } }
      Button("Cancel", role: .cancel) {}
    } message: {
      Text(
        "They’re only here: without a backup they’re gone for good. Nothing in your account changes.")
    }
  }

  private func line(_ words: LocalizedStringKey) -> some View {
    HStack(alignment: .firstTextBaseline, spacing: 10) {
      Glyph(.check, 16).foregroundStyle(Tone.mutedForeground)
        .alignmentGuide(.firstTextBaseline) { $0[.bottom] - 3 }
      Text(words).type(Typography.body).foregroundStyle(Tone.foreground)
        .fixedSize(horizontal: false, vertical: true)
    }
  }

  private var account: String { session.email ?? String(localized: "Account") }

  /// "2 tasks and 1 list"; nil when that isn't known, or there's only something else.
  private var made: String? {
    guard let n = tasks.counts else { return nil }
    let parts = [
      n.tasks > 0 ? String(localized: "\(n.tasks) tasks") : nil,
      n.lists > 0 ? String(localized: "\(n.lists) lists") : nil,
      n.routines > 0 ? String(localized: "\(n.routines) routines") : nil,
    ].compactMap { $0 }
    return parts.isEmpty ? nil : parts.formatted(.list(type: .and).locale(Formats.shared.locale))
  }

  private static func words(_ code: String) -> String {
    switch code {
    case "skipped":
      String(
        localized:
          "Some of them couldn’t be added; the others are in your account already. They all stay on this phone too: try again, or keep or delete them."
      )
    case "not_pulled":
      String(
        localized:
          "Still fetching your account… Your tasks stay on this phone: try again in a moment.")
    case "unsynced":
      String(
        localized:
          "Some changes in your account haven’t reached the server yet. Try again once you’re online."
      )
    default:
      String(localized: "That didn’t work. They stay on this phone until you try again.")
    }
  }
}
