use super::*;

pub(super) fn sanitize_sarif_uri(uri: &str) -> Result<&str, String> {
    // Do not resolve URI schemes, encoded traversal, or remote sources from untrusted reports.
    if uri.contains('%')
        || uri.contains(':')
        || uri.contains('?')
        || uri.contains('#')
        || uri.contains('\\')
    {
        return Err("SARIF report contained an unsupported source URI".to_owned());
    }
    Ok(uri)
}

pub(super) fn parse_sarif(
    root: &Path,
    output: &[u8],
) -> Result<(Vec<Finding>, Vec<Provider>), String> {
    let report: serde_json::Value =
        serde_json::from_slice(output).map_err(|_| "Invalid SARIF JSON")?;
    if report["version"].as_str() != Some("2.1.0") {
        return Err("Only SARIF 2.1.0 is supported".to_owned());
    }
    let runs = report["runs"]
        .as_array()
        .ok_or("SARIF report omitted runs")?;
    if runs.len() > 50 {
        return Err("SARIF report exceeded the run limit".to_owned());
    }
    let mut providers = Vec::new();
    let mut findings = Vec::new();
    for run in runs {
        let name = run["tool"]["driver"]["name"]
            .as_str()
            .ok_or("SARIF run omitted the tool name")?
            .chars()
            .take(100)
            .collect::<String>();
        if run["invocations"].as_array().is_some_and(|invocations| {
            invocations
                .iter()
                .any(|invocation| invocation["executionSuccessful"].as_bool() == Some(false))
        }) {
            return Err("SARIF tool reported incomplete execution".to_owned());
        }
        let mut rule_docs = std::collections::HashMap::new();
        if let Some(rules) = run["tool"]["driver"]["rules"].as_array() {
            for r in rules {
                if let Some(id) = r["id"].as_str() {
                    if let Some(url) = safe_doc_url(r["helpUri"].as_str()) {
                        rule_docs.insert(id.to_owned(), url);
                    }
                }
            }
        }
        providers.push(Provider {
            id: name.clone(),
            language: "Imported report".to_owned(),
            available: false,
            description: "Imported SARIF; coverage unknown".to_owned(),
            role: "static".to_owned(),
            requires_build: false,
            install_hint: String::new(),
            installable: false,
            managed_version: None,
            download_bytes: None,
            managed_installed: false,
            tested_version: None,
            installed_version: None,
            version_compatible: None,
            resolved_path: None,
        });
        let results = run["results"]
            .as_array()
            .ok_or("SARIF run omitted results")?;
        if findings.len() + results.len() > MAX_FINDINGS {
            return Err("SARIF report exceeded the finding limit".to_owned());
        }
        for entry in results {
            if entry["suppressions"]
                .as_array()
                .is_some_and(|suppressions| !suppressions.is_empty())
            {
                continue;
            }
            let location = &entry["locations"][0]["physicalLocation"];
            let uri = location["artifactLocation"]["uri"]
                .as_str()
                .ok_or("SARIF result omitted a source URI")?;
            let uri = sanitize_sarif_uri(uri)?;
            let path =
                safe_path(root, uri).ok_or("SARIF report referenced an inaccessible file")?;
            let message = entry["message"]["text"]
                .as_str()
                .ok_or("SARIF result omitted a message")?;
            let rule: String = entry["ruleId"]
                .as_str()
                .unwrap_or("sarif")
                .chars()
                .take(128)
                .collect();
            let line = location["region"]["startLine"]
                .as_u64()
                .ok_or("SARIF result omitted a line")?;
            let priority = if entry["level"].as_str() == Some("error") {
                "error"
            } else {
                "warning"
            };
            let mut finding = make_finding(
                &name,
                rule.clone(),
                message.chars().take(1000).collect(),
                path,
                line,
                priority,
            );
            finding.column = location["region"]["startColumn"].as_u64();
            finding.end_line = location["region"]["endLine"].as_u64();
            finding.documentation_url = rule_docs.get(&rule).cloned();
            if let Some(related) = entry["relatedLocations"].as_array() {
                for rel in related.iter().take(8) {
                    let loc = &rel["physicalLocation"];
                    if let (Some(rel_uri), Some(rel_line)) = (
                        loc["artifactLocation"]["uri"].as_str(),
                        loc["region"]["startLine"].as_u64(),
                    ) {
                        if let Ok(clean) = sanitize_sarif_uri(rel_uri) {
                            if let Some(rel_path) = safe_path(root, clean) {
                                finding.related_locations.push(RelatedLocation {
                                    path: rel_path,
                                    line: rel_line,
                                    message: rel["message"]["text"]
                                        .as_str()
                                        .map(|m| m.chars().take(240).collect()),
                                });
                            }
                        }
                    }
                }
            }
            findings.push(finding);
        }
    }
    Ok((findings, providers))
}

