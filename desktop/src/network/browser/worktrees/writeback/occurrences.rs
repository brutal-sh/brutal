use std::ops::Range;

use serde::Serialize;

use super::literal::SourceSyntax;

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

type LocatedOccurrence = (Range<usize>, SourceOccurrence);

pub(super) fn find_occurrences(
    source: &str,
    before: &str,
    after: &str,
    syntax: SourceSyntax,
) -> Result<(String, Vec<LocatedOccurrence>), String> {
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
    let replacement = syntax.encode(after);
    let mut occurrences = Vec::new();
    let mut candidates = 0;
    let mut changes_context = false;
    for span in syntax.text_ranges(source)? {
        let raw = &source[span.clone()];
        let run = syntax.decode(raw);
        let needs_context_check = syntax.needs_context_check(raw);
        let mut search_from = 0;
        while let Some(found) = run.text[search_from..].find(before) {
            let start = search_from + found;
            let end = start + before.len();
            search_from = start + advance;
            let (Some(first), Some(last)) = (run.source_offset(start), run.source_offset(end))
            else {
                // A reference can decode to multiple characters but has one source span.
                continue;
            };
            if candidates == MAX_MATCHES {
                return Err(
                    "That file has more than 64 text matches. Choose a more specific file.".into(),
                );
            }
            candidates += 1;
            if needs_context_check {
                let patched = [&raw[..first], &replacement, &raw[last..]].concat();
                let expected = [&run.text[..start], after, &run.text[end..]].concat();
                if syntax.decode(&patched).text != expected {
                    // A join can form a new entity or change how JSX folds nearby whitespace.
                    changes_context = true;
                    continue;
                }
            }
            let start = span.start + first;
            let end = span.start + last;
            let display = describe(source, start, end, &replacement, syntax);
            occurrences.push((start..end, display));
        }
    }
    if occurrences.is_empty() {
        if changes_context {
            return Err(
                "That edit would change nearby text. Edit the whole text region and review it again."
                    .into(),
            );
        }
        return Err(
            "The original text does not appear in a literal text region of that file.".into(),
        );
    }
    Ok((replacement, occurrences))
}

fn describe(
    source: &str,
    start: usize,
    end: usize,
    replacement: &str,
    syntax: SourceSyntax,
) -> SourceOccurrence {
    let line_start = source[..start]
        .char_indices()
        .rev()
        .find(|&(_, ch)| syntax.is_source_line_break(ch))
        .map_or(0, |(position, ch)| position + ch.len_utf8());
    let prefix = &source[line_start..start];
    let suffix = source[end..]
        .split(|ch| syntax.is_source_line_break(ch))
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
            .char_indices()
            .filter(|&(position, ch)| {
                syntax.is_source_line_break(ch)
                    && (ch != '\r' || source.as_bytes().get(position + 1) != Some(&b'\n'))
            })
            .count()
            + 1,
        column,
        before: context(&source[start..end]),
        after: context(replacement),
    }
}
