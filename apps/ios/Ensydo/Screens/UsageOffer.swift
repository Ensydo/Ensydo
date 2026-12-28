import EnsydoKit
import SwiftUI

/// Under a tab's name, once per device: may it send anonymous usage statistics? Closed is a no.
// @feature:onboarding.usage-stats-offer
struct UsageOffer: View {
  @Environment(Session.self) private var session

  var body: some View {
    VStack(spacing: 0) {
      if session.usageOffered || Launch.usageOffer {
        HStack(alignment: .top, spacing: 12) {
          Glyph(.chart, 20).foregroundStyle(Tone.mutedForeground).padding(.top, 2)
          VStack(alignment: .leading, spacing: 4) {
            Text("Help improve Ensydo: share anonymous usage statistics?")
              .type(Typography.rowMedium).foregroundStyle(Tone.foreground)
            Text(
              "Which features this device uses, like the calendar or routines. Never what you write, not tied to your account, kept 30 days."
            )
            .type(Typography.xs).foregroundStyle(Tone.mutedForeground)
            Button { answer(true) } label: {
              Text("Share").type(Typography.rowMedium).foregroundStyle(Tone.primaryText)
                .frame(minWidth: 44, minHeight: 44, alignment: .leading).contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("usage-share")
          }
          Spacer(minLength: 0)
          Button { answer(false) } label: {
            Glyph(.close, 18).foregroundStyle(Tone.mutedForeground)
              .frame(width: 44, height: 44).contentShape(.rect)
          }
          .buttonStyle(.plain)
          .accessibilityLabel("Close")
          .accessibilityIdentifier("usage-close")
          .padding(.top, -10)
          .padding(.trailing, -10)
        }
        .padding(.horizontal, 16)
        .padding(.top, 14)
        .padding(.bottom, 4)
        .background(Tone.card, in: .rect(cornerRadius: Corner.card, style: .continuous))
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .accessibilityElement(children: .contain)
        .transition(.opacity)
      }
    }
    .animation(.snappy, value: session.usageOffered)
  }

  private func answer(_ yes: Bool) { Task { await session.shareUsage(yes) } }
}
