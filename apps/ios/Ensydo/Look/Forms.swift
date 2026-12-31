import SwiftUI

// What the pages and sheets with fields to fill in are made of: log-in, passwords, codes, the
// recovery key.

extension EnvironmentValues {
  /// Fields and quiet buttons lie on the page's own ground, not on a card: they're as light as one.
  @Entry var onGround = false
}

/// A page to fill in, its name at the top; the way back is in the bar.
struct FormPage<Content: View>: View {
  let title: String
  /// The first page, with no way back in its bar.
  let root: Bool
  @ViewBuilder let content: Content

  init(_ title: String, root: Bool = false, @ViewBuilder content: () -> Content) {
    self.title = title
    self.root = root
    self.content = content()
  }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 16) { content }
        .padding(.horizontal, 16)
        .padding(.top, 4)
        .padding(.bottom, 24)
        .frame(maxWidth: 480)
        // On a wide screen in line with the page's name.
        .frame(maxWidth: .infinity, alignment: .leading)
    }
    .scrollBounceBehavior(.basedOnSize)
    .scrollDismissesKeyboard(.interactively)
    .background(Tone.ground.ignoresSafeArea())
    .header(title, root: root, finds: false) {}
    .environment(\.grounded, true)
    .environment(\.onGround, true)
    // Nobody finds out here what a cut off name would have said.
    .environment(\.titleLines, 4)
  }
}

/// A sheet with its title at the left and Cancel at the right, as tall as what it holds. Its fields
/// lie on cards, lighter than the sheet.
struct SheetForm<Content: View>: View {
  let title: LocalizedStringKey
  /// Nil: there's nothing to cancel.
  let close: (() -> Void)?
  @ViewBuilder let content: Content

  init(
    _ title: LocalizedStringKey, close: (() -> Void)?, @ViewBuilder content: () -> Content
  ) {
    self.title = title
    self.close = close
    self.content = content()
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      HStack(spacing: 12) {
        Text(title).type(Typography.sheetTitle).foregroundStyle(Tone.foreground)
          .accessibilityAddTraits(.isHeader)
        Spacer(minLength: 0)
        if let close { TextAction("Cancel", action: close) }
      }
      .frame(minHeight: ControlSize.control)
      content
    }
    .padding(.horizontal, 16)
    .padding(.top, 12)
    .padding(.bottom, 20)
    .fitted(on: Tone.ground)
    .scrollDismissesKeyboard(.interactively)
  }
}

/// A line of quiet words in a form.
struct FormText: View {
  let words: Text
  init(_ words: LocalizedStringKey) { self.words = Text(words) }

  var body: some View {
    words.type(Typography.body).foregroundStyle(Tone.mutedForeground)
      .fixedSize(horizontal: false, vertical: true)
  }
}

struct FormCard<Content: View>: View {
  @ViewBuilder let content: Content

  var body: some View {
    VStack(alignment: .leading, spacing: 16) { content }
      .environment(\.onGround, false)
      .padding(16)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(Tone.cardsCard, in: .rect(cornerRadius: Corner.card, style: .continuous))
  }
}

/// One thing to type, its name above it.
struct FormField: View {
  /// `secret`: dots, though no password to save.
  enum Kind { case email, password, newPassword, secret, code, server, link, key, plain }

  let name: LocalizedStringKey
  let kind: Kind
  let id: String
  /// What's there while nothing is typed.
  let prompt: String
  @Binding var text: String
  /// A secret one's letters can be seen.
  @State private var seen = false
  @Environment(\.onGround) private var onGround
  /// The field being typed into, by its `id`.
  private let focus: FocusState<String?>.Binding

  init(
    _ name: LocalizedStringKey, _ text: Binding<String>, _ kind: Kind = .plain, id: String,
    focus: FocusState<String?>.Binding, prompt: String = ""
  ) {
    self.focus = focus
    self.name = name
    self.prompt = prompt
    _text = text
    self.kind = kind
    self.id = id
  }

