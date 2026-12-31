import Foundation

/// A JSON value: events are built from these and notifications read as them. Screens' models have
/// types of their own (Models.swift).
public enum JSON: Sendable, Hashable {
  case null
  case bool(Bool)
  case int(Int64)
  case double(Double)
  case string(String)
  case array([JSON])
  case object([String: JSON])

  public subscript(key: String) -> JSON? {
    if case .object(let o) = self { return o[key] }
    return nil
  }
  public var string: String? { if case .string(let s) = self { s } else { nil } }
  public var bool: Bool? { if case .bool(let b) = self { b } else { nil } }
  public var array: [JSON]? { if case .array(let a) = self { a } else { nil } }
  public var int: Int64? {
    switch self {
    case .int(let i): i
    case .double(let d): Int64(exactly: d)
    default: nil
    }
  }
  /// Nil for `null` as well as for a missing field.
  public var present: JSON? {
    // Not `? nil : self`: there `nil` is read as a JSON, so `null` stayed one.
    if self == .null { return Optional.none }
    return self
  }

  /// One string per value: its objects' fields sorted, so equal keys are equal strings.
  public var text: String {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
    // A tree of these cases always encodes (events hold no NaN).
    return (try? encoder.encode(self)).map { String(decoding: $0, as: UTF8.self) } ?? "null"
  }

  /// Every text in it, however deep.
  func texts(into all: inout Set<String>) {
    switch self {
    case .string(let text): all.insert(text)
    case .array(let list): for one in list { one.texts(into: &all) }
    case .object(let fields): for one in fields.values { one.texts(into: &all) }
    default: break
    }
  }

  public init(text: String) throws {
    self = try JSONDecoder().decode(JSON.self, from: Data(text.utf8))
  }
}

extension JSON: Codable {
  public init(from decoder: any Decoder) throws {
    let c = try decoder.singleValueContainer()
    if c.decodeNil() {
      self = .null
    } else if let b = try? c.decode(Bool.self) {
      self = .bool(b)
    } else if let i = try? c.decode(Int64.self) {
      self = .int(i)
    } else if let d = try? c.decode(Double.self) {
      self = .double(d)
    } else if let s = try? c.decode(String.self) {
      self = .string(s)
    } else if let a = try? c.decode([JSON].self) {
      self = .array(a)
    } else {
      self = .object(try c.decode([String: JSON].self))
    }
  }

  public func encode(to encoder: any Encoder) throws {
    var c = encoder.singleValueContainer()
    switch self {
    case .null: try c.encodeNil()
    case .bool(let b): try c.encode(b)
    case .int(let i): try c.encode(i)
    case .double(let d): try c.encode(d)
    case .string(let s): try c.encode(s)
    case .array(let a): try c.encode(a)
    case .object(let o): try c.encode(o)
    }
  }
}

extension JSON: ExpressibleByStringLiteral, ExpressibleByBooleanLiteral, ExpressibleByNilLiteral,
  ExpressibleByIntegerLiteral, ExpressibleByArrayLiteral, ExpressibleByDictionaryLiteral
{
  public init(stringLiteral value: String) { self = .string(value) }
  public init(booleanLiteral value: Bool) { self = .bool(value) }
  public init(nilLiteral: ()) { self = .null }
  public init(integerLiteral value: Int64) { self = .int(value) }
  public init(arrayLiteral elements: JSON...) { self = .array(elements) }
  public init(dictionaryLiteral elements: (String, JSON)...) {
    self = .object(Dictionary(elements) { _, last in last })
  }
  public init(_ value: String?) { self = value.map(JSON.string) ?? .null }
}

/// Cuts a JSON text into its parts without reading it: a storage request goes to the store as the
/// core wrote it, so a large account's records are never decoded in Swift.
enum RawJSON {
  /// The elements of an array's text.
  static func elements(_ text: String) -> [String] {
    parts(Array(text.utf8)).map { String(decoding: $0, as: UTF8.self) }
  }

  /// The text of the field `name` of an object's text; nil when it has none.
  static func field(_ text: String, _ name: String) -> String? {
    let key = Array("\"\(name)\"".utf8)
    for part in parts(Array(text.utf8)) {
      guard part.starts(with: key) else { continue }
      let rest = part.dropFirst(key.count).drop(while: isSpace)
      guard rest.first == UInt8(ascii: ":") else { continue }
      return String(decoding: rest.dropFirst().drop(while: isSpace), as: UTF8.self)
    }
    return nil
  }

  private static func isSpace(_ b: UInt8) -> Bool { b == 32 || (b >= 9 && b <= 13) }

  /// What's between the commas of the outermost array or object.
  private static func parts(_ bytes: [UInt8]) -> [ArraySlice<UInt8>] {
    var out: [ArraySlice<UInt8>] = []
    var depth = 0
    var start = 0
    var inString = false
    var i = 0
    func add(_ end: Int) {
      var slice = bytes[start..<end].drop(while: isSpace)
      while let last = slice.last, isSpace(last) { slice.removeLast() }
      if !slice.isEmpty { out.append(slice) }
    }
    while i < bytes.count {
      let b = bytes[i]
      if inString {
        if b == UInt8(ascii: "\\") {
          i += 1
        } else if b == UInt8(ascii: "\"") {
          inString = false
        }
      } else {
        switch b {
        case UInt8(ascii: "\""): inString = true
        case UInt8(ascii: "["), UInt8(ascii: "{"):
          depth += 1
          if depth == 1 { start = i + 1 }
        case UInt8(ascii: "]"), UInt8(ascii: "}"):
          depth -= 1
          if depth == 0 { add(i) }
        case UInt8(ascii: ",") where depth == 1:
          add(i)
          start = i + 1
        default: break
        }
      }
      i += 1
    }
    return out
  }
}
