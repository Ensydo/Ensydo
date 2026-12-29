import EnsydoKit
import PhotosUI
import SwiftUI

/// The user's own name, picture or letters: what the people they share with see.
struct ProfilePage: View {
  private enum Field { case name, letters }
  private enum Side { case picture, letters }

  let settings: Settings
  @Environment(Session.self) private var session
  @FocusState private var typing: Field?
  @State private var name = Typed()
  @State private var letters = Typed()
  /// The picture was asked for and there's none yet.
  @State private var wanted = false
  @State private var picked: PhotosPickerItem?
  @State private var unusable = false

  private var own: Settings.Own? { settings.profile }
  private var side: Side { own?.avatar.picture != nil || wanted ? .picture : .letters }

  var body: some View {
    SettingsGroup {
      head
      field(
        "Name", $name.text, .name,
        prompt: session.email?.split(separator: "@").first.map(String.init)
      )
      .textContentType(.name)
      .textInputAutocapitalization(.words)
    }
    .disabled(own == nil)
    .onChange(of: own, initial: true) { fill() }
    .onChange(of: typing) { was, _ in save(was) }
    .onDisappear { save(typing) }
    .unsaved(typing != nil && own != nil && (name.changed || letters.changed))
    .onChange(of: name.text) { name.text = String(name.text.prefix(100)) }
    .onChange(of: letters.text) { letters.text = String(letters.text.prefix(2)) }
    .task(id: picked) { await use(picked) }
    if own != nil {
      if side == .picture {
        SettingsGroup { picture }
      } else {
        SettingsGroup(hint: "Empty: from your name.") {
          field("Letters", $letters.text, .letters, prompt: own?.avatar.letters)
            .textInputAutocapitalization(.characters)
            .autocorrectionDisabled()
        }
        SettingsGroup("Colour") { colors }
      }
    }
  }

  private var head: some View {
    HStack(spacing: 16) {
      OwnFace(avatar: own?.avatar, size: 64)
      Picker("Show", selection: Binding { side } set: { show($0) }) {
        Text("Picture").tag(Side.picture)
        Text("Letters").tag(Side.letters)
      }
      .pickerStyle(.segmented)
      .labelsHidden()
    }
    .padding(.vertical, 8)
  }

  private func field(
    _ name: LocalizedStringKey, _ text: Binding<String>, _ field: Field, prompt: String?
  ) -> some View {
    HStack(spacing: 12) {
      Text(name).foregroundStyle(Tone.foreground)
      TextField(name, text: text, prompt: prompt.map { Text(verbatim: $0).foregroundStyle(Tone.subtleForeground) })
        .multilineTextAlignment(.trailing)
        .focused($typing, equals: field)
        .submitLabel(.done)
    }
    .contentShape(.rect)
    .onTapGesture { typing = field }
  }

  @ViewBuilder private var picture: some View {
    PhotosPicker(selection: $picked, matching: .images) {
      Text(own?.avatar.picture == nil ? "Upload picture" : "Change picture")
        .foregroundStyle(Tone.foreground)
    }
    if unusable {
      Text("That picture couldn’t be used. Try another one.")
        .type(Typography.meta).foregroundStyle(Tone.destructive)
    }
  }

  private var colors: some View {
    LazyVGrid(columns: [GridItem(.adaptive(minimum: 44), spacing: 4)], spacing: 4) {
      let mine = own?.color ?? ""
      Swatch(fill: Tone.habitNeutral, on: mine.isEmpty) { session.editProfile(.color(nil)) }
        .accessibilityLabel("Default")
      ForEach(settings.profileColors, id: \.self) { value in
        Swatch(fill: Tints.color(value), on: mine == value) { session.editProfile(.color(value)) }
          .accessibilityLabel(Words.color(value))
      }
    }
  }

  /// What another device changed, unless it's being typed here.
  private func fill() {
    name.follow(own?.name ?? "", typing: typing == .name)
    letters.follow(own?.initials ?? "", typing: typing == .letters)
    if own?.avatar.picture != nil { wanted = false }
  }

  private func save(_ field: Field?) {
    guard own != nil, let field else { return }
    switch field {
    case .name:
      if let new = name.take(cleaned: Typed.trimmed) { session.editProfile(.name(new)) }
    case .letters:
      if let new = letters.take(cleaned: { Typed.trimmed($0).uppercased() }) {
        session.editProfile(.letters(new))
      }
    }
  }

  private func show(_ side: Side) {
    unusable = false
    switch side {
    case .letters:
      wanted = false
      if own?.avatar.picture != nil { session.editProfile(.picture(nil)) }
    case .picture:
      if let kept = settings.ownAvatar { session.editProfile(.picture(kept)) } else { wanted = true }
    }
  }

  private func use(_ item: PhotosPickerItem?) async {
    guard let item else { return }
    let data = try? await item.loadTransferable(type: Data.self)
    guard !Task.isCancelled else { return }
    let url = data.flatMap(Self.shrunk)
    unusable = url == nil
    if let url { session.editProfile(.picture(url)) }
    // The same picture can be chosen again.
    picked = nil
  }

  /// The middle of the picture as a small square, drawn anew: nothing the camera wrote goes along.
  static func shrunk(_ data: Data) -> String? {
    guard let image = UIImage(data: data), image.size.width > 0, image.size.height > 0 else {
      return nil
    }
    let side = 128.0
    let scale = side / min(image.size.width, image.size.height)
    let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = true
    let small = UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format)
      .image { context in
        UIColor.white.setFill()
        context.fill(CGRect(x: 0, y: 0, width: side, height: side))
        image.draw(
          in: CGRect(
            x: (side - size.width) / 2, y: (side - size.height) / 2, width: size.width,
            height: size.height))
      }
    for quality in [0.85, 0.7, 0.5] {
      guard let jpeg = small.jpegData(compressionQuality: quality) else { return nil }
      let url = "data:image/jpeg;base64," + jpeg.base64EncodedString()
      if url.count <= ProfileChange.longestPicture { return url }
    }
    return nil
  }
}
