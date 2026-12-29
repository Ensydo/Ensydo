import CoreGraphics
import EnsydoKit
import ImageIO
import Network
import PDFKit
import Vision

/// Reads PDFs and pictures with iOS's own readers, on the device: for search, as `FileReader` says.
// @feature:attachments.text-search
nonisolated struct FileEyes: FileReader {
  /// The longest side a picture is read at: more costs time and memory, not much text.
  private static let side: CGFloat = 2600

  func pdf(_ data: Data) -> (any PdfPages)? { PDFDocument(data: data).map { Pages(pdf: $0) } }

  func words(picture data: Data) -> String? {
    guard let source = CGImageSourceCreateWithData(data as CFData, nil),
      let made = Everyday.picture(source, side: Self.side)
    else { return nil }
    // See-through parts aren't black.
    return Self.onWhite(CGSize(width: made.width, height: made.height)) { paper, whole in
      paper.draw(made, in: whole)
    }.flatMap(Self.read)
  }

  private nonisolated struct Pages: PdfPages {
    let pdf: PDFDocument
    var count: Int { pdf.pageCount }

    func text(_ page: Int) -> String { autoreleasepool { pdf.page(at: page)?.string ?? "" } }

    func scan(_ page: Int) -> String? {
      autoreleasepool {
        guard let page = pdf.page(at: page) else { return nil }
        // As it's shown: cropped and upright.
        let size = page.bounds(for: .cropBox).size
        let upright = page.rotation % 180 == 0 ? size : CGSize(width: size.height, height: size.width)
        guard upright.width > 0, upright.height > 0 else { return "" }
        let scale = FileEyes.side / max(upright.width, upright.height)
        let room = CGSize(width: max(1, upright.width * scale), height: max(1, upright.height * scale))
        return FileEyes.onWhite(room) { paper, _ in
          paper.scaleBy(x: scale, y: scale)
          page.draw(with: .cropBox, to: paper)
        }.flatMap(FileEyes.read)
      }
    }
  }

  private static func onWhite(_ size: CGSize, _ draw: (CGContext, CGRect) -> Void) -> CGImage? {
    guard
      let paper = CGContext(
        data: nil, width: Int(size.width), height: Int(size.height), bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
    else { return nil }
    let whole = CGRect(origin: .zero, size: size)
    paper.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
    paper.fill(whole)
    draw(paper, whole)
    return paper.makeImage()
  }

  private static func read(_ picture: CGImage) -> String? {
    autoreleasepool {
      let request = VNRecognizeTextRequest()
      request.recognitionLevel = .accurate
      request.automaticallyDetectsLanguage = true
      let known = (try? request.supportedRecognitionLanguages()) ?? []
      var wanted: [String] = []
      for language in Locale.preferredLanguages + ["en-US", "de-DE"] {
        let its = known.first { $0 == language } ?? known.first { $0.prefix(2) == language.prefix(2) }
        if let its, !wanted.contains(its) { wanted.append(its) }
      }
      request.recognitionLanguages = wanted
      do { try VNImageRequestHandler(cgImage: picture).perform([request]) } catch { return nil }
      return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
        .joined(separator: "\n")
    }
  }
}

/// Pictures read in the app, by their content and not their name: they may be anybody's, and the
/// readers of rare formats are where the holes are.
nonisolated enum Everyday {
  private static let types: Set<String> = [
    "public.jpeg", "public.png", "public.heic", "com.compuserve.gif", "org.webmproject.webp",
  ]

  /// It upright and small, without reading it whole; none of one that claims a huge size.
  static func picture(_ source: CGImageSource, side: CGFloat) -> CGImage? {
    guard let type = CGImageSourceGetType(source) as String?, types.contains(type),
      let facts = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let width = facts[kCGImagePropertyPixelWidth] as? Double,
      let height = facts[kCGImagePropertyPixelHeight] as? Double, width * height <= 100_000_000
    else { return nil }
    return CGImageSourceCreateThumbnailAtIndex(
      source, 0,
      [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: side,
      ] as CFDictionary)
  }
}

/// How the network is now.
@MainActor enum Connection {
  /// It costs by the byte, or the user wants it spared.
  private(set) static var sparing = false
  static func now(_ path: NWPath) { sparing = path.isExpensive || path.isConstrained }
}