  private var secret: Bool { kind == .password || kind == .newPassword }

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(name).type(Typography.label).foregroundStyle(Tone.mutedForeground)
        .accessibilityHidden(true)
      HStack(spacing: 8) {
        field
          .type(Typography.input)
          .foregroundStyle(Tone.foreground)
          .textInputAutocapitalization(kind == .key ? .characters : .never)
          .autocorrectionDisabled()
          .textContentType(content)
          .keyboardType(keyboard)
          .focused(focus, equals: id)
          // With an empty prompt the field has no name of its own.
          .accessibilityLabel(Text(name))
          .accessibilityIdentifier(id)
          .modifier(SecretWhenLeft(on: kind == .key || kind == .secret || secret))
        if secret {
          Button { seen.toggle() } label: {
            Glyph(seen ? .hidden : .seen, 18).foregroundStyle(Tone.mutedForeground)
              .frame(width: 32, height: 32).contentShape(.rect)
          }
          .buttonStyle(.plain)
          .accessibilityLabel(seen ? Text("Hide password") : Text("Show password"))
        }
      }
      .padding(.leading, 12)
      .padding(.trailing, secret ? 6 : 12)
      .frame(minHeight: onGround ? ControlSize.controlLg : ControlSize.control)
      .background(
        onGround ? Tone.cardsCard : Tone.fillQuiet,
        in: .rect(cornerRadius: Corner.control, style: .continuous))
      .contentShape(.rect)
      .onTapGesture { focus.wrappedValue = id }
    }
  }

  @ViewBuilder private var field: some View {
    if kind == .secret || (secret && !seen) {
      SecureField(name, text: $text, prompt: Text(verbatim: prompt))
    } else {
      TextField(name, text: $text, prompt: Text(verbatim: prompt), axis: kind == .key ? .vertical : .horizontal)
        .fontDesign(kind == .key ? .monospaced : nil)
    }
  }

  private var content: UITextContentType? {
    switch kind {
    case .email: Launch.typedPassword ? nil : .username
    case .password: Launch.typedPassword ? .oneTimeCode : .password
    case .newPassword: Launch.typedPassword ? .oneTimeCode : .newPassword
    case .code: .oneTimeCode
    case .server, .link: .URL
    case .key, .secret, .plain: nil
    }
  }

  private var keyboard: UIKeyboardType {
    switch kind {
    case .email: .emailAddress
    case .code: .numbersAndPunctuation
    case .server, .link: .URL
    case .key, .secret: .asciiCapable
    case .password, .newPassword, .plain: .default
    }
  }
}

/// Six digits, each in its box: they go off by themselves with the last one. One field to iOS and to
/// VoiceOver, so that a code from a mail or a password manager is offered for it.
struct CodeBoxes: View {
  let name: LocalizedStringKey
  @Binding var text: String
  let full: () -> Void
  private let focus: FocusState<String?>.Binding
  /// The code that went off already.
  @State private var sent: String?
  /// They're off while the server looks at a code.
  @State private var asked = false
  @Environment(\.isEnabled) private var enabled

  private static let count = 6
  static let id = "code"

  init(
    _ name: LocalizedStringKey, _ text: Binding<String>, focus: FocusState<String?>.Binding,
    full: @escaping () -> Void
  ) {
    self.name = name
    _text = text
    self.focus = focus
    self.full = full
  }

  var body: some View {
    HStack(spacing: 8) {
      ForEach(0..<Self.count, id: \.self) { box($0) }
    }
    .accessibilityHidden(true)
    .overlay {
      TextField(name, text: $text, prompt: Text(verbatim: ""))
        .keyboardType(.numberPad)
        .textContentType(.oneTimeCode)
        .focused(focus, equals: Self.id)
        // The boxes show it.
        .foregroundStyle(.clear)
        .tint(.clear)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        // Nobody sees where the caret is: once there's a digit, a tap leaves it at the end.
        .allowsHitTesting(text.isEmpty)
        .accessibilityLabel(Text(name))
        .accessibilityIdentifier(Self.id)
    }
    .contentShape(.rect)
    .onTapGesture { focus.wrappedValue = Self.id }
    .onChange(of: text) {
      let digits = String(text.filter { $0.isASCII && $0.isNumber }.prefix(Self.count))
      guard digits == text else { return text = digits }
      if digits.count < Self.count { return sent = nil }
      guard digits != sent else { return }
      sent = digits
      full()
    }
    .onChange(of: enabled) {
      // Emptied after a wrong code: the next one can be typed. VoiceOver says what was wrong first.
      if enabled && asked && text.isEmpty && !UIAccessibility.isVoiceOverRunning {
        focus.wrappedValue = Self.id
      }
      asked = !enabled && text.count == Self.count
    }
  }

