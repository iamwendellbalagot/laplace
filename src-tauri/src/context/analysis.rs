use super::*;

pub(super) fn sha256_hex(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

pub(super) fn validate_safe_context_path(
    relative_path: &str,
    operation_id: &str,
) -> Result<(), IpcError> {
    let path = Path::new(relative_path);
    if relative_path.is_empty()
        || relative_path.contains('\0')
        || path.is_absolute()
        || path
            .components()
            .any(|component| !matches!(component, Component::Normal(_)))
    {
        return Err(terminal_error(
            "invalid_relative_path",
            "Select a valid file inside the open project.",
            operation_id,
        ));
    }
    Ok(())
}

pub(super) fn detect_language(relative_path: &str) -> &'static str {
    let ext = Path::new(relative_path)
        .extension()
        .and_then(|value| value.to_str())
        .map(|value| value.to_ascii_lowercase());
    match ext.as_deref() {
        Some("ts" | "tsx" | "mts" | "cts") => "typescript",
        Some("js" | "jsx" | "mjs" | "cjs") => "javascript",
        Some("rs") => "rust",
        Some("py") => "python",
        Some("go") => "go",
        Some("css" | "scss") => "css",
        Some("json" | "toml" | "yaml" | "yml") => "config",
        Some("md") => "markdown",
        _ => "text",
    }
}

pub(super) fn is_indexable_source(relative_path: &str) -> bool {
    matches!(
        detect_language(relative_path),
        "typescript" | "javascript" | "rust" | "python" | "go" | "css" | "config" | "markdown"
    )
}

pub(super) fn is_ident_char(ch: char) -> bool {
    ch.is_ascii_alphanumeric() || ch == '_' || ch == '$'
}

pub(super) fn read_identifier(input: &str) -> Option<String> {
    let trimmed = input.trim_start();
    let mut chars = trimmed.chars();
    let first = chars.next()?;
    if !(first.is_ascii_alphabetic() || first == '_' || first == '$') {
        return None;
    }
    let mut ident = String::new();
    ident.push(first);
    for ch in chars {
        if is_ident_char(ch) {
            ident.push(ch);
        } else {
            break;
        }
    }
    if ident.is_empty() {
        None
    } else {
        Some(ident)
    }
}

pub(super) fn approx_token_count(text: &str) -> usize {
    if text.is_empty() {
        0
    } else {
        text.len().div_ceil(4)
    }
}

pub(super) fn extract_signature_skeleton(language: &str, content: &str) -> String {
    const MAX_SKELETON_CHARS: usize = 1_800;
    let lines: Vec<&str> = content.lines().collect();
    let mut out: Vec<String> = Vec::new();
    let mut used = 0usize;
    let mut idx = 0usize;

    let push_snippet = |out: &mut Vec<String>, used: &mut usize, snippet: String| -> bool {
        if snippet.is_empty() {
            return true;
        }
        let next_len = *used + snippet.len() + 1;
        if next_len > MAX_SKELETON_CHARS {
            return false;
        }
        *used = next_len;
        out.push(snippet);
        true
    };

    while idx < lines.len() {
        let line_no = idx + 1;
        let trimmed = lines[idx].trim();
        let is_decl = match language {
            "typescript" | "javascript" => {
                trimmed.starts_with("export ")
                    && !trimmed.starts_with("export *")
                    && !trimmed.starts_with("export {")
            }
            "rust" => {
                trimmed == "#[tauri::command]"
                    || trimmed.starts_with("pub ")
                    || trimmed.starts_with("pub(")
            }
            "python" => {
                (trimmed.starts_with("def ")
                    || trimmed.starts_with("async def ")
                    || trimmed.starts_with("class "))
                    && lines[idx]
                        .chars()
                        .next()
                        .is_some_and(|c| !c.is_whitespace())
            }
            "go" => trimmed.starts_with("func ") || trimmed.starts_with("type "),
            _ => false,
        };

        if !is_decl {
            idx += 1;
            continue;
        }

        let mut parts: Vec<String> = vec![trimmed.to_owned()];
        let mut cursor = idx;
        while cursor + 1 < lines.len() && cursor - idx < 4 {
            let current = lines[cursor].trim();
            if current.contains('{') || current.ends_with(';') || current.contains("=>") {
                break;
            }
            cursor += 1;
            let next_trimmed = lines[cursor].trim();
            if next_trimmed.is_empty() {
                break;
            }
            parts.push(next_trimmed.to_owned());
            if next_trimmed.contains('{')
                || next_trimmed.ends_with(';')
                || next_trimmed.contains("=>")
            {
                break;
            }
        }
        let mut header = parts.join(" ");
        if let Some(brace_pos) = header.find(" {") {
            let suffix =
                if language == "typescript" || language == "javascript" || language == "rust" {
                    " { … }"
                } else {
                    ""
                };
            header = format!("{}{suffix}", header[..brace_pos].trim_end());
        }
        let formatted = format!("L{line_no}: {header}");
        if !push_snippet(&mut out, &mut used, formatted) {
            break;
        }
        idx = cursor + 1;
    }

    if out.is_empty() {
        for (idx, raw) in lines.iter().take(24).enumerate() {
            let t = raw.trim();
            if t.is_empty() || t.starts_with("//") || t.starts_with("/*") {
                continue;
            }
            if !push_snippet(&mut out, &mut used, format!("L{}: {t}", idx + 1)) {
                break;
            }
            if out.len() >= 8 {
                break;
            }
        }
    }

    out.join("\n")
}

