//! Reading the marks of a text in one pass, whatever is in it: looking for the end of every `[`
//! or `*` through all that follows takes time with the square of a text's length.

/// The next place of something in a text, looked for from places that only go forward: what was
/// found, or that there is none, holds until they are past it.
#[derive(Default)]
pub struct Ahead(Option<Option<usize>>);

impl Ahead {
    /// The first place at `from` or after it, where `find` looks for it when it isn't known.
    pub fn at(&mut self, from: usize, find: impl FnOnce() -> Option<usize>) -> Option<usize> {
        match self.0 {
            Some(None) => None,
            Some(Some(place)) if place >= from => Some(place),
            _ => {
                let place = find();
                self.0 = Some(place);
                place
            }
        }
    }

    /// The first character at `from` or after it that `is` is true for.
    pub fn char(&mut self, text: &str, from: usize, is: impl Fn(char) -> bool) -> Option<usize> {
        self.at(from, || Some(from + text.get(from..)?.find(is)?))
    }
}

/// A Markdown link in a line: `[label](address)`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Link<'a> {
    pub label: &'a str,
    pub address: &'a str,
    /// The byte offset after its `)`.
    pub end: usize,
}

/// The Markdown links of one text, read from its start to its end:
/// `/\[([^\]\n]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)/`.
#[derive(Default)]
pub struct Links {
    label_end: Ahead,
    /// The label's end the address was last read after, and the address's end: every `[` before
    /// the same `]` has the same address.
    address: Option<(usize, Option<usize>)>,
}

impl Links {
    /// The link whose `[` is at `open`, which only goes forward from call to call.
    pub fn at<'a>(&mut self, text: &'a str, open: usize) -> Option<Link<'a>> {
        let from = open + 1;
        let close = self
            .label_end
            .char(text, from, |c| matches!(c, ']' | '\n'))?;
        let label = text.get(from..close).filter(|l| !l.is_empty())?;
        let address = text.get(close..)?.strip_prefix("](")?;
        let len = match self.address {
            Some((after, len)) if after == close => len,
            _ => {
                let len = address_len(address);
                self.address = Some((close, len));
                len
            }
        }?;
        Some(Link {
            label,
            address: address.get(..len)?,
            end: close + 2 + len + 1,
        })
    }
}

/// The length of the address `s` starts with, up to its `)`: no spaces, and one level of
/// parentheses inside.
fn address_len(s: &str) -> Option<usize> {
    let mut inside = false;
    for (i, c) in s.char_indices() {
        match c {
            '(' if inside => return None,
            '(' => inside = true,
            ')' if inside => inside = false,
            ')' => return (i > 0).then_some(i),
            c if c.is_whitespace() => return None,
            _ => {}
        }
    }
    None
}

/// Every link (`open` is `[`) or picture (`![`) as its label, whatever its address:
/// `replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')`.
#[cfg(feature = "screens")]
#[must_use]
pub fn labels_only(text: &str, open: &str) -> String {
    let mut label_end = Ahead::default();
    let mut address_end = Ahead::default();
    let mut out = String::with_capacity(text.len());
    let mut done = 0;
    let mut at = 0;
    while let Some(i) = text.get(at..).and_then(|rest| rest.find(open)) {
        let start = at + i;
        let label = start + open.len();
        at = label;
        let Some(close) = label_end.char(text, label, |c| c == ']') else {
            break;
        };
        if !text.get(close..).is_some_and(|s| s.starts_with("](")) {
            continue;
        }
        let Some(end) = address_end.char(text, close + 2, |c| c == ')') else {
            break;
        };
        out.push_str(text.get(done..start).unwrap_or_default());
        out.push_str(text.get(label..close).unwrap_or_default());
        done = end + 1;
        at = done;
    }
    out.push_str(text.get(done..).unwrap_or_default());
    out
}

