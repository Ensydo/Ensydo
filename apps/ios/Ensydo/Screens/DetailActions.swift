import EnsydoKit
import SwiftUI

/// What a task's details can have as a button at the bottom; the rest sit under ⋯.
// @feature:tasks.detail-actions
enum DetailAction: String {
  case due, deadline, priority, assign, tags, subtask, checklist, attach
  case comment, activity, follow, pin, link, duplicate

  var icon: Icon {
    switch self {
    case .due: .calendar
    case .deadline: .deadline
    case .priority: .flag
    case .assign: .person
    case .tags: .tag
    case .subtask: .subtask
    case .checklist: .checklist
    case .attach: .attachment
    case .comment: .comment
    case .activity: .history
    case .follow: .bell
    case .pin: .pin
    case .link: .link
    case .duplicate: .copy
    }
  }

  var name: LocalizedStringKey {
    switch self {
    case .due: "When"
    case .deadline: "Deadline"
    case .priority: "Priority"
    case .assign: "Assign"
    case .tags: "Tags"
    case .subtask: "Add a subtask"
    case .checklist: "Checklist"
    case .attach: "Attach a file"
    case .comment: "Add a comment"
    case .activity: "Activity"
    case .follow: "Follow"
    case .pin: "Pin"
    case .link: "Copy link"
    case .duplicate: "Duplicate"
    }
  }
}

extension Session {
  /// Those chosen, in the row's order.
  var detailActions: [DetailAction] {
    settings.shown.model?.detailShown.compactMap(DetailAction.init) ?? [.due, .checklist]
  }
}

/// The buttons of a card's band: as many as there's room for, the others a swipe away.
struct BandTools<Content: View>: View {
  let count: Int
  @ViewBuilder let content: Content

  var body: some View {
    let row = HStack(spacing: 0) { content }
    if count > 4 {
      // Half of the fifth shows that there's more.
      ScrollView(.horizontal) { row }
        .scrollIndicators(.hidden)
        .frame(width: 4.5 * 44, height: 44)
    } else {
      row
    }
  }
}

/// Settings › Appearance › Buttons in task details.
// @feature:tasks.detail-actions
struct DetailActionsGroup: View {
  let settings: Settings
  @State private var open = false
  @Environment(Session.self) private var session

  var body: some View {
    SettingsGroup(
      "Buttons in task details",
      hint: "Shown as icons next to ⋯ at the bottom of a task’s details. The rest stay in ⋯. On all your devices."
    ) {
      DisclosureGroup(isExpanded: $open) {
        ForEach(settings.detailOptions.compactMap(DetailAction.init), id: \.self) { action in
          Toggle(
            isOn: Binding { settings.detailShown.contains(action.rawValue) } set: {
              session.show(detailAction: action.rawValue, $0)
            }
          ) {
            HStack(spacing: 12) {
              Glyph(action.icon, 20).foregroundStyle(Tone.mutedForeground)
              Text(action.name)
            }
          }
          .tint(Tone.primary)
          .accessibilityIdentifier("detail \(action.rawValue)")
        }
      } label: {
        HStack {
          Text("Choose buttons").frame(maxWidth: .infinity, alignment: .leading)
          Text("\(settings.detailShown.count) shown").foregroundStyle(Tone.mutedForeground)
        }
        .foregroundStyle(Tone.foreground)
        .contentShape(.rect)
        .onTapGesture { withAnimation(.snappy) { open.toggle() } }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("choose buttons")
      }
      .tint(Tone.mutedForeground)
    }
  }
}
