//! Finds the files in someone's zip of any size (a Google Takeout for Settings › Import) by its
//! list of contents (the central directory, at its end), so a shell reads only that list and the
//! files it needs. The shell reads the bytes and inflates them; the numbers are read and checked
//! here (the web's `zip-entries.ts`). The file is untrusted: every place is checked against the
//! file's size, and a name is only a name.

/// How much of a zip's end [`zip_list_place`] needs, in bytes: the end record with the longest
/// comment after it, and the records of a zip over 4 GB before it.
const TAIL: u64 = 128 * 1024;

/// The longest list of contents that is read, in bytes: about half a million files.
const MAX_LIST: u64 = 64 * 1024 * 1024;

const END: u32 = 0x0605_4b50;
const END_64_AT: u32 = 0x0706_4b50;
const END_64: u32 = 0x0606_4b50;
const ENTRY: u32 = 0x0201_4b50;
/// What may follow the last file of the list.
const SIGNATURE: u32 = 0x0505_4b50;
const LOCAL: u32 = 0x0403_4b50;
const UNKNOWN: u64 = 0xffff_ffff;

/// A part of a file.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Record)]
pub struct ZipPlace {
    /// Where it starts.
    pub from: u64,
    /// How many bytes it has.
    pub length: u64,
}

/// One file of a zip.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ZipFileEntry {
    /// Its name, with its folders.
    pub name: String,
    /// Its size as the zip says.
    pub size: u64,
    /// Where its own header is ([`zip_data_place`] says where its bytes are).
    pub at: u64,
    /// How many bytes it takes in the zip.
    pub packed: u64,
    /// Deflated; else stored as it is.
    pub deflated: bool,
    /// Whether it can be unpacked: not encrypted, nor packed in another way.
    pub readable: bool,
}

fn bytes<const N: usize>(b: &[u8], at: usize) -> Option<[u8; N]> {
    b.get(at..at.checked_add(N)?)?.try_into().ok()
}

fn u16_at(b: &[u8], at: usize) -> Option<usize> {
    bytes(b, at).map(|n| usize::from(u16::from_le_bytes(n)))
}

fn u32_at(b: &[u8], at: usize) -> Option<u32> {
    bytes(b, at).map(u32::from_le_bytes)
}

fn u64_at(b: &[u8], at: usize) -> Option<u64> {
    bytes(b, at).map(u64::from_le_bytes)
}

/// The part of a file of `size` bytes that [`zip_list_place`] reads: its end.
#[uniffi::export]
#[must_use]
pub fn zip_tail(size: u64) -> ZipPlace {
    let length = size.min(TAIL);
    ZipPlace {
        from: size.saturating_sub(length),
        length,
    }
}

/// Where a zip of `size` bytes has its list of contents, by its end `tail` ([`zip_tail`]); none
/// when it isn't a zip, or is a broken one.
#[uniffi::export]
#[must_use]
#[expect(
    clippy::needless_pass_by_value,
    reason = "uniffi hands a shell's bytes over by value"
)]
pub fn zip_list_place(tail: Vec<u8>, size: u64) -> Option<ZipPlace> {
    // From the back: a comment may follow the record.
    let end = (0..=tail.len().checked_sub(22)?)
        .rev()
        .find(|at| u32_at(&tail, *at) == Some(END))?;
    let mut place = ZipPlace {
        length: u64::from(u32_at(&tail, end.checked_add(12)?)?),
        from: u64::from(u32_at(&tail, end.checked_add(16)?)?),
    };
    // Over 4 GB or 65535 files: the numbers are in a record of their own, just before.
    if let Some(locator) = end.checked_sub(20)
        && u32_at(&tail, locator) == Some(END_64_AT)
    {
        let before = size.checked_sub(u64::try_from(tail.len()).ok()?)?;
        let at = u64_at(&tail, locator.checked_add(8)?)?.checked_sub(before)?;
        let at = usize::try_from(at).ok()?;
        if u32_at(&tail, at) != Some(END_64) {
            return None;
        }
        place = ZipPlace {
            length: u64_at(&tail, at.checked_add(40)?)?,
            from: u64_at(&tail, at.checked_add(48)?)?,
        };
    }
    (place.length <= MAX_LIST && place.from.checked_add(place.length)? <= size).then_some(place)
}