/// Short texts made of `parts`, the same ones every time: for tests that compare a reader with
/// the plain way to write it.
#[cfg(test)]
pub fn texts(parts: &[&str], count: usize) -> Vec<String> {
    let mut seed: u32 = 7;
    let mut next = |below: usize| {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        usize::try_from(seed >> 8).unwrap_or(0) % below
    };
    (0..count)
        .map(|_| {
            let len = 1 + next(14);
            (0..len)
                .filter_map(|_| parts.get(next(parts.len())))
                .copied()
                .collect()
        })
        .collect()
}

/// How long the thread `task` (its path below `/proc`) has worked, where the system tells (Linux).
#[cfg(test)]
#[expect(
    clippy::disallowed_methods,
    reason = "a test's own clock, not the core's input"
)]
fn worked(task: &std::path::Path) -> Option<std::time::Duration> {
    let stat = std::fs::read_to_string(std::path::Path::new("/proc").join(task).join("schedstat"));
    let nanos = stat.ok()?.split(' ').next()?.parse().ok()?;
    Some(std::time::Duration::from_nanos(nanos))
}

/// That `read` takes a text four times as long about four times the work: one that looks through
/// the whole rest at every mark takes sixteen times. `text` makes the text with its counts divided
/// by what it's given (4 and 1). The two are compared with each other, on one thread, since a limit
/// in seconds would check the machine as well: CI's needs twice as long as another one for the same
/// text. Three tries, since what disturbs one (a neighbour that takes the cache) can make the whole
/// look slower; to let a quadratic reader pass, it would have to make the part take over twice as
/// long. A reader that's as much slower on both isn't seen by that: the whole may take [`MOST`].
#[cfg(test)]
pub fn assert_linear(text: impl Fn(usize) -> String, read: fn(&str)) {
    assert_linear_within(MOST, text, read);
}

/// The work a whole text may take: far over what any needs (the slowest took 2 s on CI's machines),
/// so that it checks the reader and not the machine.
#[cfg(test)]
const MOST: std::time::Duration = std::time::Duration::from_secs(10);

/// [`assert_linear`], with the work the whole may take.
#[cfg(test)]
fn assert_linear_within(most: std::time::Duration, text: impl Fn(usize) -> String, read: fn(&str)) {
    let (part, whole) = (text(4), text(1));
    let start: String = whole.chars().take(20).collect();
    let times = whole.len() * 10 / part.len().max(1);
    assert!((35..=45).contains(&times), "{start:?} isn't four times it");
    let mut tries = vec![];
    for _ in 0..3 {
        match growth(&start, &part, &whole, most, read) {
            None => return,
            Some(slow) => tries.push(slow),
        }
    }
    panic!("more than linear for {start:?} (a part, the whole): {tries:?}");
}

