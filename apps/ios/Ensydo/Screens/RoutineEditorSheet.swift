import EnsydoKit
import SwiftUI

/// New routine, and an existing one's edit: what it's called and its kind, then a row for each
/// thing that can be set, which opens its page. The core decides what each kind offers.
struct RoutineEditorSheet: View {
  private enum Part: Hashable { case look, often, amount, reminders, list, who, category }

  @State private var editor: RoutineEditor
  @State private var path: [Part] = []
  @State private var saving = false
  /// The name of a new one was given the keyboard; `asked`: and again, where iOS didn't.
  @State private var began = false
  @State private var asked = false
  @FocusState private var naming: Bool
  @FocusState private var describing: Bool
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  private let id: String?
  /// A new one's list, until another is picked.
  private let list: String?
  private let spot: RoutineSpot?

  init(session: Session, id: String? = nil, list: String? = nil, spot: RoutineSpot? = nil) {
    self.id = id
    self.list = list
    self.spot = spot
    _editor = State(initialValue: RoutineEditor(session))
  }

  var body: some View {
    NavigationStack(path: $path) {
      Group {
        if let page = editor.page {
          main(page)
            .onAppear {
              guard id == nil, !began else { return }
              (naming, began) = (true, true)
              FocusLog.asked()
              Late.watch()
              Late.look()
              Late.stall("build")
              DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { Late.stall("slide") }
            }
            .task {
              guard id == nil, !asked else { return }
              asked = true
              await FirstField.ask(unless: { !path.isEmpty || saving }) {
                FocusLog.trial("naming was \(naming)")
                naming = true
              }
            }
        } else {
          Color.clear
        }
      }
      .background(Tone.background)
      .navigationTitle(id == nil ? "New routine" : "Edit routine")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
      }
      .navigationDestination(for: Part.self) { part in
        if let page = editor.page {
          ScrollView {
            self.part(part, page).padding(16).frame(maxWidth: .infinity, alignment: .leading)
          }
          .scrollDismissesKeyboard(.interactively)
          .background(Tone.background)
          .navigationTitle(title(part, page))
          .navigationBarTitleDisplayMode(.inline)
        }
      }
    }
    .presentationDetents([.large])
    .presentationDragIndicator(.visible)
    .interactiveDismissDisabled(editor.changed)
    .unsaved(editor.changed)
    .onAppear {
      editor.start(id, list: list, spot: spot)
      if editor.missing { dismiss() }
    }
    .task(id: editor.page?.draft.list) { await editor.people(of: editor.page?.draft.list) }
  }

  private func title(_ part: Part, _ page: RoutineEditor.Page) -> LocalizedStringKey {
    switch part {
    case .look: "Icon and colour"
    case .often: page.limit ? "Limit" : "How often"
    case .amount: "How much"
    case .reminders: "Reminders"
    case .list: "Shared with"
    case .who: "Who"
    case .category: "Category"
    }
  }

  @ViewBuilder private func part(_ part: Part, _ page: RoutineEditor.Page) -> some View {
    switch part {
    case .look: LookPart(editor: editor, page: page)
    case .often: OftenPart(editor: editor, page: page)
    case .amount: AmountPart(editor: editor, page: page)
    case .reminders: RemindersPart(editor: editor, page: page)
    case .list: ListPart(editor: editor, page: page)
    case .who: WhoPart(editor: editor, page: page)
    case .category: CategoryPart(editor: editor, page: page)
    }
  }

  private func main(_ page: RoutineEditor.Page) -> some View {
    let draft = page.draft
    let ink = RoutineInk(draft.color)
    return ScrollView {
      VStack(alignment: .leading, spacing: 16) {
        HStack(spacing: 8) {
          Button { go(.look) } label: {
            RoutineTile(icon: .init(stored: draft.icon), ink: ink, side: 48).contentShape(.rect)
          }
          .buttonStyle(.plain)
          .accessibilityLabel("Icon and colour")
          .accessibilityIdentifier("routine look")
          TextField("Name", text: $editor.name, prompt: .quiet("e.g. Read 20 pages"))
            .type(Typography.titleInput)
            .focused($naming)
            .onChange(of: naming) { FocusLog.trial("naming is \(naming)") }
            .submitLabel(.done)
            .padding(.horizontal, 12)
            .frame(minHeight: 48)
            .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
            .accessibilityIdentifier("routine name")
        }
        TextField(
          "Description", text: $editor.details, prompt: .quiet("Description (optional)"),
          axis: .vertical
        )
        .focused($describing)
        .type(Typography.input)
        .lineLimit(1...6)
        .padding(.horizontal, 12).padding(.vertical, 8)
        .frame(minHeight: 44)
        .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
        .onChange(of: editor.details) { old, new in
          // One line; a longer one from elsewhere is kept, it only can't grow.
          let line = new.replacing("\n", with: " ")
          let most = max(page.descriptionMax, old.count)
          let kept = line.count > most ? String(line.prefix(most)) : line
          if kept != new { editor.details = kept }
        }
        kinds(draft.kind)
        VStack(spacing: 0) {
          row(.often, .routines, page.limit ? "Limit" : "How often", Words.often(page.often))
          if page.showAmount {
            row(
              .amount, .hash, "How much",
              page.once
                ? String(localized: "Once")
                : Words.amount(Double(draft.amount.target), draft.amount.unit))
          }
          row(
            .reminders, .bell, "Reminders",
            draft.reminders.isEmpty
              ? String(localized: "None")
              : draft.reminders.map { Words.time($0) }.joined(separator: ", "))
          if page.showList {
            // Only me, a list others are in, or one nobody else is in.
            row(
              .list, page.inList ? .list : .lock,
              page.inList && !page.shared ? "List" : "Shared with",
              page.lists.first(where: \.on).map { Words.name($0.name) }
                ?? String(localized: "Only me"))
          }
          if page.showWho {
            row(.who, .people, "Who", who(page.who))
          }
          if page.showCategory {
            row(
              .category, .section, "Category",
              page.categories.first(where: \.on).map { Words.name($0.name) } ?? String(localized: "None"))
          }
        }
        if page.showMode {
          ModeChoice(mode: draft.mode ?? .together) { editor.change(.mode($0)) }
        }
      }
      .padding(16)
    }
    .scrollDismissesKeyboard(.interactively)
    .safeAreaInset(edge: .bottom) {
      WideButton(id == nil ? "Create routine" : "Save") { save() }
        .disabled(!editor.canSave || saving)
        .accessibilityIdentifier("save routine")
        .padding(.horizontal, 16).padding(.vertical, 12)
        .background(Tone.background)
    }
    .animation(.snappy, value: page)
  }

  private func who(_ who: RoutineEditor.Page.Who) -> String {
    switch who.mode {
    case .anyone: String(localized: "Anyone")
    case .turns: String(localized: "Taking turns")
    case .one: who.people.first(where: \.one).map { WhoPart.name($0.person) } ?? ""
    }
  }

  /// The keyboard goes first: left up, it would come back with the form and cover its button.
  private func go(_ part: Part) {
    naming = false
    describing = false
    path.append(part)
  }

  private func save() {
    guard !saving else { return }
    saving = true
    Task {
      if await editor.save() != nil { dismiss() }
      saving = false
    }
  }

  private func kinds(_ kind: RoutineKind) -> some View {
    HStack(spacing: 0) {
      ForEach([RoutineKind.build, .avoid, .chore], id: \.self) { one in
        let on = one == kind
        Button { withAnimation(.snappy(duration: 0.2)) { editor.change(.kind(one)) } } label: {
          HStack(spacing: 8) {
            Glyph(one.icon, 16).foregroundStyle(one.color)
            Text(one.name).type(Typography.body)
              .foregroundStyle(on ? Tone.foreground : Tone.mutedForeground)
              .lineLimit(1).minimumScaleFactor(0.7)
          }
          .frame(maxWidth: .infinity, minHeight: 40)
          .background { if on { Capsule().fill(Tone.card).shadow(color: .black.opacity(0.06), radius: 3, y: 1) } }
          .contentShape(.capsule)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityIdentifier("kind \(one.rawValue)")
      }
    }
    .padding(3)
    .background(Tone.fillQuiet, in: .capsule)
    .sensoryFeedback(.selection, trigger: kind)
  }

  private func row(_ part: Part, _ icon: Icon, _ name: LocalizedStringKey, _ value: String) -> some View {
    Button { go(part) } label: {
      HStack(spacing: 10) {
        Glyph(icon, 16).foregroundStyle(Tone.mutedForeground)
        Text(name).type(Typography.row).foregroundStyle(Tone.foreground)
        Text(value).type(Typography.body).foregroundStyle(Tone.mutedForeground).lineLimit(1)
          .frame(maxWidth: .infinity, alignment: .trailing)
        Glyph(.chevronRight, 16).foregroundStyle(Tone.mutedForeground)
      }
      .padding(.horizontal, 4)
      .frame(minHeight: 48)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier("routine \(icon.rawValue)")
  }
}

// MARK: Pages

private struct LookPart: View {
  let editor: RoutineEditor
  let page: RoutineEditor.Page

  var body: some View {
    let color = page.draft.color
    VStack(alignment: .leading, spacing: 16) {
      LazyVGrid(columns: [GridItem(.adaptive(minimum: 44), spacing: 4)], spacing: 4) {
        ForEach(Tints.names, id: \.self) { value in
          Swatch(fill: Tone.list(value), on: color == value) { editor.change(.color(value)) }
            .accessibilityLabel(Words.color(value))
        }
      }
      IconChooser(
        picked: page.draft.icon.map { ListIcon(stored: $0) }, color: RoutineInk(color).icon
      ) { editor.change(.icon($0)) }
    }
  }
}

private struct OftenPart: View {
  let editor: RoutineEditor
  let page: RoutineEditor.Page

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      ForEach(page.presets) { preset in
        Pick(
          name: preset.says.map(Words.often) ?? String(localized: "Custom…"), on: preset.on
        ) { editor.change(.preset(preset.id)) }
        .accessibilityIdentifier("often \(preset.id)")
      }
      if page.custom { custom.padding(.top, 12) }
    }
    .animation(.snappy, value: page)
  }

  /// The unit after its number: "day" after 1, else "days".
  private func unitName(_ unit: String, _ n: Int) -> LocalizedStringKey {
    switch unit {
    case "week": n == 1 ? "week" : "weeks"
    case "month": n == 1 ? "month" : "months"
    default: n == 1 ? "day" : "days"
    }
  }

  @ViewBuilder private var custom: some View {
    let panel = page.panel
    VStack(alignment: .leading, spacing: 16) {
      if panel.shapes.count > 1 {
        Picker("How often", selection: Binding { panel.shape } set: { editor.change(.shape($0)) }) {
          ForEach(panel.shapes, id: \.self) { shape in
            Text(shape == "every" ? "Every" : shape == "days" ? "On days" : "Times").tag(shape)
          }
        }
        .pickerStyle(.segmented)
      }
      switch page.draft.often {
      case .every(let n, let unit, let done):
        Field("often.every") {
          HStack(spacing: 8) {
            NumberField(value: n, range: panel.minEvery...panel.maxEvery) { editor.change(.every($0)) }
            HeldMenu {
              Picker("Unit", selection: Binding { unit } set: { editor.change(.unit($0)) }) {
                ForEach(["day", "week", "month"], id: \.self) { Text(unitName($0, n)).tag($0) }
              }
            } label: {
              Drop(unitName(unit, n))
            }
          }
        }
        if panel.from {
          Field("Repeat from") {
            Picker("Repeat from", selection: Binding { done } set: { editor.change(.from(done: $0)) }) {
              Text("On schedule").tag(false)
              Text("After it’s done").tag(true)
            }
            .pickerStyle(.segmented)
          }
        }
      case .times(let per, let count, _):
        if panel.shape == "days" {
          Field("On these days") {
            HStack(spacing: 4) {
              ForEach(panel.days) { day in
                Button { editor.change(.day(day.day)) } label: {
                  Text(Words.weekday(day.day).prefix(2)).type(Typography.body).lineLimit(1)
                    .foregroundStyle(day.on ? Tone.stateForeground : Tone.foreground)
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .background(
                      day.on ? Tone.state : Tone.fillQuiet,
                      in: .rect(cornerRadius: Corner.control, style: .continuous))
                }
                .buttonStyle(.plain)
                .accessibilityLabel(Words.weekday(day.day, full: true))
                .accessibilityAddTraits(day.on ? .isSelected : [])
              }
            }
          }
        }
        Field(panel.atMost ? "At most" : "How many") {
          HStack(spacing: 8) {
            NumberField(value: count, range: panel.minCount...panel.maxCount) {
              editor.change(.count($0))
            }
            if panel.shape != "days" {
              HeldMenu {
                Picker("Per", selection: Binding { per } set: { editor.change(.per($0)) }) {
                  Text("a day").tag("day")
                  Text("a week").tag("week")
                  Text("a month").tag("month")
                }
              } label: {
                Drop(per == "week" ? "a week" : per == "month" ? "a month" : "a day")
              }
            }
          }
        }
      }
    }
  }
}