/// The files in a zip's `list` of contents ([`zip_list_place`]), in its order: no folders. None
/// when it's broken, also when only a part of it can be read, or when they say they hold more than
/// the zip's `size`: then some share their bytes, and a small zip could fill a device with them.
#[uniffi::export]
#[must_use]
#[expect(
    clippy::needless_pass_by_value,
    reason = "uniffi hands a shell's bytes over by value"
)]
pub fn zip_files(list: Vec<u8>, size: u64) -> Option<Vec<ZipFileEntry>> {
    let mut out = Vec::new();
    let mut at = 0_usize;
    let mut packed = 0_u64;
    while u32_at(&list, at) == Some(ENTRY) {
        let head = list.get(at..at.checked_add(46)?)?;
        let names = at.checked_add(46)?;
        let extra = names.checked_add(u16_at(head, 28)?)?;
        let comment = extra.checked_add(u16_at(head, 30)?)?;
        let next = comment.checked_add(u16_at(head, 32)?)?;
        if next > list.len() {
            return None;
        }
        let mut entry = ZipFileEntry {
            name: String::from_utf8_lossy(list.get(names..extra)?).into_owned(),
            size: u64::from(u32_at(head, 24)?),
            at: u64::from(u32_at(head, 42)?),
            packed: u64::from(u32_at(head, 20)?),
            deflated: u16_at(head, 10)? == 8,
            readable: false,
        };
        big_numbers(list.get(extra..comment)?, &mut entry);
        packed = packed.checked_add(entry.packed)?;
        if packed > size {
            return None;
        }
        let stored = u16_at(head, 10)? == 0 && entry.size == entry.packed;
        let encrypted = u16_at(head, 8)? & 1 == 1;
        entry.readable = !encrypted && (entry.deflated || stored);
        if !entry.name.ends_with('/') {
            out.push(entry);
        }
        at = next;
    }
    // (A signature may follow the files.)
    (at == list.len() || u32_at(&list, at) == Some(SIGNATURE)).then_some(out)
}

/// Takes the numbers over 4 GB from the entry's extra field, where they stand in a fixed order.
fn big_numbers(extra: &[u8], entry: &mut ZipFileEntry) {
    let mut at = 0_usize;
    while let (Some(kind), Some(length)) = (u16_at(extra, at), u16_at(extra, at.saturating_add(2)))
    {
        let from = at.saturating_add(4);
        let to = from.saturating_add(length).min(extra.len());
        if kind == 1 {
            let mut numbers = extra
                .get(from..to)
                .unwrap_or_default()
                .as_chunks::<8>()
                .0
                .iter()
                .map(|n| u64::from_le_bytes(*n));
            for number in [&mut entry.size, &mut entry.packed, &mut entry.at] {
                if *number == UNKNOWN
                    && let Some(big) = numbers.next()
                {
                    *number = big;
                }
            }
            return;
        }
        at = to;
    }
}

/// How many bytes of `entry`'s own header [`zip_data_place`] needs.
const HEAD: u64 = 30;

/// The header of `entry` in a zip of `size` bytes; none when it would be outside it.
#[uniffi::export]
#[must_use]
#[expect(
    clippy::needless_pass_by_value,
    reason = "uniffi hands a record over by value"
)]
pub fn zip_head_place(entry: ZipFileEntry, size: u64) -> Option<ZipPlace> {
    (entry.at.checked_add(HEAD)? <= size).then_some(ZipPlace {
        from: entry.at,
        length: HEAD,
    })
}

