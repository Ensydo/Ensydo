import EnsydoKit
import SwiftUI

/// What this phone kept of tasks deleted for good or moved away on another device meanwhile: what
/// it was, what happened to it and what was changed here, each to restore or to let go.
// @feature:history.drafts
struct DraftsView: View {
  @Environment(Session.self) private var session
  @Environment(Ways.self) private var ways

  var body: some View {
    let page = session.drafts.shown.model
    ScrollViewReader { reader in
      List {
        if let page {
          if page.drafts.isEmpty {
            EmptyPage(title: "No drafts.")
          } else {
            Text(
              "Your changes to tasks that were deleted for good or moved away on another device meanwhile, or that you can only look at now. They’re only on this phone, until you restore them or let them go."
            )
            .type(Typography.body).foregroundStyle(Tone.mutedForeground)
            .padding(.horizontal, 16).padding(.vertical, 4)
            .pageRow()
          }
          ForEach(page.drafts) { DraftRow(draft: $0, inbox: page.inbox).id($0.id) }
        }
      }
      .page()
      .animation(.snappy, value: page)
      // A new draft's note was tapped.
      .task(id: ways.draft) {
        guard let id = ways.draft else { return }
        try? await Task.sleep(for: .milliseconds(300))
        withAnimation(.snappy) { reader.scrollTo(id, anchor: .center) }
        ways.draft = nil
      }
    }
    .header(String(localized: "Drafts"), about: String(localized: "Changes kept on this phone")) {
      Glyph(.drafts, 30).foregroundStyle(Tone.mutedForeground)
    }
  }
}

/// Someone made the user a viewer of a list while changes to it waited: what became of them, until
/// it's closed.
// @feature:share.look-only
struct LookedNotices: View {
  @Environment(Session.self) private var session
  @Environment(Ways.self) private var ways

  var body: some View {
    let all = session.drafts.shown.model?.lookOnly ?? []
    VStack(spacing: 0) {
      ForEach(all, id: \.self) { one in
        NoticeCard(
          icon: .seen, name: String(localized: "You can only look at \(DraftRow.name(one.list)) now"),
          words: Self.words(one), action: one.kept > 0 ? "Show drafts" : nil, id: "look-only",
          go: { ways.openDrafts() }, close: { session.told(one) })
      }
    }
    .animation(.snappy, value: all)
  }

  private static func words(_ one: Drafts.Looked) -> String {
    var said: [String] = []
    if one.kept > 0 {
      said.append(String(localized: "\(one.kept) changes weren’t sent. They’re kept in Drafts."))
    }
    if !one.gone.isEmpty {
      let what = one.gone.map(Self.name).formatted(.list(type: .and))
      said.append(String(localized: "Not sent and not kept: \(what)."))
    }
    if one.returned {
      said.append(String(localized: "What you moved or deleted there is back where it was."))
    }
    return said.joined(separator: " ")
  }

  private static func name(_ lost: Drafts.Looked.Lost) -> String {
    switch lost {
    case .routines: String(localized: "lost.routines")
    case .checkins: String(localized: "check-ins")
    case .sections: String(localized: "sections")
    case .list: String(localized: "the list’s name and settings")
    case .other: String(localized: "other changes")
    }
  }
}

private struct DraftRow: View {
  let draft: Drafts.Row
  let inbox: String?
  @Environment(Session.self) private var session

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      VStack(alignment: .leading, spacing: 2) {
        Text(title).type(Typography.rowTitle).foregroundStyle(Tone.foreground).lineLimit(3)
        Group {
          Text("In \(Self.name(draft.list))") + Text(verbatim: " · \(fate)")
          Text("Your changes from \(moment)")
        }
        .type(Typography.body).foregroundStyle(Tone.mutedForeground)
        if !draft.changes.isEmpty {
          Text(draft.changes.map(Self.words).joined(separator: " · "))
            .type(Typography.body).foregroundStyle(Tone.foreground).lineLimit(6)
        }
      }
      .accessibilityElement(children: .combine)
      .accessibilityIdentifier("draft \(draft.title)")
      ViewThatFits(in: .horizontal) {
        HStack(spacing: 8) { buttons }
        VStack(alignment: .leading, spacing: 8) { buttons }
      }
      .padding(.top, 6)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(.horizontal, 16).padding(.vertical, 10)
    .pageRow()
  }

  @ViewBuilder private var buttons: some View {
    if let inbox {
      WideButton("Restore", quiet: true, narrow: true) {
        session.restore(draft: draft.id, inbox: inbox)
      }
      .accessibilityLabel("Restore \(title)")
      .accessibilityIdentifier("restore draft")
    }
    TextAction("Let go", quiet: true) { session.letGo(draft: draft.id) }
      .accessibilityLabel("Let go of \(title)")
      .accessibilityIdentifier("let go")
      .padding(.horizontal, 16)
  }

  private var title: String {
    let name = Words.name(draft.title)
    return draft.comment == true ? String(localized: "Comment on \(name)") : name
  }

  private var moment: String {
    let day = Words.routineDay(draft.day, days: draft.days, thisYear: draft.thisYear == true)
    return "\(day), \(Words.time(draft.time))"
  }

  static func name(_ list: Drafts.Place?) -> String {
    guard let list else { return String(localized: "a list") }
    return list.inbox == true ? String(localized: "Inbox") : Words.name(list.name)
  }

  private var fate: String {
    let fate = draft.fate
    if fate.viewed == true { return String(localized: "You can only look at this list") }
    let by = fate.by.map { $0.isEmpty ? String(localized: "Someone") : $0 }
    guard fate.moved == true else {
      return by.map { String(localized: "\($0) deleted it for good") }
        ?? String(localized: "Deleted for good on another device")
    }
    guard let to = fate.to.map(Self.name) else {
      return by.map { String(localized: "\($0) moved it to a list you can’t edit") }
        ?? String(localized: "Moved to a list you can’t edit")
    }
    return by.map { String(localized: "\($0) moved it to \(to), which you can’t edit") }
      ?? String(localized: "Moved to \(to), which you can’t edit")
  }

  private static func words(_ change: Drafts.Change) -> String {
    let count = change.count ?? 0
    return switch change.what {
    case "title": String(localized: "Renamed")
    case "body":
      change.line.map { String(localized: "Description: + \($0)") }
        ?? String(localized: "Description edited")
    case "checklist": String(localized: "\(count) checklist lines")
    case "files": String(localized: "\(count) files")
    case "completed": String(localized: "Completed")
    case "reopened": String(localized: "Reopened")
    case "dates": String(localized: "Date changed")
    case "tags": String(localized: "Tags changed")
    case "priority": String(localized: "Priority changed")
    case "comments": String(localized: "\(count) comments")
    case "subtasks": String(localized: "\(count) subtasks")
    case "comment": String(localized: "Comment: \(change.body ?? "")")
    default: String(localized: "Other changes")
    }
  }
}