type IpcEndpointList = Vec<(String, usize)>;

pub(super) fn extract_tauri_ipc_endpoints(
    language: &str,
    content: &str,
) -> (IpcEndpointList, IpcEndpointList) {
    let mut invokes = Vec::new();
    let mut commands = Vec::new();
    let mut pending_tauri_cmd = 0u8;

    for (idx, raw_line) in content.lines().enumerate() {
        let line_no = idx + 1;
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with("//") {
            continue;
        }
        match language {
            "typescript" | "javascript" => {
                let mut search_from = 0usize;
                while let Some(offset) = line[search_from..].find("invoke") {
                    let pos = search_from + offset;
                    let tail = &line[pos + 6..];
                    let paren_tail = if let Some(after_open) = tail.strip_prefix('(') {
                        Some(after_open)
                    } else if tail.starts_with('<') {
                        tail.find(">(").map(|gt| &tail[gt + 2..])
                    } else {
                        None
                    };
                    if let Some(after_paren) = paren_tail {
                        let arg = after_paren.trim_start();
                        if let Some(quote) = arg.chars().next().filter(|c| *c == '"' || *c == '\'')
                        {
                            if let Some(end) = arg[1..].find(quote) {
                                let cmd = arg[1..1 + end].trim();
                                if !cmd.is_empty() && cmd.chars().all(is_ident_char) {
                                    invokes.push((cmd.to_owned(), line_no));
                                }
                            }
                        }
                    }
                    search_from = pos + 6;
                }
            }
            "rust" => {
                if line.starts_with("#[tauri::command]") {
                    pending_tauri_cmd = 6;
                    continue;
                }
                if pending_tauri_cmd > 0 {
                    if let Some(fn_pos) = line.find("fn ") {
                        if let Some(name) = read_identifier(&line[fn_pos + 3..]) {
                            commands.push((name, line_no));
                            pending_tauri_cmd = 0;
                            continue;
                        }
                    }
                    if line.starts_with('{') || line.contains(';') {
                        pending_tauri_cmd = 0;
                    } else {
                        pending_tauri_cmd -= 1;
                    }
                }
            }
            _ => {}
        }
    }
    (invokes, commands)
}

