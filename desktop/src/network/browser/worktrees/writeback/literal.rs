use std::{borrow::Cow, ops::Range, path::Path};

use tree_sitter::{Language, Node, Parser};

mod jsx;

#[derive(Clone, Copy)]
pub(super) enum SourceSyntax {
    Plain,
    Html,
    Jsx,
    Tsx,
}

impl SourceSyntax {
    pub(super) fn for_path(path: &Path) -> Result<Self, String> {
        match path
            .extension()
            .and_then(|extension| extension.to_str())
            .map(str::to_ascii_lowercase)
            .as_deref()
        {
            Some("txt") => Ok(Self::Plain),
            Some("html" | "htm") => Ok(Self::Html),
            Some("jsx" | "js" | "mjs" | "cjs") => Ok(Self::Jsx),
            Some("tsx") => Ok(Self::Tsx),
            _ => Err("Choose an HTML, JSX, TSX, JavaScript, or plain text source file.".into()),
        }
    }

    fn language(self) -> Option<Language> {
        match self {
            Self::Plain => None,
            Self::Html => Some(tree_sitter_html::LANGUAGE.into()),
            Self::Jsx => Some(tree_sitter_javascript::LANGUAGE.into()),
            Self::Tsx => Some(tree_sitter_typescript::LANGUAGE_TSX.into()),
        }
    }

    fn is_jsx(self) -> bool {
        matches!(self, Self::Jsx | Self::Tsx)
    }

    fn folds_source_lines(self, raw: &str) -> bool {
        self.is_jsx() && raw.contains(jsx::is_line_break)
    }

    pub(super) fn needs_context_check(self, raw: &str) -> bool {
        !matches!(self, Self::Plain) && (raw.contains('&') || self.folds_source_lines(raw))
    }

    pub(super) fn is_source_line_break(self, ch: char) -> bool {
        ch == '\n' || (self.is_jsx() && jsx::is_line_break(ch))
    }

    fn text_node(self, node: Node<'_>) -> bool {
        let Some(parent) = node.parent() else {
            return false;
        };
        match self {
            Self::Html => {
                matches!(parent.kind(), "element" | "document")
                    && matches!(node.kind(), "text" | "entity")
            }
            Self::Jsx | Self::Tsx => {
                parent.kind() == "jsx_element"
                    && matches!(node.kind(), "jsx_text" | "html_character_reference")
            }
            Self::Plain => false,
        }
    }

    fn excluded_element(self, node: Node<'_>, source: &str) -> bool {
        let name = match (self, node.kind()) {
            (Self::Html, "element") => node.named_child(0).and_then(|tag| tag.named_child(0)),
            (Self::Jsx | Self::Tsx, "jsx_element") => node
                .child_by_field_name("open_tag")
                .and_then(|tag| tag.child_by_field_name("name")),
            _ => None,
        };
        name.is_some_and(|name| {
            let tag = &source[name.byte_range()];
            [
                "script",
                "style",
                "template",
                "textarea",
                "title",
                "xmp",
                "plaintext",
                "iframe",
                "noscript",
                "noembed",
                "noframes",
            ]
            .iter()
            .any(|excluded| tag.eq_ignore_ascii_case(excluded))
        })
    }

    pub(super) fn text_ranges(self, source: &str) -> Result<Vec<Range<usize>>, String> {
        let Some(language) = self.language() else {
            return Ok(std::iter::once(0..source.len()).collect());
        };
        let mut parser = Parser::new();
        parser
            .set_language(&language)
            .map_err(|_| "Could not load the source text parser.")?;
        let mut tree = parser
            .parse(source, None)
            .ok_or("Could not parse the source file.")?;
        if self.is_jsx() && tree.root_node().has_error() && source.contains('&') {
            if let Some(recovered) = jsx::parse_with_literal_ampersands(&mut parser, source) {
                tree = recovered;
            }
        }
        if tree.root_node().has_error() {
            return Err(
                "The source file has syntax the text review cannot identify reliably.".into(),
            );
        }

        let mut ranges: Vec<Range<usize>> = Vec::new();
        let mut previous_parent = None;
        let mut cursor = tree.walk();
        loop {
            let node = cursor.node();
            if self.text_node(node) {
                let current = node.byte_range();
                let parent = node.parent().map(|parent| parent.id());
                if let Some(previous) = ranges.last_mut().filter(|previous| {
                    parent == previous_parent
                        && source[previous.end..current.start]
                            .bytes()
                            .all(|byte| byte.is_ascii_whitespace())
                }) {
                    previous.end = current.end;
                } else {
                    ranges.push(current);
                }
                previous_parent = parent;
            }
            if !self.excluded_element(node, source) && cursor.goto_first_child() {
                continue;
            }
            while !cursor.goto_next_sibling() {
                if !cursor.goto_parent() {
                    return Ok(ranges);
                }
            }
        }
    }