pub(super) fn safe_path(root: &Path, reported: &str) -> Option<String> {
    let path = Path::new(reported);
    let relative = if path.is_absolute() {
        path.strip_prefix(root).ok()?
    } else {
        path
    };
    let mut clean = PathBuf::new();
    for part in relative.components() {
        match part {
            Component::Normal(seg) => clean.push(seg),
            Component::CurDir => {}
            _ => return None,
        }
    }
    if clean.as_os_str().is_empty() {
        return None;
    }
    let canonical = fs::canonicalize(root.join(&clean)).ok()?;
    if !canonical.starts_with(root) || !canonical.is_file() {
        return None;
    }
    Some(clean.to_string_lossy().replace('\\', "/"))
}

pub(super) fn xml_attr(tag: &str, key: &str) -> Option<String> {
    let needle = format!("{key}=\"");
    let start = tag.find(&needle)? + needle.len();
    let end = tag[start..].find('"')? + start;
    Some(
        tag[start..end]
            .replace("&quot;", "\"")
            .replace("&apos;", "'")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&amp;", "&"),
    )
}

pub(super) fn parse_cppcheck_xml(root: &Path, output: &[u8]) -> Result<Vec<Finding>, String> {
    let xml = std::str::from_utf8(output).map_err(|_| "Cppcheck returned invalid UTF-8")?;
    if xml.contains("<!DOCTYPE") || xml.contains("<!ENTITY") {
        return Err("Cppcheck XML contained disallowed declarations".to_owned());
    }
    let mut findings = Vec::new();
    let mut cursor = xml;
    while let Some(err_start) = cursor.find("<error ") {
        cursor = &cursor[err_start..];
        let Some(tag_end) = cursor.find('>') else {
            break;
        };
        let header = &cursor[..=tag_end];
        let is_self_closing = header.ends_with("/>");
        let block = if is_self_closing {
            cursor = &cursor[tag_end + 1..];
            header
        } else {
            let Some(close_rel) = cursor.find("</error>") else {
                break;
            };
            let full = &cursor[..close_rel];
            cursor = &cursor[close_rel + "</error>".len()..];
            full
        };
        let Some(id) = xml_attr(header, "id") else {
            continue;
        };
        if id == "missingInclude" || id == "missingIncludeSystem" {
            continue;
        }
        let message = xml_attr(header, "msg").unwrap_or_else(|| id.clone());
        let severity = xml_attr(header, "severity").unwrap_or_default();
        let priority = if severity == "error" {
            "error"
        } else {
            "warning"
        };
        if let Some(loc_pos) = block.find("<location ") {
            let loc_slice = &block[loc_pos..];
            if let Some(loc_end) = loc_slice.find('>') {
                let loc_tag = &loc_slice[..=loc_end];
                if let (Some(file), Some(line_str)) =
                    (xml_attr(loc_tag, "file"), xml_attr(loc_tag, "line"))
                {
                    let line = line_str
                        .parse::<u64>()
                        .map_err(|_| "Cppcheck report omitted a valid line")?;
                    let path =
                        safe_path(root, &file).ok_or("Analyzer reported an inaccessible file")?;
                    let mut finding = make_finding(
                        "cppcheck",
                        id.chars().take(128).collect(),
                        message.chars().take(1000).collect(),
                        path,
                        line,
                        priority,
                    );
                    finding.column = xml_attr(loc_tag, "column").and_then(|v| v.parse().ok());
                    findings.push(finding);
                    if findings.len() > MAX_FINDINGS {
                        return Err("Analyzer exceeded the finding limit".to_owned());
                    }
                }
            }
        }
    }
    Ok(findings)
}

