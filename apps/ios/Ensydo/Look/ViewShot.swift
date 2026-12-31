import EnsydoKit
import SwiftUI
import UIKit
import Vision

/// The page under the sheets as it's on screen, twice from the same moment.
// @feature:feedback.screenshot-take
struct ViewShot: Identifiable {
  /// Without the user's own text and pictures.
  let greyed: UIImage
  /// As it is. Never in a file, and gone with the form.
  let shown: UIImage
  let id = UUID()

  /// Takes it; nil when it can't be. `words`: the user's own texts, grey whatever they say;
  /// nil: they aren't known, so every text is.
  static func take(words: Set<String>?) async -> ViewShot? {
    // A sheet has a view of its own, so none is in it.
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let window = scenes.lazy.compactMap(\.keyWindow).first ?? scenes.first?.windows.first
    guard let page = window?.rootViewController?.view, page.bounds.width > 0, page.bounds.height > 0
    else { return nil }
    let format = UIGraphicsImageRendererFormat()
    format.scale = 2
    format.opaque = true
    format.preferredRange = .standard
    var drawn = false
    let shown = UIGraphicsImageRenderer(size: page.bounds.size, format: format).image { _ in
      drawn = page.drawHierarchy(in: page.bounds, afterScreenUpdates: false)
    }
    guard drawn else { return nil }
    let greyed = await Task.detached { grey(shown, words: words) }.value
    return greyed.map { ViewShot(greyed: $0, shown: shown) }
  }

  nonisolated private static func grey(_ shown: UIImage, words: Set<String>?) -> UIImage? {
    guard let picture = shown.cgImage else { return nil }
    // Nothing read: everything is grey.
    let own = Greying.own(ownTexts(), without: words)
    let keep = lines(in: picture).filter { Greying.isOwn($0.text, own) }.map(\.part)
    let (width, height) = (picture.width, picture.height)
    let row = width * 4
    var pixels = [UInt8](repeating: 255, count: row * height)
    func paper(_ bytes: UnsafeMutableRawBufferPointer) -> CGContext? {
      CGContext(
        data: bytes.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: row,
        space: CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
    }
    let read = pixels.withUnsafeMutableBytes { bytes in
      let paper = paper(bytes)
      paper?.draw(picture, in: CGRect(x: 0, y: 0, width: width, height: height))
      return paper != nil
    }
    guard read else { return nil }
    Greying.apply(&pixels, width: width, height: height, row: row, scale: Int(shown.scale), keep: keep)
    return pixels.withUnsafeMutableBytes { paper($0)?.makeImage() }
      .map { UIImage(cgImage: $0, scale: shown.scale, orientation: .up) }
  }

  /// The lines of text in it, and where they are.
  nonisolated private static func lines(in picture: CGImage) -> [(text: String, part: Greying.Part)] {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    // As it's there: a name isn't corrected to a word of the app's.
    request.usesLanguageCorrection = false
    request.recognitionLanguages = ["en-US", "de-DE"]
    // The smallest text is far less than the 32nd of the picture it starts from.
    request.minimumTextHeight = 0.005
    guard (try? VNImageRequestHandler(cgImage: picture).perform([request])) != nil else { return [] }
    return (request.results ?? []).compactMap { line in
      guard let text = line.topCandidates(1).first?.string else { return nil }
      let box = VNImageRectForNormalizedRect(line.boundingBox, picture.width, picture.height).integral
      // Its places count from the bottom.
      return (
        text,
        Greying.Part(
          x: Int(box.minX), y: picture.height - Int(box.maxY), width: Int(box.width),
          height: Int(box.height))
      )
    }
  }

  /// Every text of the app's in its language now. English ones are the keys of another's.
  nonisolated static func ownTexts() -> [String] {
    let german = table("de")
    let now = Bundle.main.preferredLocalizations.first ?? "en"
    return now.hasPrefix("de") ? Array(german.values) : Array(german.keys) + Array(table("en").values)
  }

  nonisolated private static func table(_ language: String) -> [String: String] {
    let file = Bundle.main.bundleURL.appending(path: "\(language).lproj/Localizable.strings")
    return NSDictionary(contentsOf: file) as? [String: String] ?? [:]
  }
}