private struct AmountPart: View {
  let editor: RoutineEditor
  let page: RoutineEditor.Page
  @State private var own = ""
  @FocusState private var typing: Bool

  var body: some View {
    let amount = page.draft.amount
    VStack(alignment: .leading, spacing: 16) {
      Field("Target") {
        NumberField(value: amount.target, range: 1...page.amount.max) { editor.change(.target($0)) }
          .accessibilityIdentifier("routine target")
      }
      Field("Unit") {
        Flow(spacing: 8) {
          ForEach(page.amount.units, id: \.self) { unit in
            let on = !page.amount.own && unit == amount.unit
            Button {
              own = ""
              typing = false
              editor.change(.amountUnit(unit))
            } label: {
              Text(Words.unit(unit, 2)).type(Typography.body)
                .foregroundStyle(on ? Tone.stateForeground : Tone.foreground)
                .padding(.horizontal, 14)
                .frame(minHeight: 40)
                .background(
                  on ? Tone.state : Tone.fillQuiet,
                  in: .rect(cornerRadius: Corner.control, style: .continuous))
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(on ? .isSelected : [])
          }
        }
      }
      Field("Own word") {
        TextField("Own word", text: $own, prompt: Text(verbatim: ""))
          .type(Typography.input)
          .focused($typing)
          .submitLabel(.done)
          .padding(.horizontal, 12)
          .frame(minHeight: 44)
          .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
          .onChange(of: own) {
            if own.count > page.amount.ownMax { own = String(own.prefix(page.amount.ownMax)) }
          }
          .onChange(of: typing) { if !typing { apply() } }
          .onSubmit(apply)
      }
      Field("Each tap adds") {
        NumberField(value: amount.step, range: 1...page.amount.max) { editor.change(.step($0)) }
      }
    }
    .onChange(of: page.amount.own, initial: true) { own = page.amount.own ? amount.unit : "" }
    // Back was tapped with the keyboard still up.
    .onDisappear(perform: apply)
  }

  private func apply() {
    let word = own.trimmingCharacters(in: .whitespaces)
    if !word.isEmpty, word != page.draft.amount.unit { editor.change(.amountUnit(word)) }
  }
}

private struct RemindersPart: View {
  let editor: RoutineEditor
  let page: RoutineEditor.Page
  @State private var adding = false
  @State private var time = Calendar.current.date(bySettingHour: 9, minute: 0, second: 0, of: .now) ?? .now

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      ForEach(page.draft.reminders, id: \.self) { at in
        HStack(spacing: 10) {
          Glyph(.bell, 16).foregroundStyle(Tone.mutedForeground)
          Text(Words.time(at)).type(Typography.row).foregroundStyle(Tone.foreground)
            .frame(maxWidth: .infinity, alignment: .leading)
          Button { editor.change(.removeReminder(at)) } label: {
            Glyph(.close, 16).foregroundStyle(Tone.mutedForeground)
              .frame(width: 44, height: 44).contentShape(.rect)
          }
          .buttonStyle(.plain)
          .accessibilityLabel("Remove reminder at \(Words.time(at))")
        }
        .padding(.leading, 4)
        .frame(minHeight: 48)
      }
      if adding {
        DatePicker("Time", selection: $time, displayedComponents: .hourAndMinute)
          .datePickerStyle(.wheel)
          .labelsHidden()
          .frame(maxWidth: .infinity)
        HStack(spacing: 8) {
          WideButton("Cancel", quiet: true) { adding = false }
          WideButton("Add") {
            editor.change(.addReminder(Words.clock(time)))
            adding = false
          }
        }
      } else if page.canAddReminder {
        Button { adding = true } label: {
          HStack(spacing: 10) {
            Glyph(.add, 16)
            Text("Add a reminder").type(Typography.row)
            Spacer(minLength: 0)
          }
          .foregroundStyle(Tone.primaryText)
          .padding(.leading, 4)
          .frame(minHeight: 48)
          .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("add reminder")
      }
      Text("On days it’s due, until it’s done.")
        .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
        .padding(.top, 12).padding(.leading, 4)
    }
    .animation(.snappy, value: page)
    .animation(.snappy, value: adding)
  }
}