pub(super) fn parse_jscpd_json(root: &Path, output: &[u8]) -> Result<Vec<Finding>, String> {
    let data: serde_json::Value =
        serde_json::from_slice(output).map_err(|_| "jscpd returned invalid JSON")?;
    let duplicates = data["duplicates"]
        .as_array()
        .ok_or("jscpd report omitted duplicates")?;
    if duplicates.len() > MAX_FINDINGS {
        return Err("Analyzer exceeded the finding limit".to_owned());
    }
    let mut findings = Vec::new();
    for dup in duplicates {
        let first_file = dup["firstFile"]["name"]
            .as_str()
            .ok_or("jscpd duplicate omitted first file")?;
        let second_file = dup["secondFile"]["name"]
            .as_str()
            .ok_or("jscpd duplicate omitted second file")?;
        let path_a = safe_path(root, first_file).ok_or("Analyzer reported an inaccessible file")?;
        let path_b =
            safe_path(root, second_file).ok_or("Analyzer reported an inaccessible file")?;
        let line_a = dup["firstFile"]["startLoc"]["line"]
            .as_u64()
            .or_else(|| dup["firstFile"]["start"].as_u64())
            .unwrap_or(1);
        let line_b = dup["secondFile"]["startLoc"]["line"]
            .as_u64()
            .or_else(|| dup["secondFile"]["start"].as_u64())
            .unwrap_or(1);
        let lines = dup["lines"].as_u64().unwrap_or(0);
        let message = format!("Duplicated block ({lines} lines) shared with {path_b}:{line_b}");
        let mut finding = make_finding(
            "jscpd",
            "duplication/block".to_owned(),
            message,
            path_a,
            line_a,
            "warning",
        );
        finding.category = "duplication".to_owned();
        finding.end_line = dup["firstFile"]["endLoc"]["line"].as_u64();
        finding.related_locations.push(RelatedLocation {
            path: path_b,
            line: line_b,
            message: Some(format!("Matching block ({lines} lines)")),
        });
        findings.push(finding);
    }
    Ok(findings)
}

pub(super) fn biome_message_text(entry: &serde_json::Value) -> String {
    if let Some(text) = entry["description"].as_str() {
        return text.to_owned();
    }
    if let Some(text) = entry["message"].as_str() {
        return text.to_owned();
    }
    if let Some(nodes) = entry["message"].as_array() {
        let joined: String = nodes
            .iter()
            .filter_map(|node| node["content"].as_str())
            .collect::<Vec<_>>()
            .join("");
        if !joined.is_empty() {
            return joined;
        }
    }
    "Biome diagnostic".to_owned()
}

pub(super) fn parse_biome_json(root: &Path, output: &[u8]) -> Result<Vec<Finding>, String> {
    let data: serde_json::Value =
        serde_json::from_slice(output).map_err(|_| "Biome returned invalid JSON")?;
    let diagnostics = data["diagnostics"]
        .as_array()
        .ok_or("Biome returned an invalid report")?;
    let mut findings = Vec::new();
    for entry in diagnostics {
        let severity = entry["severity"].as_str().unwrap_or("warning");
        if severity == "information" || severity == "hint" {
            continue;
        }
        let Some(file) = entry["location"]["path"]
            .as_str()
            .or_else(|| entry["location"]["path"]["file"].as_str())
            .or_else(|| entry["location"]["resource"]["file"].as_str())
        else {
            continue;
        };
        let path = safe_path(root, file).ok_or("Analyzer reported an inaccessible file")?;
        let rule = entry["category"]
            .as_str()
            .unwrap_or("biome")
            .chars()
            .take(128)
            .collect::<String>();
        let message: String = biome_message_text(entry).chars().take(1000).collect();
        let line = entry["location"]["start"]["line"]
            .as_u64()
            .or_else(|| {
                entry["location"]["span"]
                    .as_array()
                    .and_then(|s| s.first())
                    .and_then(|v| v.as_u64())
                    .map(|offset| line_for_byte_offset(&root.join(&path), offset))
            })
            .unwrap_or(1);
        let priority = if severity == "error" || severity == "fatal" {
            "error"
        } else {
            "warning"
        };
        let mut finding = make_finding("biome", rule, message, path, line, priority);
        finding.column = entry["location"]["start"]["column"].as_u64();
        finding.end_line = entry["location"]["end"]["line"].as_u64();
        findings.push(finding);
        if findings.len() > MAX_FINDINGS {
            return Err("Analyzer exceeded the finding limit".to_owned());
        }
    }
    Ok(findings)
}