  private func box(_ at: Int) -> some View {
    let digits = Array(text.prefix(Self.count))
    let next = focus.wrappedValue == Self.id && at == digits.count
    return Text(verbatim: at < digits.count ? String(digits[at]) : " ")
      .type(Typography.title).monospacedDigit()
      .foregroundStyle(Tone.foreground)
      .dynamicTypeSize(...DynamicTypeSize.accessibility1)
      .frame(maxWidth: .infinity, minHeight: 56)
      .background(Tone.cardsCard, in: .rect(cornerRadius: Corner.control, style: .continuous))
      .overlay {
        if next {
          Capsule().fill(Tone.primary).frame(width: 2, height: 24)
        }
      }
  }
}

/// What went wrong, said aloud as it comes.
struct FormError: View {
  let words: String?

  var body: some View {
    if let words {
      Text(verbatim: words).type(Typography.xs).foregroundStyle(Tone.destructive)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityIdentifier("problem")
        .onAppear { AccessibilityNotification.Announcement(words).post() }
        .onChange(of: words) { AccessibilityNotification.Announcement(words).post() }
    }
  }
}

/// Words that do something, as high as a finger needs.
struct TextAction: View {
  let name: LocalizedStringKey
  /// Beside a button that matters more.
  let quiet: Bool
  let action: () -> Void

  init(_ name: LocalizedStringKey, quiet: Bool = false, action: @escaping () -> Void) {
    self.name = name
    self.quiet = quiet
    self.action = action
  }

  var body: some View {
    Button(action: action) {
      Text(name).type(Typography.bodyMedium)
        .foregroundStyle(quiet ? Tone.mutedForeground : Tone.primaryText)
        .frame(minHeight: ControlSize.control).contentShape(.rect)
    }
    .buttonStyle(.plain)
  }

  /// In the middle of the page, each of its lines too when large text needs more than one.
  var centered: some View { multilineTextAlignment(.center).frame(maxWidth: .infinity) }
}

/// The way to the other page at a form's end: a question, and what to do then.
struct Aside: View {
  let ask: LocalizedStringKey
  let name: LocalizedStringKey
  let action: () -> Void

  init(_ ask: LocalizedStringKey, _ name: LocalizedStringKey, action: @escaping () -> Void) {
    self.ask = ask
    self.name = name
    self.action = action
  }

  var body: some View {
    Button(action: action) {
      (Text(ask).foregroundStyle(Tone.mutedForeground) + Text(verbatim: " ")
        + Text(name).foregroundStyle(Tone.primaryText))
        .type(Typography.bodyMedium)
        .multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, minHeight: ControlSize.control)
        .contentShape(.rect)
    }
    .buttonStyle(.plain)
  }
}

/// The main button of a form, turning while it works.
struct FormButton: View {
  let name: LocalizedStringKey
  let busy: Bool
  let action: () -> Void

  init(_ name: LocalizedStringKey, busy: Bool = false, action: @escaping () -> Void) {
    self.name = name
    self.busy = busy
    self.action = action
  }

  var body: some View {
    if busy {
      ProgressView().tint(Tone.primaryForeground)
        .frame(maxWidth: .infinity, minHeight: 48)
        .background(
          Tone.primary.opacity(0.5), in: .rect(cornerRadius: Corner.control, style: .continuous))
    } else {
      WideButton(name, action: action)
    }
  }
}

/// One thing a report or feedback sends, after its name.
struct SentFact: View {
  let name: LocalizedStringKey
  let value: String
  @Environment(\.dynamicTypeSize) private var size

  init(_ name: LocalizedStringKey, _ value: String) {
    self.name = name
    self.value = value
  }

  var body: some View {
    // In large text the name goes above: beside the value it would break in the middle of a word.
    let large = size.isAccessibilitySize
    let layout =
      large
      ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0))
      : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 12))
    layout {
      Text(name).frame(width: large ? nil : 96, alignment: .leading)
      Text(verbatim: value).foregroundStyle(Tone.foreground)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
    .accessibilityElement(children: .combine)
  }
}

/// A key or codes to write down, in even letters.
struct KeyBox: View {
  /// Each on its line.
  let lines: [String]