private struct CategoryPart: View {
  let editor: RoutineEditor
  let page: RoutineEditor.Page

  var body: some View {
    VStack(spacing: 0) {
      Pick(name: String(localized: "None"), on: !page.categories.contains(where: \.on)) {
        editor.change(.category(nil))
      }
      ForEach(page.categories) { one in
        Pick(name: Words.name(one.name), on: one.on) { editor.change(.category(one.id)) }
      }
    }
  }
}

/// Only the user's, or a list's: its people see it too.
private struct ListPart: View {
  let editor: RoutineEditor
  let page: RoutineEditor.Page

  var body: some View {
    VStack(spacing: 0) {
      Pick(name: String(localized: "Only me"), on: !page.inList) { editor.change(.list(nil)) }
      ForEach(page.lists) { one in
        Pick(name: Words.name(one.name), on: one.on) { editor.change(.list(one.id)) }
          .accessibilityIdentifier("in \(one.name)")
      }
    }
  }
}

/// Who does a chore in a list with others.
private struct WhoPart: View {
  let editor: RoutineEditor
  let page: RoutineEditor.Page

  static func name(_ person: RoutinePerson) -> String {
    person.you ? String(localized: "\(person.name) (you)") : person.name
  }

  var body: some View {
    let who = page.who
    VStack(alignment: .leading, spacing: 0) {
      Pick(name: String(localized: "Anyone"), on: who.mode == .anyone) { editor.change(.who(.anyone)) }
      Pick(name: String(localized: "Taking turns"), on: who.mode == .turns) {
        editor.change(.who(.turns))
      }
      if who.mode == .turns {
        ForEach(who.people) { one in
          person(one.person, on: one.inTurns) {
            editor.change(.turn(one.person.id, on: !one.inTurns))
          }
          .disabled(one.fixed)
        }
        Text("Next turn: whoever did it longest ago.")
          .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
          .padding(.vertical, 8).padding(.leading, 4)
      }
      Pick(name: String(localized: "Always one person"), on: who.mode == .one) {
        editor.change(.who(.one))
      }
      if who.mode == .one {
        ForEach(who.people) { one in
          person(one.person, on: one.one) { editor.change(.one(one.person.id)) }
        }
      }
    }
    .animation(.snappy, value: page)
  }