    pub(super) fn encode(self, text: &str) -> String {
        if matches!(self, Self::Plain) {
            return text.to_owned();
        }
        let mut encoded = String::with_capacity(text.len());
        for ch in text.chars() {
            let entity = match ch {
                '&' => "&amp;",
                '<' => "&lt;",
                '>' => "&gt;",
                '{' => "&#123;",
                '}' => "&#125;",
                '\u{2028}' if self.is_jsx() => "&#8232;",
                '\u{2029}' if self.is_jsx() => "&#8233;",
                _ => {
                    encoded.push(ch);
                    continue;
                }
            };
            encoded.push_str(entity);
        }
        encoded
    }

    pub(super) fn decode(self, raw: &str) -> Decoded<'_> {
        let folds_lines = self.folds_source_lines(raw);
        if matches!(self, Self::Plain) || (!folds_lines && !raw.contains('&')) {
            return Decoded {
                text: Cow::Borrowed(raw),
                boundaries: vec![],
            };
        }
        let mut text = String::with_capacity(raw.len());
        let mut boundaries = Vec::new();
        if folds_lines {
            for line in jsx::authored_lines(raw) {
                // A synthetic space covers the entire original line break and indentation.
                if !boundaries.is_empty() {
                    text.push(' ');
                }
                boundaries.push((text.len(), line.start));
                self.decode_line(&raw[line.clone()], line.start, &mut text, &mut boundaries);
            }
        } else {
            boundaries.push((0, 0));
            self.decode_line(raw, 0, &mut text, &mut boundaries);
        }
        Decoded {
            text: Cow::Owned(text),
            boundaries,
        }
    }

    fn decode_line(
        self,
        raw: &str,
        offset: usize,
        text: &mut String,
        boundaries: &mut Vec<(usize, usize)>,
    ) {
        let mut position = 0;
        while let Some(ch) = raw[position..].chars().next() {
            let entity = (ch == '&')
                .then(|| {
                    raw.as_bytes()[position..]
                        .iter()
                        .take(40)
                        .position(|&b| b == b';')
                })
                .flatten()
                .map(|end| &raw[position..=position + end])
                .filter(|entity| !entity[1..].contains('&'));
            if let Some(entity) = entity {
                let decoded = if self.is_jsx() {
                    jsx::reference(entity).map(|value| {
                        text.push(value);
                    })
                } else {
                    let value = html_escape::decode_html_entities(entity);
                    (value != entity).then(|| text.push_str(&value))
                };
                if decoded.is_some() {
                    position += entity.len();
                    boundaries.push((text.len(), offset + position));
                    continue;
                }
            }
            text.push(ch);
            position += ch.len_utf8();
            boundaries.push((text.len(), offset + position));
        }
    }
}

pub(super) struct Decoded<'a> {
    pub(super) text: Cow<'a, str>,
    boundaries: Vec<(usize, usize)>,
}

impl Decoded<'_> {
    pub(super) fn source_offset(&self, decoded: usize) -> Option<usize> {
        if self.boundaries.is_empty() {
            return Some(decoded);
        }
        self.boundaries
            .binary_search_by_key(&decoded, |(offset, _)| *offset)
            .ok()
            .map(|index| self.boundaries[index].1)
    }
}