pub(super) fn parse_tsc_output(root: &Path, output: &[u8]) -> Result<Vec<Finding>, String> {
    let text = std::str::from_utf8(output).map_err(|_| "TypeScript returned invalid UTF-8")?;
    let mut findings = Vec::new();
    for raw_line in text.lines() {
        let line_trimmed = raw_line.trim_end();
        if line_trimmed.is_empty() || line_trimmed.starts_with(' ') {
            continue;
        }
        let Some((left, rest)) = line_trimmed.split_once("): ") else {
            continue;
        };
        let Some((raw_path, coords)) = left.rsplit_once('(') else {
            continue;
        };
        let Some((line_str, col_str)) = coords.split_once(',') else {
            continue;
        };
        let Ok(line_num) = line_str.trim().parse::<u64>() else {
            continue;
        };
        let col_num = col_str.trim().parse::<u64>().ok();
        let (priority, after_level) = if let Some(r) = rest.strip_prefix("error ") {
            ("error", r)
        } else if let Some(r) = rest.strip_prefix("warning ") {
            ("warning", r)
        } else {
            continue;
        };
        let Some((code, msg)) = after_level.split_once(": ") else {
            continue;
        };
        let Some(path) = safe_path(root, raw_path.trim()) else {
            continue;
        };
        let mut finding = make_finding(
            "tsc",
            code.trim().chars().take(128).collect(),
            msg.trim().chars().take(1000).collect(),
            path,
            line_num,
            priority,
        );
        finding.column = col_num;
        findings.push(finding);
        if findings.len() > MAX_FINDINGS {
            return Err("Analyzer exceeded the finding limit".to_owned());
        }
    }
    Ok(findings)
}

pub(super) fn line_for_byte_offset(path: &Path, offset: u64) -> u64 {
    let Ok(bytes) = fs::read(path) else {
        return 1;
    };
    let end = (offset as usize).min(bytes.len());
    (bytes[..end].iter().filter(|b| **b == b'\n').count() as u64) + 1
}

pub(super) fn knip_item_name(item: &serde_json::Value) -> Option<&str> {
    item.as_str()
        .or_else(|| item["name"].as_str())
        .or_else(|| item["symbol"].as_str())
        .or_else(|| item["specifier"].as_str())
}

pub(super) fn push_knip_finding(
    findings: &mut Vec<Finding>,
    path: String,
    rule: &str,
    message: String,
    line: u64,
    col: Option<u64>,
) -> Result<(), String> {
    let mut finding = make_finding(
        "knip",
        rule.to_owned(),
        message.chars().take(1000).collect(),
        path,
        line.max(1),
        "warning",
    );
    finding.category = "maintainability".to_owned();
    finding.column = col;
    findings.push(finding);
    if findings.len() > MAX_FINDINGS {
        return Err("Analyzer exceeded the finding limit".to_owned());
    }
    Ok(())
}

