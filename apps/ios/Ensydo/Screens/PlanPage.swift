import EnsydoKit
import SwiftUI

/// Settings › Plan, on a server that has them: how the account stands, and the free trial. No
/// prices and no way to pay.
// @feature:billing.plan
struct PlanPage: View {
  @Environment(Session.self) private var session
  @Environment(Ways.self) private var ways

  var body: some View {
    List {
      if let page = session.plan?.page {
        SettingsGroup {
          VStack(alignment: .leading, spacing: 2) {
            row("Ensydo sync", page.status.compactMap(\.words).joined(separator: " · "))
              .accessibilityElement(children: .combine)
              .accessibilityIdentifier("plan state")
            if let words = page.desc?.words { small(words) }
          }
          .padding(.vertical, 4)
        }
        if let trial = page.trial {
          SettingsGroup {
            TrialDays(trial: trial)
            row("Card on file", String(localized: "None"))
            SettingsWithHint(
              "End-to-end encrypted",
              "Only you and the people you share with can read your tasks, lists and routines."
            )
            .padding(.vertical, 4)
          }
          if let words = page.after?.words {
            SettingsGroup("When the trial ends") { small(words).padding(.vertical, 4) }
          }
        }
        if let offer = page.offer { start(offer) }
      }
    }
    .settingsList()
    .animation(.snappy, value: session.plan)
    .task { session.readPlan() }
    .onDisappear {
      session.leavePlan()
      ways.toTrial = false
    }
  }

  // @feature:billing.trial
  private func start(_ offer: Plan.Offer) -> some View {
    SettingsGroup {
      VStack(spacing: 8) {
        WideButton("Start \(offer.go.days ?? 0)-day free trial") {
          session.startTrial(fromNotice: ways.toTrial)
        }
        .disabled(session.trialStart == .starting)
        .accessibilityIdentifier("start trial")
        if let words = offer.note.words { small(words).multilineTextAlignment(.center) }
        if session.trialStart == .failed {
          Problem("Couldn’t start the free trial. Try again.")
        }
      }
      .frame(maxWidth: .infinity)
      .padding(.vertical, 8)
    }
  }

  private func row(_ name: LocalizedStringKey, _ value: String) -> some View {
    ViewThatFits(in: .horizontal) {
      HStack(spacing: 12) {
        Text(name).foregroundStyle(Tone.foreground)
        Spacer(minLength: 0)
        Text(verbatim: value).foregroundStyle(Tone.mutedForeground)
      }
      .lineLimit(1)
      VStack(alignment: .leading, spacing: 0) {
        Text(name).foregroundStyle(Tone.foreground)
        Text(verbatim: value).foregroundStyle(Tone.mutedForeground)
      }
    }
    .type(Typography.row)
  }

  private func small(_ words: String) -> some View {
    Text(verbatim: words).type(Typography.meta).foregroundStyle(Tone.mutedForeground)
  }
}

/// How many days are left, how far through it is, its first and last day.
private struct TrialDays: View {
  let trial: Plan.Trial

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack(alignment: .firstTextBaseline, spacing: 12) {
        Text("Free trial").type(Typography.rowMedium).foregroundStyle(Tone.foreground)
        Spacer(minLength: 0)
        Text("\(trial.left) days left").type(Typography.meta).fontWeight(.semibold)
          .foregroundStyle(Tone.primaryText)
      }
      Capsule().fill(Tone.fillQuiet).frame(height: 6)
        .overlay {
          GeometryReader { all in
            Capsule().fill(Tone.primary).frame(width: max(6, all.size.width * trial.share))
          }
        }
        .accessibilityHidden(true)
      HStack(spacing: 12) {
        Text("Started \(Formats.shared.day(trial.first))")
        Spacer(minLength: 0)
        Text("Ends \(Formats.shared.day(trial.last))")
      }
      .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
    }
    .padding(.vertical, 6)
    .accessibilityElement(children: .combine)
  }
}

