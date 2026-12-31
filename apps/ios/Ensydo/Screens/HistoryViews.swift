import EnsydoKit
import SwiftUI

/// Every list's finished tasks by the day they were done, and those that won't be.
struct CompletedView: View {
  @State private var list: CompletedList

  init(hub: ScreenHub) { _list = State(initialValue: CompletedList(hub)) }

  private var wontdo: Bool { list.look.wontdo }
  private var name: String {
    wontdo ? String(localized: "Won’t do") : String(localized: "Completed")
  }

  var body: some View {
    List {
      if let page = list.shown {
        if page.hasWontdo == true || wontdo {
          Picker("Shows", selection: .init(get: { wontdo }, set: { list.show(wontdo: $0) })) {
            Text("Completed").tag(false)
            Text("Won’t do").tag(true)
          }
          .pickerStyle(.segmented)
          .padding(.horizontal, 16)
          .padding(.vertical, 4)
          .pageRow()
        }
        if page.days.isEmpty {
          EmptyPage(title: page.wontdo == true ? "Nothing marked won’t do." : "Nothing done yet.")
        }
        ForEach(page.days) { day in
          heading(day)
          ForEach(day.rows) { TaskRowView(task: $0, showList: true) }
        }
        if page.more == true {
          // On screen near the end: again for each page that comes.
          Color.clear.frame(height: 44).pageRow().accessibilityHidden(true)
            .task(id: page) { list.more() }
        }
      }
    }
    .page()
    .animation(.snappy, value: list.shown)
    .past(
      name, .completed,
      about: wontdo
        ? String(localized: "Tasks you decided not to do") : String(localized: "Tasks you’ve done"),
      heading: list.shown.map { $0.hasWontdo != true && !wontdo && !$0.days.isEmpty } ?? false)
    .task(id: list.look) { await list.run() }
  }

  private func heading(_ day: Completed.Day) -> some View {
    let folded = list.look.folded.contains(day.day)
    return Heading(
      title: Words.routineDay(day.day, days: day.days, thisYear: day.thisYear), hint: "\(day.count)"
    ) {
      EmptyView()
    } end: {
      Glyph(.chevronDown, 14).foregroundStyle(Tone.mutedForeground)
        .rotationEffect(.degrees(folded ? -90 : 0))
    }
    .contentShape(.rect)
    .onTapGesture { list.fold(day.day) }
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(.isButton)
    .accessibilityValue(folded ? "Collapsed" : "Expanded")
    .accessibilityIdentifier("day \(day.days)")
  }
}

/// The archived lists, or what's in the trash, each with a button that brings it back.
struct BinView: View {
  enum Which { case archive, trash }

  let which: Which
  let open: (Browse.Place) -> Void
  @Environment(Session.self) private var session
  @State private var model: ScreenModel<Bin>

  init(_ which: Which, hub: ScreenHub, open: @escaping (Browse.Place) -> Void) {
    self.which = which
    self.open = open
    _model = State(initialValue: ScreenModel(which == .trash ? .trash : .archive, hub))
  }

  private var name: String {
    which == .trash ? String(localized: "Trash") : String(localized: "Archived lists")
  }

  private var about: String? {
    switch which {
    case .archive: String(localized: "Lists you’ve set aside")
    case .trash:
      model.shown.model?.keepDays.map {
        String(localized: "Kept for \($0) days, then deleted for good")
      }
    }
  }

  var body: some View {
    List {
      if let bin = model.shown.model {
        let lists = bin.lists.filter { !session.purging.contains($0.id) }
        let tasks = (bin.tasks ?? []).filter { !session.purging.contains($0.id) }
        if lists.isEmpty, tasks.isEmpty {
          if which == .trash {
            EmptyPage(title: "The trash is empty.")
          } else {
            EmptyPage(
              title: "No archived lists",
              text: "Archive a list from its menu to tuck it away without deleting it.")
          }
        }
        ForEach(lists, content: list)
        ForEach(tasks, content: task)
      }
    }
    .page()
    .animation(.snappy, value: model.shown.model)
    .animation(.snappy, value: session.purging)
    .past(name, which == .trash ? .trash : .archive, about: about)
    .task { await model.run() }
  }