pub(super) fn parse_knip_json(root: &Path, output: &[u8]) -> Result<Vec<Finding>, String> {
    if output.iter().all(|b| b.is_ascii_whitespace()) {
        return Ok(Vec::new());
    }
    let data: serde_json::Value =
        serde_json::from_slice(output).map_err(|_| "Knip returned invalid JSON")?;
    let mut findings = Vec::new();

    if let Some(files) = data["files"].as_array() {
        for entry in files {
            let raw = entry
                .as_str()
                .or_else(|| entry["file"].as_str())
                .ok_or("Knip unused file entry omitted a path")?;
            let path = safe_path(root, raw).ok_or("Analyzer reported an inaccessible file")?;
            push_knip_finding(
                &mut findings,
                path,
                "knip/unused-file",
                "Unused file (never imported from any project entry point)".to_owned(),
                1,
                None,
            )?;
        }
    }

    const KNIP_KINDS: &[(&str, &str, &str)] = &[
        ("exports", "knip/unused-export", "Unused export"),
        ("types", "knip/unused-type", "Unused exported type"),
        (
            "enumMembers",
            "knip/unused-enum-member",
            "Unused enum member",
        ),
        (
            "dependencies",
            "knip/unused-dependency",
            "Unused dependency",
        ),
        (
            "devDependencies",
            "knip/unused-dev-dependency",
            "Unused devDependency",
        ),
        (
            "optionalPeerDependencies",
            "knip/unused-peer-dependency",
            "Unused optionalPeerDependency",
        ),
        (
            "unlisted",
            "knip/unlisted-dependency",
            "Unlisted dependency imported in code",
        ),
        (
            "binaries",
            "knip/unlisted-binary",
            "Unlisted binary referenced",
        ),
        (
            "unresolved",
            "knip/unresolved-import",
            "Unresolved import specifier",
        ),
        (
            "duplicates",
            "knip/duplicate-export",
            "Duplicate exported symbol",
        ),
    ];

    if let Some(issues) = data["issues"].as_array() {
        for record in issues {
            let Some(raw_file) = record["file"].as_str() else {
                continue;
            };
            let path = safe_path(root, raw_file).ok_or("Analyzer reported an inaccessible file")?;
            if record["fileIssues"]
                .as_array()
                .is_some_and(|arr| !arr.is_empty())
            {
                push_knip_finding(
                    &mut findings,
                    path.clone(),
                    "knip/unused-file",
                    "Unused file (never imported from any project entry point)".to_owned(),
                    1,
                    None,
                )?;
            }
            for (field, rule, prefix) in KNIP_KINDS {
                if let Some(entries) = record[*field].as_array() {
                    for entry in entries {
                        let name = knip_item_name(entry).unwrap_or("symbol");
                        let line = entry["line"].as_u64().unwrap_or(1);
                        let col = entry["col"].as_u64();
                        push_knip_finding(
                            &mut findings,
                            path.clone(),
                            rule,
                            format!("{prefix}: {name}"),
                            line,
                            col,
                        )?;
                    }
                } else if let Some(obj) = record[*field].as_object() {
                    for (parent_name, nested) in obj {
                        if let Some(entries) = nested.as_array() {
                            for entry in entries {
                                let name = knip_item_name(entry).unwrap_or(parent_name);
                                let line = entry["line"].as_u64().unwrap_or(1);
                                let col = entry["col"].as_u64();
                                push_knip_finding(
                                    &mut findings,
                                    path.clone(),
                                    rule,
                                    format!("{prefix}: {parent_name}.{name}"),
                                    line,
                                    col,
                                )?;
                            }
                        }
                    }
                }
            }
        }
    }

    Ok(findings)
}

