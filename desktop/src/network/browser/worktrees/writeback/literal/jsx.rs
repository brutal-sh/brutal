use std::ops::Range;

use tree_sitter::{Node, Parser, Tree};

mod entities;

pub(super) fn reference(raw: &str) -> Option<char> {
    let name = &raw[1..raw.len() - 1];
    if let Some(number) = name.strip_prefix('#') {
        let value = match number.strip_prefix('x') {
            Some(hex) => u32::from_str_radix(hex, 16).ok()?,
            None => number.parse().ok()?,
        };
        char::from_u32(value)
    } else {
        entities::lookup(name)
    }
}

pub(super) fn is_line_break(ch: char) -> bool {
    matches!(ch, '\r' | '\n' | '\u{2028}' | '\u{2029}')
}

fn is_space(ch: char) -> bool {
    matches!(
        ch,
        '\t' | '\u{b}' | '\u{c}' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200a}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}'
    )
}

pub(super) fn authored_lines(raw: &str) -> impl Iterator<Item = Range<usize>> + '_ {
    let mut offset = 0;
    raw.split_inclusive(is_line_break)
        .filter_map(move |physical| {
            let start = offset;
            offset += physical.len();
            let line = physical.trim_end_matches(is_line_break);
            let content = if start == 0 {
                line
            } else {
                line.trim_start_matches(is_space)
            };
            let content_start = start + line.len() - content.len();
            let content = if physical.len() == line.len() {
                content
            } else {
                content.trim_end_matches(is_space)
            };
            (!content.is_empty()).then_some(content_start..content_start + content.len())
        })
}

fn is_jsx_literal(node: Node<'_>) -> bool {
    let parent = node.parent().map(|parent| parent.kind());
    matches!(
        (node.kind(), parent),
        ("jsx_text", Some("jsx_element")) | ("string", Some("jsx_attribute"))
    )
}

// The JSX grammars reject some valid spellings, such as &frac12; and bare
// ampersands. Find markup spans using an equal-width structural copy, then
// parse again with substitutions restricted to JSX text and quoted attributes.
// The second tree must pass validation. All ranges still refer to the original.
pub(super) fn parse_with_literal_ampersands(parser: &mut Parser, source: &str) -> Option<Tree> {
    let shadow: Vec<_> = source
        .bytes()
        .map(|byte| if byte == b'&' { b'|' } else { byte })
        .collect();
    let structure = parser.parse(&shadow, None)?;
    if structure.root_node().has_error() {
        return None;
    }
    let mut scoped = source.as_bytes().to_vec();
    let mut cursor = structure.walk();
    loop {
        let node = cursor.node();
        if is_jsx_literal(node) {
            for byte in &mut scoped[node.byte_range()] {
                if *byte == b'&' {
                    *byte = b'|';
                }
            }
        } else if cursor.goto_first_child() {
            continue;
        }
        while !cursor.goto_next_sibling() {
            if !cursor.goto_parent() {
                return parser.parse(&scoped, None);
            }
        }
    }
}