pub(super) fn extract_symbols(language: &str, content: &str) -> (Vec<FileSymbol>, bool) {
    let mut symbols = Vec::new();
    let mut has_inline_rust_tests = false;

    for (idx, raw_line) in content.lines().enumerate() {
        let line_no = idx + 1;
        let line = raw_line.trim();
        if line.is_empty()
            || line.starts_with("//")
            || line.starts_with('*')
            || line.starts_with("/*")
            || line.starts_with('#')
        {
            if language == "rust" && line.starts_with("#[cfg(test)]") {
                has_inline_rust_tests = true;
            }
            continue;
        }

        match language {
            "typescript" | "javascript" => {
                let mut rest = line;
                let mut exported = false;
                if let Some(after) = rest.strip_prefix("export ") {
                    exported = true;
                    rest = after.trim_start();
                    if let Some(after_default) = rest.strip_prefix("default ") {
                        rest = after_default.trim_start();
                    }
                }
                if let Some(after) = rest.strip_prefix("declare ") {
                    rest = after.trim_start();
                }
                if let Some(after) = rest.strip_prefix("async ") {
                    rest = after.trim_start();
                }
                if let Some(after) = rest.strip_prefix("abstract ") {
                    rest = after.trim_start();
                }

                let found = if let Some(after) = rest.strip_prefix("function ") {
                    read_identifier(after).map(|name| (name, "function"))
                } else if let Some(after) = rest.strip_prefix("class ") {
                    read_identifier(after).map(|name| (name, "class"))
                } else if let Some(after) = rest.strip_prefix("interface ") {
                    read_identifier(after).map(|name| (name, "interface"))
                } else if let Some(after) = rest.strip_prefix("type ") {
                    read_identifier(after).map(|name| (name, "type"))
                } else if let Some(after) = rest.strip_prefix("enum ") {
                    read_identifier(after).map(|name| (name, "enum"))
                } else if exported {
                    rest.strip_prefix("const ")
                        .or_else(|| rest.strip_prefix("let "))
                        .and_then(read_identifier)
                        .map(|name| (name, "const"))
                } else {
                    None
                };

                if let Some((name, kind)) = found {
                    symbols.push(FileSymbol {
                        name,
                        kind: kind.to_owned(),
                        line: line_no,
                        exported,
                    });
                }
            }
            "rust" => {
                let mut rest = line;
                let mut exported = false;
                if let Some(after) = rest.strip_prefix("pub") {
                    let after_trim = after.trim_start();
                    if after_trim.starts_with('(') {
                        if let Some(close_idx) = after_trim.find(')') {
                            exported = true;
                            rest = after_trim[close_idx + 1..].trim_start();
                        }
                    } else if after.starts_with(' ') {
                        exported = true;
                        rest = after_trim;
                    }
                }
                if let Some(after) = rest.strip_prefix("async ") {
                    rest = after.trim_start();
                }
                if let Some(after) = rest.strip_prefix("unsafe ") {
                    rest = after.trim_start();
                }
                let found = if let Some(after) = rest.strip_prefix("fn ") {
                    read_identifier(after).map(|name| (name, "function"))
                } else if let Some(after) = rest.strip_prefix("struct ") {
                    read_identifier(after).map(|name| (name, "struct"))
                } else if let Some(after) = rest.strip_prefix("enum ") {
                    read_identifier(after).map(|name| (name, "enum"))
                } else if let Some(after) = rest.strip_prefix("trait ") {
                    read_identifier(after).map(|name| (name, "trait"))
                } else if let Some(after) = rest.strip_prefix("type ") {
                    read_identifier(after).map(|name| (name, "type"))
                } else if let Some(after) = rest.strip_prefix("mod ") {
                    read_identifier(after).map(|name| (name, "module"))
                } else {
                    None
                };
                if let Some((name, kind)) = found {
                    symbols.push(FileSymbol {
                        name,
                        kind: kind.to_owned(),
                        line: line_no,
                        exported,
                    });
                }
            }
            "python" => {
                let rest = line.strip_prefix("async ").unwrap_or(line);
                if let Some(after) = rest.strip_prefix("def ") {
                    if let Some(name) = read_identifier(after) {
                        symbols.push(FileSymbol {
                            exported: !name.starts_with('_'),
                            name,
                            kind: "function".to_owned(),
                            line: line_no,
                        });
                    }
                } else if let Some(after) = rest.strip_prefix("class ") {
                    if let Some(name) = read_identifier(after) {
                        symbols.push(FileSymbol {
                            exported: !name.starts_with('_'),
                            name,
                            kind: "class".to_owned(),
                            line: line_no,
                        });
                    }
                }
            }
            "go" => {
                if let Some(after) = line.strip_prefix("func ") {
                    let after_receiver = if after.trim_start().starts_with('(') {
                        after
                            .find(')')
                            .map(|idx| after[idx + 1..].trim_start())
                            .unwrap_or(after)
                    } else {
                        after
                    };
                    if let Some(name) = read_identifier(after_receiver) {
                        let exported = name
                            .chars()
                            .next()
                            .map(|c| c.is_ascii_uppercase())
                            .unwrap_or(false);
                        symbols.push(FileSymbol {
                            name,
                            kind: "function".to_owned(),
                            line: line_no,
                            exported,
                        });
                    }
                } else if let Some(after) = line.strip_prefix("type ") {
                    if let Some(name) = read_identifier(after) {
                        let exported = name
                            .chars()
                            .next()
                            .map(|c| c.is_ascii_uppercase())
                            .unwrap_or(false);
                        symbols.push(FileSymbol {
                            name,
                            kind: "type".to_owned(),
                            line: line_no,
                            exported,
                        });
                    }
                }
            }
            _ => {}
        }
    }

    (symbols, has_inline_rust_tests)
}

