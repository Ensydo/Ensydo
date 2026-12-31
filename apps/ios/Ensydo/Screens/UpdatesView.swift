import EnsydoKit
import SwiftUI

/// Behind the bell: what's new for the user, and beside it the reminders.
struct UpdatesPage: View {
  nonisolated enum Part: Hashable { case forYou, reminders }

  let hub: ScreenHub
  @State var part: Part

  var body: some View {
    switch part {
    case .forYou: UpdatesView(hub: hub, parts: parts)
    case .reminders: RemindersView(hub: hub, parts: parts)
    }
  }

  private var parts: ViewTabs<Part> {
    ViewTabs(
      choices: [
        (.forYou, String(localized: "For you")),
        (.reminders, String(localized: "Reminders")),
      ], chosen: $part)
  }
}

/// What others did in shared lists since the user last looked, and the reminders missed.
private struct UpdatesView: View {
  @Environment(Session.self) private var session
  @Environment(\.scenePhase) private var scene
  @State private var page: Turning<Updates>
  /// When it opened or came back: what was new then stays marked while it's read.
  @State private var opened = Self.now
  @State private var limit: Int?
  /// The spaces told as looked at since then.
  @State private var told: Set<String> = []
  @Environment(Ways.self) private var ways
  private let parts: ViewTabs<UpdatesPage.Part>

  init(hub: ScreenHub, parts: ViewTabs<UpdatesPage.Part>) {
    _page = State(initialValue: Turning(hub))
    self.parts = parts
  }

  private func open(_ list: Updates.List) { ways.open(list.trashed ? .trash : .list(list.place)) }

  private static var now: Int64 { Int64(Date.now.timeIntervalSince1970 * 1000) }

  private struct Look: Equatable {
    let spaces: [String]
    let active: Bool
  }

  var body: some View {
    List {
      if let updates = page.shown { content(updates) }
    }
    .page()
    .animation(.snappy, value: page.shown)
    .header(String(localized: "Updates"), below: AnyView(parts)) {
      Glyph(.bell, 30).foregroundStyle(Tone.mutedForeground)
    }
    .task(id: PageKey.updates(opened: opened, limit: limit)) {
      await page.run(.updates(opened: opened, limit: limit))
    }
    // Seen once it has been in view for a moment, not when it's passed through.
    .task(id: Look(spaces: page.shown?.look ?? [], active: scene == .active)) {
      guard scene == .active, page.shown != nil else { return }
      try? await Task.sleep(for: .seconds(3))
      if !Task.isCancelled { look() }
    }
    .onChange(of: scene) { old, now in
      if now == .background { look() }
      if now == .active, old != .active, !told.isEmpty {
        opened = Self.now
        told = []
      }
    }
  }

  private func look() {
    let fresh = (page.shown?.look ?? []).filter { !told.contains($0) }
    session.looked(at: fresh)
    told.formUnion(fresh)
  }

  @ViewBuilder private func content(_ updates: Updates) -> some View {
    if updates.empty {
      EmptyPage(
        title: "All caught up",
        text: "Missed reminders and what others do in your shared lists show up here.")
    } else {
      if updates.fresh > 0 {
        summary("\(updates.fresh) new changes since you last looked", Tone.foreground)
      } else if updates.nothingNew {
        summary("Nothing new. You’ve seen everything below.", Tone.mutedForeground)
      }
    }
    if !updates.missed.isEmpty {
      Heading(
        title: String(localized: "Missed reminders"), color: Tone.primaryText,
        hint: "\(updates.missed.count)"
      ) {
        EmptyView()
      } end: {
        if updates.missed.contains(where: { !$0.seen }) {
          Button { session.seen(updates.missed) } label: {
            HStack(spacing: 6) {
              Glyph(.allSeen, 16)
              Text("All seen").type(Typography.label)
            }
            .foregroundStyle(Tone.mutedForeground)
            .frame(minHeight: 44)
            .contentShape(.rect)
          }
          .buttonStyle(.plain)
          .accessibilityLabel("Mark all as seen")
        }
      }
      ForEach(updates.missed) { MissedRow(missed: $0) }
    }
    FeedCards(
      cards: updates.cards, top: updates.missed.isEmpty, seenAt: updates.seenAt, news: true,
      open: open)
    if updates.more { ShowMore { limit = (limit ?? Updates.step) + Updates.step } }
    Color.clear.frame(height: 24).pageRow().accessibilityHidden(true)
  }

  private func summary(_ words: LocalizedStringKey, _ color: Color) -> some View {
    Text(words).type(Typography.body).foregroundStyle(color)
      .padding(.horizontal, 16).padding(.vertical, 4)
      .pageRow()
  }
}

/// A reminder that came and still waits: its box, when it came and why.
private struct MissedRow: View {
  @Environment(Session.self) private var session
  @Environment(OpenCard.self) private var card
  @Environment(OpenRoutine.self) private var routine
  let missed: Updates.Missed
  @State private var ticked = false
  @ScaledMetric(relativeTo: .body) private var place = 30.0