pub(super) fn parse_report(
    root: &Path,
    provider: &str,
    output: &[u8],
) -> Result<Vec<Finding>, String> {
    if provider == "detekt" || provider == "dotnet" {
        let (mut findings, _) = parse_sarif(root, output)?;
        for f in &mut findings {
            f.provider = provider.to_owned();
            f.fingerprint = finding_fingerprint(&f.provider, &f.path, &f.rule, &f.message);
        }
        return Ok(findings);
    }
    if provider == "cppcheck" {
        return parse_cppcheck_xml(root, output);
    }
    if provider == "jscpd" {
        return parse_jscpd_json(root, output);
    }
    if provider == "knip" {
        return parse_knip_json(root, output);
    }
    if provider == "biome" {
        return parse_biome_json(root, output);
    }
    if provider == "tsc" {
        return parse_tsc_output(root, output);
    }
    if provider == "cargo" {
        let mut findings = Vec::new();
        for line in output
            .split(|byte| *byte == b'\n')
            .filter(|line| !line.is_empty())
        {
            let item: serde_json::Value =
                serde_json::from_slice(line).map_err(|_| "Clippy returned invalid JSON")?;
            if item["reason"].as_str() != Some("compiler-message") {
                continue;
            }
            let message = &item["message"];
            if !matches!(message["level"].as_str(), Some("warning" | "error")) {
                continue;
            }
            let Some(span) = message["spans"].as_array().and_then(|spans| {
                spans
                    .iter()
                    .find(|span| span["is_primary"].as_bool() == Some(true))
            }) else {
                continue;
            };
            let raw_file = span["file_name"]
                .as_str()
                .ok_or("Clippy diagnostic omitted a source file")?;
            let Some(path) = safe_path(root, raw_file) else {
                // Skip diagnostics pointing into external Cargo registry crates.
                continue;
            };
            let rule: String = message["code"]["code"]
                .as_str()
                .unwrap_or("rustc")
                .chars()
                .take(128)
                .collect();
            let msg: String = message["message"]
                .as_str()
                .ok_or("Clippy diagnostic omitted a message")?
                .chars()
                .take(1000)
                .collect();
            let line_num = span["line_start"]
                .as_u64()
                .ok_or("Clippy diagnostic omitted a line")?;
            let priority = if message["level"].as_str() == Some("error") {
                "error"
            } else {
                "warning"
            };
            let mut finding = make_finding(provider, rule, msg, path, line_num, priority);
            finding.column = span["column_start"].as_u64();
            finding.end_line = span["line_end"].as_u64();
            findings.push(finding);
            if findings.len() > MAX_FINDINGS {
                return Err("Analyzer exceeded the finding limit".to_owned());
            }
        }
        return Ok(findings);
    }
    if provider == "dart" {
        let report =
            std::str::from_utf8(output).map_err(|_| "Dart analyzer returned invalid UTF-8")?;
        let mut findings = Vec::new();
        for row in report.lines().filter(|row| !row.trim().is_empty()) {
            let fields: Vec<&str> = row.splitn(8, '|').collect();
            if fields.len() != 8 || !matches!(fields[0], "ERROR" | "WARNING" | "INFO") {
                return Err("Dart analyzer returned an invalid machine report".to_owned());
            }
            let line = fields[4]
                .parse::<u64>()
                .map_err(|_| "Dart report omitted a valid line")?;
            let mut finding = make_finding(
                provider,
                fields[2].chars().take(128).collect(),
                fields[7].chars().take(1000).collect(),
                safe_path(root, fields[3]).ok_or("Analyzer reported an inaccessible file")?,
                line,
                if fields[0] == "ERROR" {
                    "error"
                } else {
                    "warning"
                },
            );
            finding.column = fields[5].parse::<u64>().ok();
            findings.push(finding);
            if findings.len() > MAX_FINDINGS {
                return Err("Analyzer exceeded the finding limit".to_owned());
            }
        }
        return Ok(findings);
    }
    if provider == "staticcheck" {
        let mut findings = Vec::new();
        for line in output
            .split(|byte| *byte == b'\n')
            .filter(|line| !line.is_empty())
        {
            let item: serde_json::Value =
                serde_json::from_slice(line).map_err(|_| "Staticcheck returned invalid JSON")?;
            let path = safe_path(
                root,
                item["location"]["file"]
                    .as_str()
                    .ok_or("Staticcheck report omitted a file")?,
            )
            .ok_or("Analyzer reported an inaccessible file")?;
            let mut finding = make_finding(
                provider,
                item["code"]
                    .as_str()
                    .ok_or("Staticcheck report omitted a rule")?
                    .chars()
                    .take(128)
                    .collect(),
                item["message"]
                    .as_str()
                    .ok_or("Staticcheck report omitted a message")?
                    .chars()
                    .take(1000)
                    .collect(),
                path,
                item["location"]["line"]
                    .as_u64()
                    .ok_or("Staticcheck report omitted a line")?,
                if item["severity"].as_str() == Some("error") {
                    "error"
                } else {
                    "warning"
                },
            );
            finding.column = item["location"]["column"].as_u64();
            findings.push(finding);
            if findings.len() > MAX_FINDINGS {
                return Err("Analyzer exceeded the finding limit".to_owned());
            }
        }
        return Ok(findings);
    }
    let data: serde_json::Value =
        serde_json::from_slice(output).map_err(|_| "Analyzer returned invalid JSON".to_owned())?;
    if provider == "phpstan" {
        let files = data["files"]
            .as_object()
            .ok_or("PHPStan returned an invalid report")?;
        let mut findings = Vec::new();
        for (file, result) in files {
            let path = safe_path(root, file).ok_or("Analyzer reported an inaccessible file")?;
            for entry in result["messages"]
                .as_array()
                .ok_or("PHPStan returned invalid messages")?
            {
                findings.push(make_finding(
                    provider,
                    entry["identifier"]
                        .as_str()
                        .unwrap_or("phpstan")
                        .chars()
                        .take(128)
                        .collect(),
                    entry["message"]
                        .as_str()
                        .ok_or("PHPStan report omitted a message")?
                        .chars()
                        .take(1000)
                        .collect(),
                    path.clone(),
                    entry["line"]
                        .as_u64()
                        .ok_or("PHPStan report omitted a line")?,
                    "error",
                ));
                if findings.len() > MAX_FINDINGS {
                    return Err("Analyzer exceeded the finding limit".to_owned());
                }
            }
        }
        // PHPStan's general errors have no file/line. Do not claim complete coverage.
        if data["errors"]
            .as_array()
            .is_some_and(|errors| !errors.is_empty())
        {
            return Err("PHPStan reported project errors without source locations".to_owned());
        }
        return Ok(findings);
    }
    if provider == "rubocop" {
        let files = data["files"]
            .as_array()
            .ok_or("RuboCop returned an invalid report")?;
        let mut findings = Vec::new();
        for file in files {
            let path = safe_path(
                root,
                file["path"]
                    .as_str()
                    .ok_or("RuboCop report omitted a path")?,
            )
            .ok_or("Analyzer reported an inaccessible file")?;
            for entry in file["offenses"]
                .as_array()
                .ok_or("RuboCop returned invalid offenses")?
            {
                let mut finding = make_finding(
                    provider,
                    entry["cop_name"]
                        .as_str()
                        .unwrap_or("rubocop")
                        .chars()
                        .take(128)
                        .collect(),
                    entry["message"]
                        .as_str()
                        .ok_or("RuboCop report omitted a message")?
                        .chars()
                        .take(1000)
                        .collect(),
                    path.clone(),
                    entry["location"]["start_line"]
                        .as_u64()
                        .ok_or("RuboCop report omitted a line")?,
                    if entry["severity"].as_str() == Some("error")
                        || entry["severity"].as_str() == Some("fatal")
                    {
                        "error"
                    } else {
                        "warning"
                    },
                );
                finding.column = entry["location"]["start_column"].as_u64();
                finding.end_line = entry["location"]["last_line"].as_u64();
                findings.push(finding);
                if findings.len() > MAX_FINDINGS {
                    return Err("Analyzer exceeded the finding limit".to_owned());
                }
            }
        }
        return Ok(findings);
    }
    if provider == "pmd" {
        if data["processingErrors"]
            .as_array()
            .is_some_and(|errors| !errors.is_empty())
            || data["configurationErrors"]
                .as_array()
                .is_some_and(|errors| !errors.is_empty())
        {
            return Err("PMD reported processing or rule configuration errors".to_owned());
        }
        let files = data["files"]
            .as_array()
            .ok_or("PMD returned an invalid report")?;
        let mut findings = Vec::new();
        for file in files {
            let path = safe_path(
                root,
                file["filename"]
                    .as_str()
                    .ok_or("PMD report omitted a file path")?,
            )
            .ok_or("Analyzer reported an inaccessible file")?;
            for entry in file["violations"]
                .as_array()
                .ok_or("PMD returned invalid violations")?
            {
                let mut finding = make_finding(
                    provider,
                    entry["rule"]
                        .as_str()
                        .ok_or("PMD report omitted a rule")?
                        .chars()
                        .take(128)
                        .collect(),
                    entry["description"]
                        .as_str()
                        .ok_or("PMD report omitted a description")?
                        .chars()
                        .take(1000)
                        .collect(),
                    path.clone(),
                    entry["beginline"]
                        .as_u64()
                        .ok_or("PMD report omitted a line")?,
                    if entry["priority"].as_u64().unwrap_or(5) <= 2 {
                        "error"
                    } else {
                        "warning"
                    },
                );
                finding.column = entry["begincolumn"].as_u64();
                finding.end_line = entry["endline"].as_u64();
                finding.documentation_url = safe_doc_url(entry["externalInfoUrl"].as_str());
                findings.push(finding);
                if findings.len() > MAX_FINDINGS {
                    return Err("Analyzer exceeded the finding limit".to_owned());
                }
            }
        }
        return Ok(findings);
    }
    if provider == "swiftlint" {
        let entries = data
            .as_array()
            .ok_or("SwiftLint returned an invalid report")?;
        if entries.len() > MAX_FINDINGS {
            return Err("Analyzer exceeded the finding limit".to_owned());
        }
        return entries
            .iter()
            .map(|entry| {
                let mut finding = make_finding(
                    provider,
                    entry["rule_id"]
                        .as_str()
                        .ok_or("SwiftLint report omitted a rule")?
                        .chars()
                        .take(128)
                        .collect(),
                    entry["reason"]
                        .as_str()
                        .ok_or("SwiftLint report omitted a reason")?
                        .chars()
                        .take(1000)
                        .collect(),
                    safe_path(
                        root,
                        entry["file"]
                            .as_str()
                            .ok_or("SwiftLint report omitted a file")?,
                    )
                    .ok_or("Analyzer reported an inaccessible file")?,
                    entry["line"]
                        .as_u64()
                        .ok_or("SwiftLint report omitted a line")?,
                    if entry["severity"].as_str() == Some("Error") {
                        "error"
                    } else {
                        "warning"
                    },
                );
                finding.column = entry["character"].as_u64();
                Ok(finding)
            })
            .collect();
    }
    let items = data
        .as_array()
        .ok_or("Analyzer returned an invalid report")?;
    if items.len() > MAX_FINDINGS {
        return Err("Analyzer exceeded the finding limit".to_owned());
    }
    let mut findings = Vec::new();
    for item in items {
        let (path, line, col, end_line, doc_url, rule, message, priority) = if provider == "ruff" {
            (
                item["filename"].as_str(),
                item["location"]["row"].as_u64(),
                item["location"]["column"].as_u64(),
                item["end_location"]["row"].as_u64(),
                safe_doc_url(item["url"].as_str()),
                item["code"].as_str(),
                item["message"].as_str(),
                "warning",
            )
        } else {
            let path = item["filePath"]
                .as_str()
                .ok_or("ESLint report omitted a file path")?;
            let messages = item["messages"]
                .as_array()
                .ok_or("ESLint returned an invalid report")?;
            for entry in messages {
                let line = entry["line"]
                    .as_u64()
                    .ok_or("ESLint report omitted a line")?;
                let message = entry["message"]
                    .as_str()
                    .ok_or("ESLint report omitted a message")?;
                let path = safe_path(root, path).ok_or("Analyzer reported an inaccessible file")?;
                let mut finding = make_finding(
                    provider,
                    entry["ruleId"]
                        .as_str()
                        .unwrap_or("parser")
                        .chars()
                        .take(128)
                        .collect(),
                    message.chars().take(1000).collect(),
                    path,
                    line,
                    if entry["severity"].as_u64() == Some(2) {
                        "error"
                    } else {
                        "warning"
                    },
                );
                finding.column = entry["column"].as_u64();
                finding.end_line = entry["endLine"].as_u64();
                findings.push(finding);
                if findings.len() > MAX_FINDINGS {
                    return Err("Analyzer exceeded the finding limit".to_owned());
                }
            }
            continue;
        };
        let path = safe_path(root, path.ok_or("Analyzer report omitted a file path")?)
            .ok_or("Analyzer reported an inaccessible file")?;
        let mut finding = make_finding(
            provider,
            rule.ok_or("Analyzer report omitted a rule")?
                .chars()
                .take(128)
                .collect(),
            message
                .ok_or("Analyzer report omitted a message")?
                .chars()
                .take(1000)
                .collect(),
            path,
            line.ok_or("Analyzer report omitted a line")?,
            priority,
        );
        finding.column = col;
        finding.end_line = end_line;
        finding.documentation_url = doc_url;
        findings.push(finding);
    }
    Ok(findings)
}