pub(super) fn extract_quoted_after(line: &str, marker: &str) -> Option<String> {
    let idx = line.find(marker)?;
    let tail = line[idx + marker.len()..].trim_start();
    let quote = tail.chars().next()?;
    if quote != '"' && quote != '\'' {
        return None;
    }
    let rest = &tail[1..];
    let end = rest.find(quote)?;
    let value = rest[..end].trim();
    if value.is_empty() {
        None
    } else {
        Some(value.to_owned())
    }
}

pub(super) fn extract_raw_imports(language: &str, content: &str) -> Vec<RawImport> {
    let mut imports = Vec::new();
    for (idx, raw_line) in content.lines().enumerate() {
        let line_no = idx + 1;
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with("//") || line.starts_with('#') {
            continue;
        }
        match language {
            "typescript" | "javascript" => {
                if let Some(spec) = extract_quoted_after(line, " from ") {
                    imports.push(RawImport {
                        specifier: spec,
                        line: line_no,
                    });
                } else if line.starts_with("import ") && !line.contains(" from ") {
                    if let Some(spec) = extract_quoted_after(line, "import ") {
                        imports.push(RawImport {
                            specifier: spec,
                            line: line_no,
                        });
                    }
                } else if let Some(spec) = extract_quoted_after(line, "require(") {
                    imports.push(RawImport {
                        specifier: spec,
                        line: line_no,
                    });
                } else if let Some(spec) = extract_quoted_after(line, "import(") {
                    imports.push(RawImport {
                        specifier: spec,
                        line: line_no,
                    });
                }
            }
            "rust" => {
                let rest = line.strip_prefix("pub ").unwrap_or(line);
                if let Some(after_mod) = rest.strip_prefix("mod ") {
                    if after_mod.trim_end().ends_with(';') {
                        if let Some(name) = read_identifier(after_mod) {
                            imports.push(RawImport {
                                specifier: format!("mod:{name}"),
                                line: line_no,
                            });
                        }
                    }
                } else if let Some(after_use) = rest.strip_prefix("use ") {
                    if let Some(after_crate) = after_use.strip_prefix("crate::") {
                        if let Some(seg) = read_identifier(after_crate) {
                            imports.push(RawImport {
                                specifier: format!("crate:{seg}"),
                                line: line_no,
                            });
                        }
                    } else if let Some(after_super) = after_use.strip_prefix("super::") {
                        if let Some(seg) = read_identifier(after_super) {
                            imports.push(RawImport {
                                specifier: format!("super:{seg}"),
                                line: line_no,
                            });
                        }
                    }
                }
            }
            "python" => {
                if let Some(after_from) = line.strip_prefix("from ") {
                    if let Some(module) = after_from.split_whitespace().next() {
                        if !module.is_empty() {
                            imports.push(RawImport {
                                specifier: module.to_owned(),
                                line: line_no,
                            });
                        }
                    }
                } else if let Some(after_import) = line.strip_prefix("import ") {
                    if let Some(module) = after_import
                        .split(',')
                        .next()
                        .and_then(|s| s.split_whitespace().next())
                    {
                        if !module.is_empty() {
                            imports.push(RawImport {
                                specifier: module.to_owned(),
                                line: line_no,
                            });
                        }
                    }
                }
            }
            _ => {}
        }
    }
    imports
}