  private func person(_ person: RoutinePerson, on: Bool, tap: @escaping () -> Void) -> some View {
    Button(action: tap) {
      HStack(spacing: 10) {
        Face(avatar: person.avatar, size: 28)
        Text(Self.name(person)).type(Typography.row).foregroundStyle(Tone.foreground).lineLimit(1)
          .frame(maxWidth: .infinity, alignment: .leading)
        if on { Glyph(.check, 18).foregroundStyle(Tone.primaryText) }
      }
      .padding(.leading, 20).padding(.trailing, 4)
      .frame(minHeight: 48)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityAddTraits(on ? .isSelected : [])
  }
}

/// Whose check-ins count in a list with others.
struct ModeChoice: View {
  let mode: RoutineEditor.Page.Mode
  let pick: (RoutineEditor.Page.Mode) -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Text("Who counts?").type(Typography.label).foregroundStyle(Tone.mutedForeground)
        .padding(.leading, 4)
      choice(
        .together, "Together",
        "One track: anyone’s check-in counts. Walk the dog, water the plants.")
      choice(
        .each, "Each of us", "Everyone their own track, side by side. Run 3× a week with friends.")
      Text("The list’s members see it and its history.")
        .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
        .padding(.top, 8).padding(.leading, 4)
    }
  }

  private func choice(
    _ one: RoutineEditor.Page.Mode, _ name: LocalizedStringKey, _ says: LocalizedStringKey
  ) -> some View {
    Button { pick(one) } label: {
      HStack(spacing: 10) {
        VStack(alignment: .leading, spacing: 2) {
          Text(name).type(Typography.row).foregroundStyle(Tone.foreground)
          Text(says).type(Typography.meta).foregroundStyle(Tone.mutedForeground)
            .multilineTextAlignment(.leading)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        if one == mode { Glyph(.check, 18).foregroundStyle(Tone.primaryText) }
      }
      .padding(.horizontal, 4).padding(.vertical, 8)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityAddTraits(one == mode ? .isSelected : [])
    .accessibilityIdentifier("counts \(one.rawValue)")
  }
}

// MARK: Parts

private struct Field<Content: View>: View {
  let name: LocalizedStringKey
  @ViewBuilder let content: Content

  init(_ name: LocalizedStringKey, @ViewBuilder content: () -> Content) {
    self.name = name
    self.content = content()
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(name).type(Typography.label).foregroundStyle(Tone.mutedForeground)
      content
    }
  }
}