  var body: some View {
    VStack(spacing: 4) {
      // A key's groups stay in their lines, smaller in large text; a token or a command wraps.
      ForEach(lines, id: \.self) {
        Text(verbatim: $0).lineLimit(lines.count > 1 ? 1 : nil).minimumScaleFactor(0.5)
      }
    }
    .font(.system(.callout, design: .monospaced).weight(.medium))
    .foregroundStyle(Tone.foreground)
    .textSelection(.enabled)
    .frame(maxWidth: .infinity)
    .padding(.vertical, 14)
    .padding(.horizontal, 12)
    .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
    .secretWhenLeft()
  }

  /// A recovery key's groups, four to a line.
  static func lines(of key: String) -> [String] {
    let groups = key.split(separator: "-").map(String.init)
    return stride(from: 0, to: groups.count, by: 4).map {
      groups[$0..<min($0 + 4, groups.count)].joined(separator: "-")
    }
  }
}

/// Not in the picture iOS takes of the app for the app switcher: hidden as soon as it's left.
struct SecretWhenLeft: ViewModifier {
  var on = true
  @Environment(\.scenePhase) private var scene

  func body(content: Content) -> some View {
    content.privacySensitive(on).opacity(on && scene != .active ? 0 : 1)
  }
}

extension View {
  func secretWhenLeft() -> some View { modifier(SecretWhenLeft()) }
}

enum Pasteboard {
  /// Copies a secret: it's forgotten after two minutes, and stays on this device unless it's meant
  /// for another of the user's (`shared`: iOS's own clipboard between them).
  @MainActor static func secret(_ text: String, shared: Bool = false) {
    UIPasteboard.general.setItems(
      [["public.utf8-plain-text": text]],
      options: [.localOnly: !shared, .expirationDate: Date(timeIntervalSinceNow: 120)])
  }
}

/// Hands something on to Files, a password manager or the printer: iOS has them all behind one button.
struct ShareWide<Item: Transferable>: View {
  let name: LocalizedStringKey
  let item: Item
  let title: LocalizedStringKey

  var body: some View {
    ShareLink(item: item, preview: SharePreview(Text(title))) {
      Text(name).type(Typography.rowMedium).foregroundStyle(Tone.foreground)
        .frame(maxWidth: .infinity, minHeight: 48)
        .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
        .contentShape(.rect)
    }
    .buttonStyle(.plain)
  }
}

/// A line to type into with its button beside it.
struct FieldAndButton: View {
  let prompt: LocalizedStringKey
  @Binding var text: String
  let button: LocalizedStringKey
  let ready: Bool
  let quiet: Bool
  let email: Bool
  let id: String
  let go: () -> Void

  init(
    _ prompt: LocalizedStringKey, _ text: Binding<String>, button: LocalizedStringKey, ready: Bool,
    quiet: Bool = false, email: Bool = false, id: String, go: @escaping () -> Void
  ) {
    self.prompt = prompt
    _text = text
    self.button = button
    self.ready = ready
    self.quiet = quiet
    self.email = email
    self.id = id
    self.go = go
  }

  var body: some View {
    HStack(spacing: 8) {
      TextField(prompt, text: $text, prompt: .quiet(prompt))
        .type(Typography.input)
        .textContentType(email ? .emailAddress : nil)
        .keyboardType(email ? .emailAddress : .default)
        .textInputAutocapitalization(email ? .never : .sentences)
        .autocorrectionDisabled(email)
        .submitLabel(email ? .send : .done)
        .onSubmit { if ready { go() } }
        .accessibilityIdentifier(id)
        .padding(.horizontal, 12)
        .frame(minHeight: 48)
        .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
      Button(action: go) {
        Text(button).type(Typography.rowMedium)
          .foregroundStyle(quiet ? Tone.foreground : Tone.primaryForeground)
          .opacity(quiet && !ready ? 0.5 : 1)
          .padding(.horizontal, 18).frame(minHeight: 48)
          .background(
            quiet ? Tone.fillQuiet : Tone.primary.opacity(ready ? 1 : 0.5),
            in: .rect(cornerRadius: Corner.control, style: .continuous))
          .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .disabled(!ready)
      .accessibilityIdentifier("go \(id)")
    }
  }
}
