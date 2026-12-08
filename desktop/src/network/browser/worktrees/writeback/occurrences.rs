use std::ops::Range;

use serde::Serialize;

const MAX_MATCHES: usize = 64;
const CONTEXT_CHARS: usize = 80;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceOccurrence {
    pub(super) line: usize,
    pub(super) column: usize,
    pub(super) before: String,
    pub(super) after: String,
}

pub(super) fn find_occurrences(
    source: &str,
    before: &str,
    after: &str,
) -> Result<Vec<(Range<usize>, SourceOccurrence)>, String> {
    if before.trim().is_empty()
        || before == after
        || [before, after]
            .iter()
            .any(|text| text.len() > 4096 || text.contains(['\n', '\r', '\0']))
    {
        return Err("Edit one line of imported text before reviewing its source.".into());
    }
    // Advance one scalar at a time after a match so overlapping matches can be reviewed too.
    let advance = before.chars().next().map_or(0, char::len_utf8);
    let mut occurrences = Vec::new();
    let mut search_from = 0;
    while let Some(found) = source[search_from..].find(before) {
        if occurrences.len() == MAX_MATCHES {
            return Err(
                "That file has more than 64 exact matches. Choose a more specific file.".into(),
            );
        }
        let start = search_from + found;
        let end = start + before.len();
        occurrences.push((start..end, describe(source, start, end, before, after)));
        search_from = start + advance;
    }
    if occurrences.is_empty() {
        return Err("The original text does not appear exactly in that file.".into());
    }
    Ok(occurrences)
}

fn describe(source: &str, start: usize, end: usize, before: &str, after: &str) -> SourceOccurrence {
    let line_start = source[..start]
        .rfind('\n')
        .map_or(0, |position| position + 1);
    let prefix = &source[line_start..start];
    let suffix = source[end..]
        .split('\n')
        .next()
        .unwrap_or_default()
        .trim_end_matches('\r');
    let column = prefix.chars().count() + 1;
    let prefix_start = prefix
        .char_indices()
        .rev()
        .nth(CONTEXT_CHARS - 1)
        .map_or(0, |(position, _)| position);
    let suffix_end = suffix
        .char_indices()
        .nth(CONTEXT_CHARS)
        .map_or(suffix.len(), |(position, _)| position);
    let leading = if prefix_start == 0 { "" } else { "…" };
    let trailing = if suffix_end == suffix.len() {
        ""
    } else {
        "…"
    };
    let context = |text| {
        format!(
            "{leading}{}{text}{}{trailing}",
            &prefix[prefix_start..],
            &suffix[..suffix_end]
        )
    };
    SourceOccurrence {
        line: source[..line_start]
            .bytes()
            .filter(|byte| *byte == b'\n')
            .count()
            + 1,
        column,
        before: context(before),
        after: context(after),
    }
}