pub(super) fn normalize_joined_path(base_dir: &str, relative: &str) -> Option<String> {
    let mut parts: Vec<&str> = if base_dir.is_empty() {
        Vec::new()
    } else {
        base_dir.split('/').filter(|s| !s.is_empty()).collect()
    };
    for segment in relative.split('/') {
        match segment {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            other => parts.push(other),
        }
    }
    if parts.is_empty() {
        None
    } else {
        Some(parts.join("/"))
    }
}

pub(super) fn parent_dir(relative_path: &str) -> &str {
    relative_path
        .rsplit_once('/')
        .map(|(dir, _)| dir)
        .unwrap_or("")
}

pub(super) fn resolve_ts_candidate(candidate: &str, file_set: &HashSet<String>) -> Option<String> {
    if file_set.contains(candidate) {
        return Some(candidate.to_owned());
    }
    let stripped_js = candidate
        .strip_suffix(".js")
        .or_else(|| candidate.strip_suffix(".jsx"))
        .or_else(|| candidate.strip_suffix(".mjs"))
        .or_else(|| candidate.strip_suffix(".cjs"));
    let bases: Vec<&str> = match stripped_js {
        Some(base) => vec![candidate, base],
        None => vec![candidate],
    };
    for base in bases {
        for ext in [
            ".ts",
            ".tsx",
            ".js",
            ".jsx",
            ".mts",
            ".mjs",
            ".json",
            ".css",
            "/index.ts",
            "/index.tsx",
            "/index.js",
            "/index.jsx",
        ] {
            let probe = format!("{base}{ext}");
            if file_set.contains(&probe) {
                return Some(probe);
            }
        }
    }
    None
}

