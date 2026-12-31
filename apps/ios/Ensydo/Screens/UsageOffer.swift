import EnsydoKit
import SwiftUI

/// Under a tab's name: something to know or to answer, with a ✕.
struct NoticeCard: View {
  let icon: Icon
  let name: String
  let words: String
  /// Its button, and what names it for a test.
  var action: LocalizedStringKey?
  var id = "notice"
  var go: () -> Void = {}
  let close: () -> Void

  var body: some View {
    HStack(alignment: .top, spacing: 12) {
      Glyph(icon, 20).foregroundStyle(Tone.mutedForeground).padding(.top, 2)
      VStack(alignment: .leading, spacing: 4) {
        Text(verbatim: name).type(Typography.rowMedium).foregroundStyle(Tone.foreground)
          .fixedSize(horizontal: false, vertical: true)
        if !words.isEmpty {
          Text(verbatim: words).type(Typography.xs).foregroundStyle(Tone.mutedForeground)
            .fixedSize(horizontal: false, vertical: true)
        }
        if let action {
          Button(action: go) {
            Text(action).type(Typography.rowMedium).foregroundStyle(Tone.primaryText)
              .frame(minWidth: 44, minHeight: 44, alignment: .leading).contentShape(.rect)
          }
          .buttonStyle(.plain)
          .accessibilityIdentifier("\(id)-go")
        }
      }
      Spacer(minLength: 0)
      Button(action: close) {
        Glyph(.close, 18).foregroundStyle(Tone.mutedForeground)
          .frame(width: 44, height: 44).contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityLabel("Close")
      .accessibilityIdentifier("\(id)-close")
      .padding(.top, -10)
      .padding(.trailing, -10)
    }
    .padding(.horizontal, 16)
    .padding(.top, 14)
    .padding(.bottom, action == nil ? 14 : 4)
    .background(Tone.card, in: .rect(cornerRadius: Corner.card, style: .continuous))
    .padding(.horizontal, 12)
    .padding(.vertical, 8)
    .accessibilityElement(children: .contain)
    .transition(.opacity)
  }
}

/// The cards under a tab's name: what keeps changes from the server, what
/// can only be looked at now, how the account's plan stands,
/// else the question about usage statistics. Of the offers there's one at a time, the plan's first.
struct TopNotices: View {
  @Environment(Session.self) private var session

  private var plan: [Plan.Notice] { session.plan?.shown ?? [] }

  var body: some View {
    VStack(spacing: 0) {
      LimitNotice()
      LookedNotices()
      PlanNotices(notices: plan)
      if !plan.contains(where: \.offer) { UsageOffer() }
    }
    .animation(.snappy, value: plan)
  }
}

/// Syncing leaves something out, or this version is too old for the server: until it's closed or a
/// sync gets through.
// @feature:sync.limits
// @feature:sync.update-required
private struct LimitNotice: View {
  @Environment(Session.self) private var session
  @State private var shown = Launch.syncLimit

  private var limit: SyncLimit? { session.syncNotice ?? shown }

  var body: some View {
    VStack(spacing: 0) {
      if let limit {
        let words = Words.limit(limit)
        NoticeCard(
          icon: .alert, name: words.what, words: words.helps, id: "sync-limit",
          close: {
            shown = nil
            session.closeSyncNotice()
          })
      }
    }
    .animation(.snappy, value: limit)
  }
}

/// Once per device: may it send anonymous usage statistics? Closed is a no.
// @feature:onboarding.usage-stats-offer
private struct UsageOffer: View {
  @Environment(Session.self) private var session

  var body: some View {
    VStack(spacing: 0) {
      if session.usageOffered || Launch.usageOffer {
        NoticeCard(
          icon: .chart,
          name: String(localized: "Help improve Ensydo: share anonymous usage statistics?"),
          words: String(
            localized:
              "Which features this device uses, like the calendar or routines. Never what you write, not tied to your account, kept 30 days."
          ),
          action: "Share", id: "usage", go: { answer(true) }, close: { answer(false) })
      }
    }
    .animation(.snappy, value: session.usageOffered)
  }

  private func answer(_ yes: Bool) { Task { await session.shareUsage(yes) } }
}