  private var habit: Bool { missed.last.subject?.habit == true }
  private var title: String {
    missed.last.subject.map(\.title).flatMap { $0.isEmpty ? nil : $0 } ?? String(localized: "Untitled")
  }

  private var came: String {
    if missed.occs.count > 1 {
      let days = missed.occs.map { Words.date($0).formatted(.dateTime.weekday(.abbreviated)) }
      return String(localized: "Missed \(days.formatted(.list(type: .and, width: .narrow)))")
    }
    let time = Words.time(missed.last.time)
    if missed.today { return time }
    return Words.date(missed.last.date).formatted(.dateTime.weekday(.abbreviated)) + " " + time
  }

  private var why: String? {
    switch (missed.why?.why, missed.why?.day) {
    case ("starts", let day?): String(localized: "Planned \(Words.within(day))")
    case ("deadline", let day?): String(localized: "Deadline \(Words.within(day))")
    case ("routine", _): String(localized: "Routine, open today")
    default: nil
    }
  }

  var body: some View {
    HStack(alignment: .top, spacing: 0) {
      Button {
        guard !ticked else { return }
        ticked = true
        session.done(missed)
      } label: {
        TaskBox(done: ticked, priority: 0)
          .overlay(alignment: .topTrailing) {
            if !missed.seen {
              Circle().fill(Tone.primary).frame(width: 8, height: 8).padding(1.5)
                .background(Tone.background, in: .circle).offset(x: 4, y: -4)
            }
          }
          .frame(width: place, height: place, alignment: .leading)
          .padding(.vertical, 7).padding(.leading, 16)
          .contentShape(.rect)
          .padding(.vertical, -7).padding(.leading, -16)
      }
      .buttonStyle(.plain)
      .accessibilityLabel("Complete \(title)")
      VStack(alignment: .leading, spacing: 0) {
        Text(title).type(Typography.rowTitle).foregroundStyle(Tone.foreground).lineLimit(2)
        (Text(came).foregroundStyle(missed.seen ? Tone.mutedForeground : Tone.primaryText)
          + Text(why.map { " · \($0)" } ?? "").foregroundStyle(Tone.mutedForeground))
          .type(Typography.xs)
      }
      .padding(.vertical, 4)
      .frame(maxWidth: .infinity, alignment: .leading)
      .contentShape(.rect)
      .onTapGesture(perform: show)
      .accessibilityElement(children: .combine)
      .accessibilityAddTraits(.isButton)
      .accessibilityAction(.default, show)
      .accessibilityValue(missed.seen ? "" : "New")
      HeldMenu {
        if !missed.seen {
          Button { session.seen([missed]) } label: { item("Seen", .check) }
        }
        if !habit {
          Button { session.snooze(missed) } label: { item("Snooze", .clock) }
        }
        Button(action: show) { item("open.it", .task) }
      } label: {
        Glyph(.more, 18).foregroundStyle(Tone.mutedForeground)
          .frame(width: 44, height: 44).contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityLabel("Reminder actions")
      .padding(.vertical, -4)
    }
    .padding(.leading, 16).padding(.trailing, 4)
    .padding(.vertical, 5)
    .onChange(of: missed) { ticked = false }
    .onChange(of: session.problem) { if session.problem != nil { ticked = false } }
    .onChange(of: session.undos) { ticked = false }
    .pageRow()
  }

  private func show() {
    session.seen([missed])
    if habit { routine.open(missed.last.id) } else { card.task = .init(id: missed.last.id) }
  }

  private func item(_ name: LocalizedStringKey, _ icon: Icon) -> some View {
    Label { Text(name) } icon: { icon.image() }
  }
}

/// What happened, newest first, under each day.
struct FeedCards: View {
  let cards: [Updates.Card]
  /// Nothing stands above them.
  let top: Bool
  var seenAt: Int?
  /// What was seen before stands back.
  var news = false
  let open: (Updates.List) -> Void

  var body: some View {
    ForEach(Array(cards.enumerated()), id: \.element.id) { at, card in
      if card.firstOfDay {
        Text(Words.day(card.day)).type(Typography.label).foregroundStyle(Tone.mutedForeground)
          .padding(.horizontal, 16).padding(.top, at == 0 && top ? 8 : 24)
          .padding(.bottom, 8)
          .accessibilityAddTraits(.isHeader)
          .pageRow()
      }
      if seenAt == at, at > 0 {
        HStack(spacing: 8) {
          Circle().frame(width: 6, height: 6)
          Text("Seen up to here").type(Typography.xs)
        }
        .foregroundStyle(Tone.mutedForeground)
        .frame(maxWidth: .infinity)
        .padding(.vertical, 12)
        .accessibilityElement(children: .combine)
        .pageRow()
      }
      FeedCard(card: card, quiet: news && card.fresh == 0, open: open)
    }
  }
}

struct ShowMore: View {
  let more: () -> Void