pub(crate) fn resolve_import(
    source_path: &str,
    language: &str,
    specifier: &str,
    file_set: &HashSet<String>,
) -> Option<String> {
    match language {
        "typescript" | "javascript" => {
            if specifier.starts_with("./") || specifier.starts_with("../") {
                let joined = normalize_joined_path(parent_dir(source_path), specifier)?;
                resolve_ts_candidate(&joined, file_set)
            } else if let Some(after_at) = specifier.strip_prefix("@/") {
                let candidate = format!("src/{after_at}");
                resolve_ts_candidate(&candidate, file_set)
            } else if specifier.starts_with("src/") {
                resolve_ts_candidate(specifier, file_set)
            } else {
                None
            }
        }
        "rust" => {
            if let Some(name) = specifier.strip_prefix("mod:") {
                let dir = parent_dir(source_path);
                let direct = normalize_joined_path(dir, &format!("{name}.rs"));
                if let Some(path) = direct.filter(|p| file_set.contains(p)) {
                    return Some(path);
                }
                let nested = normalize_joined_path(dir, &format!("{name}/mod.rs"));
                return nested.filter(|p| file_set.contains(p));
            }
            if let Some(name) = specifier.strip_prefix("crate:") {
                // Find nearest `src` directory prefix for the Rust crate
                let src_root = if let Some(idx) = source_path.find("/src/") {
                    &source_path[..idx + 4]
                } else if source_path.starts_with("src/") {
                    "src"
                } else {
                    parent_dir(source_path)
                };
                for probe in [
                    format!("{src_root}/{name}.rs"),
                    format!("{src_root}/{name}/mod.rs"),
                ] {
                    if file_set.contains(&probe) {
                        return Some(probe);
                    }
                }
                return None;
            }
            if let Some(name) = specifier.strip_prefix("super:") {
                let dir = parent_dir(source_path);
                for probe in [
                    normalize_joined_path(dir, &format!("{name}.rs")),
                    normalize_joined_path(dir, &format!("../{name}.rs")),
                    normalize_joined_path(dir, &format!("{name}/mod.rs")),
                ]
                .into_iter()
                .flatten()
                {
                    if file_set.contains(&probe) {
                        return Some(probe);
                    }
                }
                return None;
            }
            None
        }
        "python" => {
            if let Some(after_dot) = specifier.strip_prefix('.') {
                let rel = after_dot.replace('.', "/");
                let dir = parent_dir(source_path);
                for suffix in [".py", "/__init__.py"] {
                    if let Some(path) = normalize_joined_path(dir, &format!("{rel}{suffix}")) {
                        if file_set.contains(&path) {
                            return Some(path);
                        }
                    }
                }
                None
            } else {
                let rel = specifier.replace('.', "/");
                for probe in [format!("{rel}.py"), format!("{rel}/__init__.py")] {
                    if file_set.contains(&probe) {
                        return Some(probe);
                    }
                }
                None
            }
        }
        _ => None,
    }
}

pub(crate) fn is_test_file(relative_path: &str) -> bool {
    let lower = relative_path.to_ascii_lowercase();
    let name = Path::new(&lower)
        .file_name()
        .and_then(|v| v.to_str())
        .unwrap_or("");
    lower.starts_with("tests/")
        || lower.contains("/tests/")
        || lower.contains("/__tests__/")
        || name.contains(".test.")
        || name.contains(".spec.")
        || name.contains("_test.")
        || name.starts_with("test_")
}

pub(crate) fn normalized_stem(relative_path: &str) -> String {
    let name = Path::new(relative_path)
        .file_name()
        .and_then(|v| v.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let stem = name.split('.').next().unwrap_or(&name);
    let stem = stem.strip_prefix("test_").unwrap_or(stem);
    stem.strip_suffix("_test").unwrap_or(stem).to_owned()
}

pub(super) fn module_key_for_path(relative_path: &str) -> String {
    let parts: Vec<&str> = relative_path.split('/').collect();
    match parts.len() {
        0 | 1 => "(root)".to_owned(),
        2 => parts[0].to_owned(),
        3 => format!("{}/{}", parts[0], parts[1]),
        _ => format!("{}/{}/{}", parts[0], parts[1], parts[2]),
    }
}

pub(super) fn compute_module_digest(files: &[String], cache: &WorkspaceContextCache) -> String {
    let mut hasher = Sha256::new();
    let mut sorted = files.to_vec();
    sorted.sort();
    for path in sorted {
        hasher.update(path.as_bytes());
        hasher.update(b"\0");
        if let Some(entry) = cache.files.get(&path) {
            hasher.update(entry.digest.as_bytes());
        }
        hasher.update(b"\n");
    }
    format!("{:x}", hasher.finalize())
}

pub(super) fn contains_word_boundary(line: &str, symbol: &str) -> bool {
    if symbol.is_empty() || line.len() < symbol.len() {
        return false;
    }
    let bytes = line.as_bytes();
    let mut search_from = 0;
    while let Some(offset) = line[search_from..].find(symbol) {
        let start = search_from + offset;
        let end = start + symbol.len();
        let left_ok = start == 0 || !is_ident_char(bytes[start - 1] as char);
        let right_ok = end == bytes.len() || !is_ident_char(bytes[end] as char);
        if left_ok && right_ok {
            return true;
        }
        search_from = start + 1;
    }
    false
}
