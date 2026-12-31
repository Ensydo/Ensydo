import EnsydoKit
import SwiftUI

// @feature:history.activity
/// What happened in the user's lists, newest first, narrowed by a title, people, lists and kinds.
struct ActivityView: View {
  @State private var page: Turning<Activity>
  @State private var filter = Activity.Filter()
  @State private var limit = Activity.step
  @Environment(Ways.self) private var ways

  init(hub: ScreenHub) { _page = State(initialValue: Turning(hub)) }

  var body: some View {
    List {
      if let shown = page.shown {
        if shown.any { filters(shown) }
        FeedCards(cards: shown.cards, top: false) {
          ways.open($0.trashed ? .trash : .list($0.place))
        }
        if shown.more { ShowMore { limit += Activity.step } }
        if let empty = shown.empty {
          EmptyPage(
            title: empty == .filtered
              ? "Nothing matches these filters." : "Nothing has happened in your lists yet.")
        }
      }
    }
    .page()
    .scrollDismissesKeyboard(.immediately)
    .header(String(localized: "Activity")) {
      Glyph(.activity, 30).foregroundStyle(Tone.mutedForeground)
    }
    .task(id: PageKey.activity(filter, limit: limit)) {
      await page.run(.activity(filter, limit: limit))
    }
    .onChange(of: filter) { limit = Activity.step }
  }

  private func filters(_ shown: Activity) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      HStack(spacing: 8) {
        Glyph(.search, 18).foregroundStyle(Tone.mutedForeground)
        TextField("Search tasks", text: $filter.query, prompt: .quiet("Search tasks"))
          .type(Typography.body)
          .submitLabel(.search)
          .autocorrectionDisabled()
          .accessibilityIdentifier("activity search")
      }
      .padding(.horizontal, 14)
      .frame(minHeight: 44)
      .background(Tone.fillQuiet, in: .capsule)
      .padding(.horizontal, 16)
      ScrollView(.horizontal) {
        HStack(spacing: 6) {
          if shown.filtering {
            Button { filter = .init() } label: {
              Chip(name: String(localized: "Clear filters"), icon: .close, menu: false)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("clear filters")
          }
          if !shown.people.isEmpty {
            choices(
              String(localized: "People"), .person, \.people,
              shown.people.map { ($0.id, name($0), $0.chosen) })
          }
          if !shown.lists.isEmpty {
            choices(
              String(localized: "Lists"), .list, \.lists,
              shown.lists.map { ($0.id, name($0), $0.chosen) })
          }
          choices(
            String(localized: "What happened"), .activity, \.kinds,
            shown.kinds.map { ($0.kind, name($0), $0.chosen) })
        }
        .padding(.horizontal, 12)
      }
      .scrollIndicators(.hidden)
    }
    .padding(.top, 4).padding(.bottom, 8)
    .pageRow()
  }

  /// One filter as one chip: its name, or the first chosen and how many more.
  private func choices(
    _ name: String, _ icon: Icon, _ part: WritableKeyPath<Activity.Filter, [String]>,
    _ all: [(id: String, name: String, chosen: Bool)]
  ) -> some View {
    let chosen = all.filter(\.chosen)
    let more = chosen.count > 1 ? " +\(chosen.count - 1)" : ""
    return HeldMenu {
      Toggle("All", isOn: .init(get: { chosen.isEmpty }, set: { _ in filter[keyPath: part] = [] }))
      Divider()
      ForEach(all, id: \.id) { one in
        Toggle(one.name, isOn: .init(get: { one.chosen }, set: { _ in filter.tap(part, one.id) }))
      }
    } label: {
      Chip(name: chosen.first.map { $0.name + more } ?? name, icon: icon, on: !chosen.isEmpty)
    }
    .buttonStyle(.plain)
    // Several at a time.
    .menuActionDismissBehavior(.disabled)
    .menuOrder(.fixed)
    .accessibilityLabel(name)
    .accessibilityValue(chosen.map(\.name).formatted())
  }

  private struct Chip: View {
    let name: String
    let icon: Icon
    var on = false
    var menu = true

    var body: some View {
      HStack(spacing: 8) {
        Glyph(icon, 16)
        Text(name).type(Typography.body).lineLimit(1)
        if menu { Glyph(.chevronDown, 14) }
      }
      .foregroundStyle(on ? Tone.foreground : Tone.mutedForeground)
      .padding(.horizontal, 10)
      .frame(minHeight: 32)
      .background(on ? Tone.accent : Color.clear, in: .capsule)
      // 44 to the finger.
      .padding(.vertical, 6)
      .contentShape(.rect)
    }
  }

  private func name(_ one: Activity.Person) -> String {
    if one.you { return String(localized: "You") }
    return one.name.isEmpty ? String(localized: "Someone") : one.name
  }

  private func name(_ one: Activity.List) -> String {
    switch one.is {
    case "inbox": return String(localized: "Inbox")
    case "personal": return String(localized: "Personal")
    case "sharedWithYou": return String(localized: "Shared with you")
    default: return one.name.isEmpty ? String(localized: "Untitled") : one.name
    }
  }

  private func name(_ one: Activity.Kind) -> String {
    switch one.kind {
    case "created": String(localized: "Created")
    case "completed": String(localized: "Completed")
    case "edited": String(localized: "Edited")
    case "assigned": String(localized: "Assigned")
    case "moved": String(localized: "Moved")
    case "deleted": String(localized: "Deleted")
    case "comment": String(localized: "Comments")
    default: one.kind
    }
  }
}

// @feature:tasks.activity
/// What happened to one task, without its comments: its card shows those.
struct TaskActivitySheet: View {
  let task: String
  @State private var page: Turning<Activity>
  @State private var limit = Activity.step
  @Environment(\.dismiss) private var dismiss

  init(_ task: String, hub: ScreenHub) {
    self.task = task
    _page = State(initialValue: Turning(hub))
  }

  private var key: PageKey { .activity(.init(task: task), limit: limit) }

  var body: some View {
    NavigationStack {
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 12) {
          if let shown = page.shown {
            ForEach(shown.cards) { card in
              if card.firstOfDay {
                Text(Words.day(card.day)).type(Typography.label)
                  .foregroundStyle(Tone.mutedForeground)
                  .padding(.top, card.id == shown.cards.first?.id ? 0 : 12)
                  .accessibilityAddTraits(.isHeader)
              }
              ForEach(card.lines) { FeedLine(line: $0) }
            }
            if shown.more { ShowMore { limit += Activity.step } }
            if shown.empty != nil {
              Text("Nothing has happened to this task yet.")
                .type(Typography.body).foregroundStyle(Tone.mutedForeground)
            }
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(20)
      }
      .background(Tone.popover)
      .navigationTitle("Activity")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { Button("Done") { dismiss() } }
    }
    .presentationDetents([.medium, .large])
    .task(id: key) { await page.run(key) }
  }
}