  @ViewBuilder private func list(_ one: Bin.List) -> some View {
    let name = Words.name(one.name)
    let about: String? =
      switch which {
      case .archive: one.tasks > 0 ? String(localized: "\(one.tasks) tasks") : nil
      case .trash:
        String(localized: "List with \(one.tasks) tasks") + " · " + Self.left(one.daysLeft ?? 0)
      }
    let opens: (() -> Void)? =
      which == .archive
      ? { open(Browse.Place(id: one.id, name: one.name, icon: one.icon, color: one.color)) } : nil
    line(
      name, about, opens: opens,
      restore: which == .trash ? "Restore list \(name)" : "Take \(name) out of the archive",
      icon: which == .trash ? .restore : .unarchive, may: one.lookOnly != true
    ) {
      ListIconView(icon: one.icon, color: Tone.list(one.color), size: 20)
    } back: {
      if which == .trash { session.restore(list: one.id) } else { session.archiveList(one.id, false) }
    } purge: {
      if one.owned == true {
        remove(name, "Delete list \(name) for good") { session.purge(list: one.id) }
      }
    }
    .contentShape(.rect)
    .onTapGesture { opens?() }
  }

  private func task(_ one: Bin.Item) -> some View {
    let title = Words.name(one.title)
    let place = one.list.map { String(localized: "In \($0)") } ?? String(localized: "In a list")
    return line(
      title, place + " · " + Self.left(one.daysLeft), restore: "Restore task \(title)",
      icon: .restore, may: one.canPurge == true
    ) {
      // Under the lists' names.
      Color.clear.frame(width: 20, height: 1)
    } back: {
      session.restore(task: one.id)
    } purge: {
      if one.canPurge == true {
        remove(title, "Delete task \(title) for good") { session.purge(task: one.id) }
      }
    }
  }

  private static func left(_ days: Int) -> String {
    days <= 1
      ? String(localized: "Deleted for good within a day")
      : String(localized: "Deleted for good in \(days) days")
  }

  private func line(
    _ name: String, _ about: String?, opens: (() -> Void)? = nil, restore: LocalizedStringKey, icon: Icon,
    may: Bool,
    @ViewBuilder mark: () -> some View, back: @escaping () -> Void,
    @ViewBuilder purge: () -> some View
  ) -> some View {
    HStack(spacing: 10) {
      mark()
      VStack(alignment: .leading, spacing: 0) {
        Text(name).type(Typography.rowTitle).foregroundStyle(Tone.foreground).lineLimit(3)
        if let about {
          Text(about).type(Typography.body).foregroundStyle(Tone.mutedForeground).lineLimit(2)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .accessibilityElement(children: .combine)
      .accessibilityAddTraits(opens == nil ? [] : .isButton)
      .accessibilityAction { opens?() }
      .accessibilityIdentifier("past \(name)")
      HStack(spacing: 0) {
        if may {
          Button(action: back) {
            Glyph(icon, 20).foregroundStyle(Tone.mutedForeground)
              .frame(width: 44, height: 44).contentShape(.rect)
          }
          .buttonStyle(.plain)
          .accessibilityLabel(restore)
          .accessibilityIdentifier("restore \(name)")
        }
        purge()
      }
    }
    .padding(.vertical, 6)
    .frame(minHeight: 56)
    .padding(.leading, 16)
    .padding(.trailing, 6)
    .pageRow()
  }

  private func remove(
    _ name: String, _ label: LocalizedStringKey, _ action: @escaping () -> Void
  ) -> some View {
    Button(action: action) {
      Glyph(.close, 20).foregroundStyle(Tone.destructive)
        .frame(width: 44, height: 44).contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityLabel(label)
    .accessibilityIdentifier("purge \(name)")
  }
}

extension View {
  fileprivate func past(_ name: String, _ icon: Icon, about: String?, heading: Bool = false)
    -> some View
  {
    header(name, about: about, heading: heading) {
      Glyph(icon, 30).foregroundStyle(Tone.mutedForeground)
    }
  }
}
