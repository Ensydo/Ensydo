import EnsydoKit
import SwiftUI

/// A new device's first sync, under the button that began it: what takes so long.
// @feature:sync.first-sync
struct FirstSyncNote: View {
  let pulled: Int

  var body: some View {
    VStack(spacing: 4) {
      Text("Getting your tasks…").type(Typography.rowSemibold).foregroundStyle(Tone.foreground)
      Text(
        "The first sync on this device brings everything from your account. After this, the app opens straight away."
      )
      .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
      // Its line is there from the start: nothing moves when it fills.
      Text("\(pulled) items received").monospacedDigit()
        .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
        .opacity(pulled > 0 ? 1 : 0)
    }
    .multilineTextAlignment(.center)
    .fixedSize(horizontal: false, vertical: true)
    .frame(maxWidth: .infinity)
    .accessibilityElement(children: .combine)
  }
}

/// In a page's place while nothing has come yet.
struct FirstSyncPage: View {
  @Environment(Session.self) private var session

  private var stuck: Bool { ["offline", "error"].contains(session.syncStatus) }

  var body: some View {
    VStack(spacing: 16) {
      if stuck {
        Text(
          session.syncStatus == "offline"
            ? "Can’t reach the server. Your tasks show up here once this device is back online."
            : "The first sync stopped. Your tasks show up here once it gets through."
        )
        .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
        .multilineTextAlignment(.center)
        TextAction("Try again") { Task { await session.sync() } }
      } else {
        FirstSyncNote(pulled: session.firstSync ?? 0)
        ProgressView()
      }
    }
    .frame(maxWidth: 384)
    .padding(.horizontal, 24)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(Tone.background.ignoresSafeArea())
  }
}
