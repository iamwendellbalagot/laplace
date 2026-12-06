use super::*;

#[test]
fn missing_engine_reports_explicit_reason() {
    let status = engine_capability("trivy", false);
    assert_eq!(status.status, "missing");
    assert!(status.reason.is_some());
}

#[test]
fn scanner_assets_are_confined_to_the_private_runtime_directory() {
    let path = pinned_asset_path(Path::new("/app/data/security"), "opengrep");
    assert!(path.starts_with("/app/data/security/runtime"));
    assert_eq!(
        path.file_name().and_then(|name| name.to_str()),
        Some("opengrep")
    );
}

#[test]
fn opengrep_normalization_omits_source_and_untrusted_fields() {
    let root = Path::new("/private/snapshot");
    let secret = "synthetic-source-secret-7e39";
    let raw = serde_json::json!({
        "errors": [],
        "paths": {"scanned": ["private path"]},
        "results": [{
            "path": "/private/snapshot/src/app.ts",
            "lines": secret,
            "check_id": "laplace.javascript.security.dynamic-eval",
            "start": {"line": 3, "col": 1},
            "extra": {
                "message": "Avoid dynamic evaluation.",
                "severity": "WARNING",
                "lines": secret,
                "metadata": {"category": "security"}
            }
        }]
    });

    let safe = sanitize_opengrep_output(raw, root).unwrap();
    let serialized = serde_json::to_string(&safe).unwrap();

    assert!(serialized.contains("src/app.ts"));
    assert!(!serialized.contains(secret));
    assert!(!serialized.contains("private path"));
}

#[test]
fn trivy_normalization_omits_secret_values_and_source_lines() {
    let root = Path::new("/private/snapshot");
    let secret = "synthetic-token-value-86af";
    let raw = serde_json::json!({
        "SchemaVersion": 2,
        "Trivy": {"Version": "0.76.2", "Secret": secret},
        "Results": [{
            "Target": "/private/snapshot/src/config.ts",
            "Class": "lang-pkgs",
            "Type": "npm",
            "Secrets": [{
                "RuleID": "generic-secret",
                "Severity": "HIGH",
                "Title": "Potential secret",
                "Match": secret,
                "Code": {"Lines": [{"Content": secret}]},
                "StartLine": 4,
                "EndLine": 4
            }]
        }]
    });

    let safe = sanitize_trivy_output(raw, root).unwrap();
    let serialized = serde_json::to_string(&safe).unwrap();

    assert!(serialized.contains("src/config.ts"));
    assert!(!serialized.contains(secret));
    assert!(serialized.contains("generic-secret"));
}

#[test]
fn trivy_empty_success_report_normalizes_to_an_empty_results_list() {
    let raw = serde_json::json!({
        "SchemaVersion": 2,
        "Trivy": {"Version": "0.76.2"},
        "ArtifactType": "filesystem"
    });
    let safe = sanitize_trivy_output(raw, Path::new("/private/snapshot")).unwrap();
    assert_eq!(safe["Results"], serde_json::json!([]));
}

#[test]
fn opengrep_scan_errors_fail_closed_instead_of_being_dropped() {
    let raw = serde_json::json!({
        "errors": [{"message": "synthetic failure"}],
        "results": []
    });
    assert!(sanitize_opengrep_output(raw, Path::new("/private/snapshot")).is_err());
}

#[test]
fn opengrep_nonfatal_parse_warnings_preserve_results_and_strip_raw_spans() {
    let raw = serde_json::json!({
        "errors": [{
            "code": 3,
            "level": "warn",
            "message": "Syntax error with raw source snippet",
            "path": "/private/snapshot/src/App.tsx"
        }],
        "results": [{
            "path": "/private/snapshot/src/unsafe.ts",
            "check_id": "laplace.javascript.dynamic-code-eval",
            "start": {"line": 2, "col": 1},
            "extra": {"message": "Avoid eval"}
        }]
    });
    assert_eq!(opengrep_nonfatal_warning_count(&raw), 1);
    let safe = sanitize_opengrep_output(raw, Path::new("/private/snapshot")).unwrap();
    let serialized = serde_json::to_string(&safe).unwrap();
    assert!(serialized.contains("src/unsafe.ts"));
    assert!(!serialized.contains("raw source snippet"));
}

#[test]
fn original_rules_pack_validates_laplace_header_and_rule_count() {
    let dir = std::env::temp_dir().join(format!("laplace-rules-test-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    let valid = dir.join("rules.yaml");
    fs::write(
        &valid,
        "# Laplace-authored original rules.\nrules:\n  - id: laplace.js.eval\n  - id: laplace.js.fn\n",
    )
    .unwrap();
    assert_eq!(count_original_rules(&valid), 2);

    let third_party = dir.join("third_party.yaml");
    fs::write(&third_party, "rules:\n  - id: external.rule\n").unwrap();
    assert_eq!(count_original_rules(&third_party), 0);

    let _ = fs::remove_dir_all(&dir);
}