  var body: some View {
    Button("Show more", action: more)
      .type(Typography.rowMedium).foregroundStyle(Tone.primaryText)
      .buttonStyle(.plain)
      .frame(maxWidth: .infinity, minHeight: 44)
      .pageRow()
  }
}

/// What happened to one task or list on a day: it, and under it who did what.
private struct FeedCard: View {
  let card: Updates.Card
  let quiet: Bool
  let open: (Updates.List) -> Void
  @State private var unfolded = false

  var body: some View {
    let folded = unfolded ? 0 : card.folded
    VStack(alignment: .leading, spacing: 0) {
      head
      VStack(alignment: .leading, spacing: 6) {
        ForEach(card.lines.dropLast(folded)) { FeedLine(line: $0) }
        if folded > 0 {
          Button { withAnimation(.snappy) { unfolded = true } } label: {
            HStack(spacing: 4) {
              Text("\(folded) more changes").type(Typography.xs)
              Glyph(.chevronDown, 14)
            }
            .foregroundStyle(Tone.mutedForeground)
            .padding(.leading, 28)
            .frame(minHeight: 44)
            .contentShape(.rect)
            .padding(.vertical, -8)
          }
          .buttonStyle(.plain)
        }
      }
      .padding(.leading, 38).padding(.trailing, 12)
      .padding(.top, 2).padding(.bottom, 10)
    }
    .padding(.top, 4)
    .background(
      Tone.fillQuiet.opacity(0.6), in: .rect(cornerRadius: Corner.card, style: .continuous))
    .opacity(quiet ? 0.8 : 1)
    .padding(.horizontal, 8)
    .padding(.bottom, 8)
    .pageRow()
  }

  @ViewBuilder private var head: some View {
    if let task = card.task {
      // The row's own sides less the card's.
      TaskRowView(task: task, showList: true).padding(.leading, -4).padding(.trailing, -4)
    } else if let list = card.list {
      Button { open(list) } label: {
        HStack(spacing: 8) {
          ListIconView(
            icon: list.mark.icon, color: Tone.list(list.mark.color, inbox: list.mark.inbox), size: 16)
          Text(list.name.isEmpty ? String(localized: "Untitled") : list.name)
            .type(Typography.rowMedium).foregroundStyle(Tone.foreground)
            .strikethrough(list.trashed).lineLimit(1)
          Spacer(minLength: 0)
          if !list.trashed { Glyph(.chevronRight, 14).foregroundStyle(Tone.mutedForeground) }
        }
        .padding(.horizontal, 12)
        .frame(minHeight: 44)
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .disabled(list.trashed)
    } else {
      Text(gone).type(Typography.rowTitle).foregroundStyle(Tone.mutedForeground).lineLimit(2)
        .padding(.horizontal, 12).padding(.vertical, 10)
    }
  }

  private var gone: String {
    if let title = card.title, !title.isEmpty { return title }
    return card.onList ? String(localized: "A deleted list") : String(localized: "A deleted task")
  }
}

/// Who did what, and when.
struct FeedLine: View {
  let line: Updates.Line

  var body: some View {
    HStack(alignment: .top, spacing: 8) {
      Face(avatar: line.by?.avatar, size: 20)
        .overlay(alignment: .topTrailing) {
          if line.fresh {
            Circle().fill(Tone.primary).frame(width: 7, height: 7).padding(1.5)
              .background(Tone.background, in: .circle).offset(x: 3, y: -3)
          }
        }
      VStack(alignment: .leading, spacing: 4) {
        words.type(Typography.meta)
        if let quote = line.quote, !quote.isEmpty {
          Text(quote).type(Typography.meta).foregroundStyle(Tone.foreground).lineLimit(3)
            .padding(.horizontal, 10).padding(.vertical, 6)
            .background(
              Tone.background.opacity(0.6), in: .rect(cornerRadius: Corner.tile, style: .continuous))
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      Text(line.when.today ? Words.ago(line.when.ago) : Words.time(line.when.time))
        .type(Typography.xs).monospacedDigit().foregroundStyle(Tone.mutedForeground)
    }
    .accessibilityElement(children: .combine)
    .accessibilityValue(line.fresh ? "New" : "")
  }

  private var words: Text {
    let who =
      line.by.map { $0.you ? String(localized: "You") : $0.name }.flatMap { $0.isEmpty ? nil : $0 }
      ?? String(localized: "Someone")
    let more = [Words.detail(line.detail), line.viaAi ? String(localized: "via AI app") : nil]
      .compactMap { $0 }.map { " · \($0)" }.joined()
    return Text(who).fontWeight(.medium).foregroundStyle(Tone.foreground)
      + Text(" " + Words.said(line.says))
      .foregroundStyle(line.fresh ? Tone.foreground : Tone.mutedForeground)
      + Text(more).foregroundStyle(Tone.mutedForeground)
  }
}