/// How the account's plan stands, under a tab's name.
// @feature:billing.plan-notices
struct PlanNotices: View {
  let notices: [Plan.Notice]
  @Environment(Session.self) private var session
  /// Not in a sheet, where no notice is shown.
  @Environment(Ways.self) private var ways: Ways?

  var body: some View {
    ForEach(notices) { notice in
      if let name = notice.message.words {
        NoticeCard(
          icon: notice.offer ? .synced : .alert, name: name, words: notice.detail.words ?? "",
          action: notice.startsTrial ? "Start free trial" : nil, id: notice.key,
          go: {
            ways?.toTrial = true
            ways?.start = .settings(.plan)
          },
          close: { session.close(notice) })
      }
    }
  }
}

extension Plan.Said {
  /// The sentence the core names; nil for one only a newer core knows.
  fileprivate var words: String? {
    let day = on.map(Formats.shared.day) ?? ""
    let days = days ?? 0
    return switch message {
    case "notice_sync_offer": String(localized: "Your free trial is waiting")
    case "notice_sync_offer_detail":
      String(
        localized:
          "Your tasks, lists and routines on all your devices, end-to-end encrypted, free for \(days) days. Until then, changes stay on this device."
      )
    case "notice_sync_none": String(localized: "Your lists aren’t syncing")
    case "notice_sync_paused": String(localized: "Sync is paused")
    case "notice_sync_paused_play":
      String(localized: "Sync is paused for this account. Your changes stay on this device.")
    case "notice_trial_paused_play":
      String(
        localized:
          "Your free trial ended. Your changes stay on this device; the copy on the server is deleted on \(day)."
      )
    case "notice_trial_ends": String(localized: "Your free sync ends on \(day)")
    case "notice_trial_ends_play":
      String(localized: "Your tasks stay on your devices after that too.")
    case "notice_payment_failed": String(localized: "Your payment didn’t go through")
    // No word of paying here: not even that it can't be done in the app.
    case "notice_payment_failed_detail": String(localized: "Sync keeps running for now.")
    case "notice_free_ends": String(localized: "Your free sync ends \(day)")
    case "notice_free_ends_detail": String(localized: "Ask the server’s admin.")
    case "notice_shared_paused": String(localized: "A shared list isn’t syncing")
    case "notice_shared_paused_detail":
      String(
        localized:
          "Its owner’s sync is paused. Your changes stay on this device until it syncs again.")
    case "plan_none": String(localized: "No plan")
    case "plan_none_desc":
      String(localized: "Your lists stay on this device until you choose a plan.")
    case "plan_month": String(localized: "Monthly")
    case "plan_year": String(localized: "Yearly")
    case "plan_renews": String(localized: "Renews \(day)")
    case "plan_ends": String(localized: "Ends \(day)")
    case "plan_past_due": String(localized: "Payment didn’t go through")
    case "plan_paused": String(localized: "Paused")
    case "plan_paused_desc":
      String(localized: "Your changes stay on this device until your plan is active again.")
    case "plan_free": String(localized: "Free")
    case "plan_free_until": String(localized: "Free until \(day)")
    case "plan_free_given": String(localized: "Given by your server’s admin.")
    case "plan_free_admin": String(localized: "You run this server, so your sync is free.")
    case "plan_trial_play":
      String(
        localized: "Your devices are in sync. We’ll email you before the free time ends.")
    // Apple wants no other store named in an app.
    case "plan_paid_play": String(localized: "Bought on another device.")
    case "plan_ends_play": String(localized: "Cancelled. Sync keeps running until then.")
    case "plan_trial_after":
      String(
        localized:
          "Sync stops and your tasks stay on your devices. The encrypted copy on the server is kept until \(day), so a plan picks up where you left off, then it’s deleted. Nothing is charged."
      )
    case "plan_trial_after_short":
      String(localized: "Sync stops and your tasks stay on your devices. Nothing is charged.")
    case "sync_trial_note_play":
      String(localized: "Free until \(day), no card. We’ll email you before it ends.")
    default: nil
    }
  }
}