/// One of several, with a check when it's the one.
struct Pick: View {
  let name: String
  let on: Bool
  let tap: () -> Void

  var body: some View {
    Button(action: tap) {
      HStack(spacing: 10) {
        Text(name).type(Typography.row).foregroundStyle(Tone.foreground)
          .frame(maxWidth: .infinity, alignment: .leading)
        if on { Glyph(.check, 18).foregroundStyle(Tone.primaryText) }
      }
      .padding(.horizontal, 4)
      .frame(minHeight: 48)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityAddTraits(on ? .isSelected : [])
  }
}

/// What a menu has chosen.
private struct Drop: View {
  let name: LocalizedStringKey
  init(_ name: LocalizedStringKey) { self.name = name }

  var body: some View {
    HStack(spacing: 6) {
      Text(name).type(Typography.input).foregroundStyle(Tone.foreground)
      Spacer(minLength: 0)
      Glyph(.chevronDown, 14).foregroundStyle(Tone.mutedForeground)
    }
    .padding(.horizontal, 12)
    .frame(maxWidth: .infinity, minHeight: 44)
    .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
    .contentShape(.rect)
  }
}

/// A whole number typed or stepped: it counts as soon as it's in range, and is put in range when
/// the field is left.
private struct NumberField: View {
  let value: Int
  let range: ClosedRange<Int>
  let set: (Int) -> Void
  @State private var text = ""
  @FocusState private var typing: Bool