/// Where `entry`'s bytes are in a zip of `size` bytes, by its own header `head`
/// ([`zip_head_place`]); none when that isn't one, or they would be outside the zip.
#[uniffi::export]
#[must_use]
#[expect(
    clippy::needless_pass_by_value,
    reason = "uniffi hands a record and a shell's bytes over by value"
)]
pub fn zip_data_place(entry: ZipFileEntry, head: Vec<u8>, size: u64) -> Option<ZipPlace> {
    if !entry.readable || u32_at(&head, 0) != Some(LOCAL) {
        return None;
    }
    let names = u16_at(&head, 26)?.checked_add(u16_at(&head, 28)?)?;
    let from = entry
        .at
        .checked_add(HEAD)?
        .checked_add(u64::try_from(names).ok()?)?;
    (from.checked_add(entry.packed)? <= size).then_some(ZipPlace {
        from,
        length: entry.packed,
    })
}

/// Whether a `.json` file of the zip may be a note of Google Keep's (`ensydo_kernel::keep`).
#[uniffi::export]
#[must_use]
pub fn is_keep_note(text: &str) -> bool {
    ensydo_kernel::keep::is_note_text(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A file in the list: its name, size, packed size, place, method, flags and extra field.
    fn listed(name: &str, n: [u32; 3], method: u16, flags: u16, extra: &[u8]) -> Vec<u8> {
        let mut out = ENTRY.to_le_bytes().to_vec();
        out.extend([0; 4]);
        out.extend(flags.to_le_bytes());
        out.extend(method.to_le_bytes());
        out.extend([0; 8]);
        out.extend(n[1].to_le_bytes());
        out.extend(n[0].to_le_bytes());
        out.extend(u16::try_from(name.len()).unwrap().to_le_bytes());
        out.extend(u16::try_from(extra.len()).unwrap().to_le_bytes());
        out.extend([0; 10]);
        out.extend(n[2].to_le_bytes());
        out.extend(name.as_bytes());
        out.extend(extra);
        out
    }

    fn end(length: u32, from: u32, comment: &[u8]) -> Vec<u8> {
        let mut out = END.to_le_bytes().to_vec();
        out.extend([0; 8]);
        out.extend(length.to_le_bytes());
        out.extend(from.to_le_bytes());
        out.extend(u16::try_from(comment.len()).unwrap().to_le_bytes());
        out.extend(comment);
        out
    }

    #[test]
    fn the_list_is_found_from_the_end() {
        let tail = [vec![0; 50], end(30, 20, b"a comment")].concat();
        let place = ZipPlace {
            from: 20,
            length: 30,
        };
        assert_eq!(zip_list_place(tail.clone(), tail.len() as u64), Some(place));
        // Outside the file, too long, or no zip at all.
        assert_eq!(zip_list_place(end(30, 20, b""), 22), None);
        assert_eq!(zip_list_place(end(u32::MAX, 0, b""), u64::MAX), None);
        assert_eq!(zip_list_place(b"no zip".to_vec(), 6), None);
        assert_eq!(zip_list_place(vec![0; 100], 100), None);
        assert_eq!(
            zip_tail(10),
            ZipPlace {
                from: 0,
                length: 10
            }
        );
        assert_eq!(zip_tail(TAIL + 5).from, 5);
    }

    #[test]
    fn a_zip_over_4_gb_says_its_numbers_in_records_of_their_own() {
        let size = 10_000_000_000_u64;
        let tail = |record: u64| {
            let mut out = END_64.to_le_bytes().to_vec();
            out.extend([0; 36]);
            out.extend(500_u64.to_le_bytes());
            out.extend(9_000_000_000_u64.to_le_bytes());
            out.extend(END_64_AT.to_le_bytes());
            out.extend([0; 4]);
            out.extend(record.to_le_bytes());
            out.extend([0; 4]);
            out.extend(end(u32::MAX, u32::MAX, b""));
            out
        };
        let at = size - tail(0).len() as u64;
        let place = ZipPlace {
            from: 9_000_000_000,
            length: 500,
        };
        assert_eq!(zip_list_place(tail(at), size), Some(place));
        // A record that isn't where the zip says.
        for wrong in [0, at + 1, size, u64::MAX] {
            assert_eq!(zip_list_place(tail(wrong), size), None);
        }
        let big: Vec<u8> = [1_u16.to_le_bytes(), 24_u16.to_le_bytes()].concat();
        let big = [7_u64, 5_000_000_000, 6_000_000_000]
            .iter()
            .fold(big, |b, n| [b, n.to_le_bytes().to_vec()].concat());
        let other = [vec![9, 9, 2, 0, 1, 1], big].concat();
        let files = zip_files(listed("a.json", [u32::MAX; 3], 8, 0, &other), size).unwrap();
        assert_eq!(
            files,
            [ZipFileEntry {
                name: "a.json".to_owned(),
                size: 7,
                packed: 5_000_000_000,
                at: 6_000_000_000,
                deflated: true,
                readable: true,
            }]
        );
    }

    #[test]
    fn the_files_say_whether_they_can_be_unpacked() {
        let list = [
            listed("Takeout/", [0; 3], 0, 0, &[]),
            listed("a.json", [9, 5, 0], 8, 0, &[]),
            listed("b.png", [5, 5, 40], 0, 0, &[]),
            listed("stored wrong", [6, 5, 40], 0, 0, &[]),
            listed("encrypted", [9, 5, 80], 8, 1, &[]),
            listed("packed another way", [9, 5, 80], 14, 0, &[]),
            listed("../../b.png", [9, 5, 80], 8, 0, &[]),
        ]
        .concat();
        let files = zip_files(list.clone(), 1000).unwrap();
        assert_eq!(files.len(), 6);
        let (yes, no): (Vec<_>, Vec<_>) = files.into_iter().partition(|f| f.readable);
        let names: Vec<_> = yes.into_iter().map(|f| f.name).collect();
        assert_eq!(names, ["a.json", "b.png", "../../b.png"]);
        let mut head = LOCAL.to_le_bytes().to_vec();
        head.extend([0; 26]);
        assert!(
            no.into_iter()
                .all(|f| zip_data_place(f, head.clone(), 1000).is_none())
        );
        // A signature after the files is none; anything else is a list that breaks off.
        let after = |more: &[u8]| zip_files([&list, more].concat(), 1000).map(|f| f.len());
        assert_eq!(after(&SIGNATURE.to_le_bytes()), Some(6));
        assert_eq!(after(b"more"), None);
        // Cut off anywhere it's broken or shorter, never a panic.
        for cut in 0..list.len() {
            let _ = zip_files(list[..cut].to_vec(), 1000);
        }
        assert_eq!(zip_files(Vec::new(), 0), Some(Vec::new()));
        // Files that hold more than the whole zip share their bytes.
        let same = listed("a.png", [90, 50, 0], 8, 0, &[]).repeat(3);
        assert!(zip_files(same.clone(), 150).is_some());
        assert_eq!(zip_files(same, 149), None);
    }

    #[test]
    fn an_entrys_bytes_are_inside_the_zip() {
        let entry = zip_files(listed("a", [9, 5, 10], 8, 0, &[]), 48)
            .unwrap()
            .remove(0);
        let mut head = LOCAL.to_le_bytes().to_vec();
        head.extend([0; 22]);
        head.extend([1, 0, 2, 0]);
        let place = ZipPlace {
            from: 43,
            length: 5,
        };
        assert_eq!(zip_data_place(entry.clone(), head.clone(), 48), Some(place));
        assert_eq!(zip_data_place(entry.clone(), head, 47), None);
        assert_eq!(zip_data_place(entry.clone(), vec![0; 30], 48), None);
        assert_eq!(zip_data_place(entry.clone(), Vec::new(), 48), None);
        assert!(zip_head_place(entry.clone(), 40).is_some());
        assert_eq!(zip_head_place(entry, 39), None);
        assert!(is_keep_note(r#"{"isTrashed":false}"#) && !is_keep_note("{}"));
    }
}