/// One try of [`assert_linear`]: what `part` and `whole` took if `whole` took over six times as
/// much (between the four of a linear reader and the sixteen of a quadratic one, nearer to four).
/// Panics if `whole` took over `most` without that.
#[cfg(test)]
fn growth(
    start: &str,
    part: &str,
    whole: &str,
    most: std::time::Duration,
    read: fn(&str),
) -> Option<(std::time::Duration, std::time::Duration)> {
    use std::sync::mpsc::{RecvTimeoutError, channel};
    use std::time::Duration;
    const LOOK: Duration = Duration::from_millis(50);
    /// What the clock itself is off by, for texts read in no time.
    const SLACK: Duration = Duration::from_millis(5);
    /// Of a part: one that would go on for minutes isn't waited for.
    const STUCK: Duration = Duration::from_secs(60);
    let (part, whole) = (part.to_owned(), whole.to_owned());
    let (sender, receiver) = channel();
    let (task_sender, task) = channel();
    std::thread::spawn(move || {
        let task = std::fs::read_link("/proc/thread-self").unwrap_or_default();
        let _ = task_sender.send(task.clone());
        // Twice, for a steadier measure of the shorter one.
        for texts in [[Some(&part), Some(&part)], [Some(&whole), None]] {
            let before = worked(&task);
            for text in texts.into_iter().flatten() {
                read(text);
            }
            // (What a thread worked is brought up to date when it lets go of its core.)
            std::thread::yield_now();
            let took = before.and_then(|before| Some(worked(&task)?.saturating_sub(before)));
            let _ = sender.send(took);
        }
    });
    let task = task.recv().unwrap_or_default();
    // Whether the system tells: asked of this thread, as the reader's may have ended already.
    let tells = std::fs::read_link("/proc/thread-self")
        .ok()
        .and_then(|own| worked(&own))
        .is_some_and(|own| !own.is_zero());
    // What the next reading took, or what it had when it went over `limit`.
    let wait = |limit: Duration| {
        let before = worked(&task).unwrap_or_default();
        // The clock is an input elsewhere: the looks that found no answer yet measure here.
        let mut waited = Duration::ZERO;
        loop {
            match receiver.recv_timeout(LOOK) {
                Ok(took) => break took.filter(|_| tells).unwrap_or(waited),
                Err(RecvTimeoutError::Disconnected) => panic!("reading {start:?} failed"),
                Err(RecvTimeoutError::Timeout) => {
                    waited += LOOK;
                    // (None of a system that tells: it just ended, its answer is there.)
                    let took = if tells {
                        worked(&task).map(|now| now.saturating_sub(before))
                    } else {
                        Some(waited)
                    };
                    if let Some(took) = took.filter(|took| *took > limit) {
                        break took;
                    }
                }
            }
        }
    };
    let part = wait(STUCK);
    assert!(part <= STUCK, "a part of {start:?} alone took {part:?}");
    let limit = part * 3 + if tells { SLACK } else { LOOK * 2 };
    let whole = wait(limit.min(most));
    if whole > limit {
        return Some((part / 2, whole));
    }
    assert!(whole <= most, "the whole of {start:?} took {whole:?}");
    None
}

#[cfg(all(test, feature = "screens"))]
mod tests {
    use super::*;

    const PARTS: [&str; 12] = [
        "[", "]", "(", ")", "](", "![", "a", "é", " ", "\n", "http://x", "😀",
    ];

    /// `labels_only`, looking ahead anew at every mark.
    fn plain_labels(text: &str, open: &str) -> String {
        let mut out = String::new();
        let mut rest = text;
        while let Some((before, after)) = rest.split_once(open) {
            out.push_str(before);
            let link = after.split_once(']').and_then(|(label, tail)| {
                let (_, tail) = tail.strip_prefix('(')?.split_once(')')?;
                Some((label, tail))
            });
            if let Some((label, tail)) = link {
                out.push_str(label);
                rest = tail;
            } else {
                out.push_str(open);
                rest = after;
            }
        }
        out + rest
    }

    /// The checker itself: a reader that looks through the rest at every mark doesn't pass.
    #[test]
    #[should_panic(expected = "more than linear")]
    fn looking_ahead_at_every_mark_is_not_linear() {
        assert_linear(
            |part| "[".repeat(100_000 / part),
            |text| {
                let _ = std::hint::black_box(plain_labels(text, "["));
            },
        );
    }

    /// And neither does one that's linear but slow.
    #[test]
    #[should_panic(expected = "the whole of")]
    fn a_slow_reader_does_not_pass_though_it_is_linear() {
        assert_linear_within(
            std::time::Duration::from_millis(10),
            |part| "[".repeat(4_000 / part),
            |text| {
                for i in 0..text.len() * 20_000 {
                    std::hint::black_box(i);
                }
            },
        );
    }

    #[test]
    fn labels_are_the_same_as_looking_ahead_at_every_mark() {
        for text in texts(&PARTS, 30_000) {
            for open in ["[", "!["] {
                assert_eq!(
                    labels_only(&text, open),
                    plain_labels(&text, open),
                    "{text:?}"
                );
            }
        }
    }

    #[test]
    fn links_are_the_same_read_in_one_pass_and_one_by_one() {
        let mut found = 0;
        for text in texts(&["[", "](", ")", "(", "a", "é", " ", "]"], 30_000) {
            let mut links = Links::default();
            for (i, _) in text.match_indices('[') {
                let link = links.at(&text, i);
                assert_eq!(link, Links::default().at(&text, i), "{text:?} at {i}");
                found += usize::from(link.is_some());
            }
        }
        assert!(found > 100, "{found}");
    }
}