  var body: some View {
    HStack(spacing: 0) {
      step(.none, "One less", value > range.lowerBound) { set(value - 1) }
      TextField("Number", text: $text)
        .type(Typography.input)
        .monospacedDigit()
        .multilineTextAlignment(.center)
        .keyboardType(.numberPad)
        .focused($typing)
      step(.add, "One more", value < range.upperBound) { set(value + 1) }
    }
    .frame(maxWidth: .infinity, minHeight: 44)
    .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
    .onChange(of: value, initial: true) { if !typing || Int(text) != value { text = String(value) } }
    .onChange(of: text) {
      if typing, let n = Int(text), range.contains(n), n != value { set(n) }
    }
    .onChange(of: typing) {
      guard !typing else { return }
      if let n = Int(text) {
        let fit = min(max(n, range.lowerBound), range.upperBound)
        if fit != value { set(fit) }
        text = String(fit)
      } else {
        text = String(value)
      }
    }
  }

  private func step(
    _ icon: Icon, _ name: LocalizedStringKey, _ on: Bool, _ tap: @escaping () -> Void
  ) -> some View {
    Button {
      typing = false
      tap()
    } label: {
      Glyph(icon, 16).foregroundStyle(Tone.mutedForeground)
        .frame(width: 44, height: 44).contentShape(.rect)
    }
    .buttonStyle(.plain)
    .disabled(!on)
    .opacity(on ? 1 : 0.4)
    .accessibilityLabel(name)
  }
}
