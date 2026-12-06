use super::*;

fn test_dir(label: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "laplace-quality-{label}-{}-{}",
        std::process::id(),
        crypto_operation_id()
    ));
    fs::create_dir_all(&dir).unwrap();
    fs::canonicalize(dir).unwrap()
}

#[test]
fn rejects_report_paths_outside_project() {
    let root = std::env::temp_dir();
    assert!(safe_path(&root, "../secret.py").is_none());
    assert!(safe_path(&root, "/etc/passwd").is_none());
}

#[test]
fn detects_popular_language_extensions() {
    for name in [
        "a.tsx", "a.py", "a.php", "a.java", "a.kt", "a.cs", "a.go", "a.rs", "a.cpp", "a.rb",
        "a.swift", "a.dart",
    ] {
        assert!(language(Path::new(name)).is_some(), "{name}");
    }
}

#[test]
fn ruff_report_rejects_traversal_and_keeps_local_finding() {
    let root = test_dir("fixture");
    fs::write(root.join("sample.py"), "print('test')\n").unwrap();
    let report = format!(
        r#"[{{"filename":"{}","code":"F401","message":"unused import","location":{{"row":1}}}}]"#,
        root.join("sample.py").display()
    );
    let findings = parse_report(&root, "ruff", report.as_bytes()).unwrap();
    assert_eq!(findings.len(), 1);
    assert_eq!(findings[0].path, "sample.py");
    assert!(!findings[0].fingerprint.is_empty());
    let escaped =
        br#"[{"filename":"../escape.py","code":"X","message":"bad","location":{"row":1}}]"#;
    assert!(parse_report(&root, "ruff", escaped).is_err());
    let _ = fs::remove_dir_all(root);
}

#[test]
fn php_and_ruby_reports_preserve_findings_without_source_text() {
    let root = test_dir("adapters");
    fs::write(root.join("a.php"), "<?php\n").unwrap();
    fs::write(root.join("b.rb"), "x = 1\n").unwrap();
    let php = br#"{"files":{"a.php":{"messages":[{"message":"Type mismatch","line":1,"identifier":"type.error"}]}},"errors":[]}"#;
    let ruby = br#"{"files":[{"path":"b.rb","offenses":[{"message":"Unexpected assignment","cop_name":"Lint/Syntax","severity":"error","location":{"start_line":1}}]}]}"#;
    let php_findings = parse_report(&root, "phpstan", php).unwrap();
    assert_eq!(php_findings.len(), 1);
    assert_eq!(php_findings[0].rule, "type.error");
    assert_eq!(php_findings[0].category, "type");
    let ruby_findings = parse_report(&root, "rubocop", ruby).unwrap();
    assert_eq!(ruby_findings.len(), 1);
    assert_eq!(ruby_findings[0].priority, "error");
    let _ = fs::remove_dir_all(root);
}

#[test]
fn pmd_and_swiftlint_reports_reject_processing_errors_and_unsafe_paths() {
    let root = test_dir("pmd");
    fs::write(root.join("Example.java"), "class Example {}\n").unwrap();
    fs::write(root.join("Example.swift"), "let x = 0\n").unwrap();
    let pmd = br#"{"files":[{"filename":"Example.java","violations":[{"rule":"RuleOne","description":"Review this expression","beginline":1,"priority":2}]}],"processingErrors":[],"configurationErrors":[]}"#;
    assert_eq!(
        parse_report(&root, "pmd", pmd).unwrap()[0].priority,
        "error"
    );
    let failed = br#"{"files":[],"processingErrors":[{"filename":"Example.java"}]}"#;
    assert!(parse_report(&root, "pmd", failed).is_err());
    let swift = br#"[{"rule_id":"force_cast","reason":"Avoid forced casts","file":"Example.swift","line":1,"severity":"Warning"}]"#;
    assert_eq!(
        parse_report(&root, "swiftlint", swift).unwrap()[0].path,
        "Example.swift"
    );
    let unsafe_swift =
        br#"[{"rule_id":"force_cast","reason":"Oops","file":"../private.swift","line":1}]"#;
    assert!(parse_report(&root, "swiftlint", unsafe_swift).is_err());
    let _ = fs::remove_dir_all(root);
}

#[test]
fn staticcheck_accepts_newline_delimited_findings() {
    let root = test_dir("go");
    fs::write(root.join("main.go"), "package main\n").unwrap();
    let report = b"{\"code\":\"SA4006\",\"severity\":\"error\",\"location\":{\"file\":\"main.go\",\"line\":1},\"message\":\"Unused value\"}\n";
    let findings = parse_report(&root, "staticcheck", report).unwrap();
    assert_eq!(findings.len(), 1);
    assert_eq!(findings[0].rule, "SA4006");
    let _ = fs::remove_dir_all(root);
}

#[test]
fn comparison_requires_complete_matching_configuration() {
    let original = make_finding(
        "ruff",
        "F401".to_owned(),
        "unused import".to_owned(),
        "a.py".to_owned(),
        1,
        "warning",
    );
    let provider = Provider {
        id: "ruff".to_owned(),
        language: "Python".to_owned(),
        available: true,
        description: String::new(),
        role: "lint".to_owned(),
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
    };
    let previous = QualityRun {
        id: "baseline".to_owned(),
        completed_at: 1,
        status: "completed".to_owned(),
        findings: vec![original],
        providers: vec![provider.clone()],
        warnings: Vec::new(),
        source_digest: "old".to_owned(),
        environment_digest: Some("rules-a".to_owned()),
        compared_to: None,
        resolved_count: 0,
        introduced_count: 0,
        scope: "project".to_owned(),
        changed_files: Vec::new(),
        duration_ms: 10,
        completed_providers: vec!["ruff".to_owned()],
        failed_providers: Vec::new(),
        baseline_eligible: true,
    };
    let mut next = QualityRun {
        id: "candidate".to_owned(),
        completed_at: 2,
        status: "completed".to_owned(),
        findings: Vec::new(),
        providers: vec![provider],
        warnings: Vec::new(),
        source_digest: "new".to_owned(),
        environment_digest: Some("rules-b".to_owned()),
        compared_to: None,
        resolved_count: 0,
        introduced_count: 0,
        scope: "project".to_owned(),
        changed_files: Vec::new(),
        duration_ms: 10,
        completed_providers: vec!["ruff".to_owned()],
        failed_providers: Vec::new(),
        baseline_eligible: true,
    };
    compare_runs(&mut next, &previous);
    assert_eq!(next.resolved_count, 0);
    assert!(next.compared_to.is_none());
    next.environment_digest = previous.environment_digest.clone();
    compare_runs(&mut next, &previous);
    assert_eq!(next.resolved_count, 1);
    assert_eq!(next.compared_to.as_deref(), Some("baseline"));
    next.status = "partial".to_owned();
    next.baseline_eligible = false;
    next.failed_providers = vec!["ruff".to_owned()];
    next.compared_to = None;
    next.resolved_count = 0;
    compare_runs(&mut next, &previous);
    assert_eq!(next.resolved_count, 0);
}

#[test]
fn comparison_matches_shifted_lines_without_double_counting() {
    let finding = make_finding(
        "ruff",
        "F401".to_owned(),
        "unused import".to_owned(),
        "a.py".to_owned(),
        1,
        "warning",
    );
    let provider = Provider {
        id: "ruff".to_owned(),
        language: "Python".to_owned(),
        available: true,
        description: String::new(),
        role: "lint".to_owned(),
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
    };
    let previous = QualityRun {
        id: "a".to_owned(),
        completed_at: 1,
        status: "completed".to_owned(),
        findings: vec![
            Finding {
                line: 2,
                ..finding.clone()
            },
            finding.clone(),
        ],
        providers: vec![provider.clone()],
        warnings: Vec::new(),
        source_digest: "old".to_owned(),
        environment_digest: Some("same".to_owned()),
        compared_to: None,
        resolved_count: 0,
        introduced_count: 0,
        scope: "project".to_owned(),
        changed_files: Vec::new(),
        duration_ms: 10,
        completed_providers: vec!["ruff".to_owned()],
        failed_providers: Vec::new(),
        baseline_eligible: true,
    };
    let mut candidate = QualityRun {
        id: "b".to_owned(),
        completed_at: 2,
        status: "completed".to_owned(),
        findings: vec![Finding { line: 5, ..finding }],
        providers: vec![provider],
        warnings: Vec::new(),
        source_digest: "new".to_owned(),
        environment_digest: Some("same".to_owned()),
        compared_to: None,
        resolved_count: 0,
        introduced_count: 0,
        scope: "project".to_owned(),
        changed_files: Vec::new(),
        duration_ms: 10,
        completed_providers: vec!["ruff".to_owned()],
        failed_providers: Vec::new(),
        baseline_eligible: true,
    };
    compare_runs(&mut candidate, &previous);
    assert_eq!(candidate.resolved_count, 1);
    assert_eq!(candidate.introduced_count, 0);
    assert_eq!(candidate.findings[0].change.as_deref(), Some("existing"));
}

#[test]
fn sarif_import_keeps_local_issues_but_rejects_remote_locations() {
    let root = test_dir("sarif");
    fs::write(root.join("src.rs"), "fn main() {}\n").unwrap();
    let report = br#"{"version":"2.1.0","runs":[{"tool":{"driver":{"name":"Clippy"}},"invocations":[{"executionSuccessful":true}],"results":[{"ruleId":"clippy::needless_return","level":"warning","message":{"text":"Needless return"},"locations":[{"physicalLocation":{"artifactLocation":{"uri":"src.rs"},"region":{"startLine":1}}}]}]}]}"#;
    let (findings, providers) = parse_sarif(&root, report).unwrap();
    assert_eq!(findings[0].rule, "clippy::needless_return");
    assert_eq!(providers[0].id, "Clippy");
    let unsafe_report = br#"{"version":"2.1.0","runs":[{"tool":{"driver":{"name":"Tool"}},"results":[{"message":{"text":"outside"},"locations":[{"physicalLocation":{"artifactLocation":{"uri":"https://host/file.rs"},"region":{"startLine":1}}}]}]}]}"#;
    assert!(parse_sarif(&root, unsafe_report).is_err());
    let failed_tool = br#"{"version":"2.1.0","runs":[{"tool":{"driver":{"name":"Tool"}},"invocations":[{"executionSuccessful":false}],"results":[]}]}"#;
    assert!(parse_sarif(&root, failed_tool).is_err());
    let _ = fs::remove_dir_all(root);
}

#[test]
fn dart_machine_report_is_bounded_and_rejects_non_diagnostics() {
    let root = test_dir("dart");
    fs::write(root.join("main.dart"), "void main() {}\n").unwrap();
    let machine =
        b"ERROR|COMPILE_TIME_ERROR|UNDEFINED_IDENTIFIER|main.dart|1|1|4|Undefined name 'value'.\n";
    let findings = parse_report(&root, "dart", machine).unwrap();
    assert_eq!(findings[0].rule, "UNDEFINED_IDENTIFIER");
    assert_eq!(findings[0].priority, "error");
    assert_eq!(findings[0].category, "type");
    assert!(parse_report(&root, "dart", b"No issues found!\n").is_err());
    let _ = fs::remove_dir_all(root);
}

#[test]
fn cargo_clippy_parses_primary_local_diagnostics_and_skips_notes() {
    let root = test_dir("cargo");
    fs::write(root.join("lib.rs"), "pub fn f() {}\n").unwrap();
    let output = b"{\"reason\":\"compiler-message\",\"message\":{\"code\":{\"code\":\"clippy::dead_code\"},\"level\":\"warning\",\"message\":\"function is never used\",\"spans\":[{\"file_name\":\"lib.rs\",\"line_start\":1,\"line_end\":1,\"column_start\":8,\"is_primary\":true}]}}\n{\"reason\":\"build-finished\",\"success\":true}\n";
    let findings = parse_report(&root, "cargo", output).unwrap();
    assert_eq!(findings.len(), 1);
    assert_eq!(findings[0].rule, "clippy::dead_code");
    assert_eq!(findings[0].column, Some(8));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn cppcheck_and_jscpd_parsers_validate_paths_and_capture_duplicates() {
    let root = test_dir("cpp-dup");
    fs::write(root.join("main.cpp"), "int main() { return 0; }\n").unwrap();
    fs::write(root.join("a.ts"), "export const a = 1;\n").unwrap();
    fs::write(root.join("b.ts"), "export const b = 1;\n").unwrap();

    let xml = br#"<?xml version="1.0" encoding="UTF-8"?><results version="2"><errors><error id="nullPointer" severity="error" msg="Null pointer dereference"><location file="main.cpp" line="1" column="5"/></error></errors></results>"#;
    let cpp = parse_report(&root, "cppcheck", xml).unwrap();
    assert_eq!(cpp.len(), 1);
    assert_eq!(cpp[0].priority, "error");
    assert_eq!(cpp[0].column, Some(5));
    assert!(parse_report(&root, "cppcheck", b"<!DOCTYPE foo><results/>").is_err());

    let jscpd = br#"{"duplicates":[{"lines":12,"firstFile":{"name":"a.ts","startLoc":{"line":1},"endLoc":{"line":12}},"secondFile":{"name":"b.ts","startLoc":{"line":4}}}]}"#;
    let dups = parse_report(&root, "jscpd", jscpd).unwrap();
    assert_eq!(dups.len(), 1);
    assert_eq!(dups[0].category, "duplication");
    assert_eq!(dups[0].related_locations.len(), 1);
    assert_eq!(dups[0].related_locations[0].path, "b.ts");
    assert_eq!(dups[0].related_locations[0].line, 4);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn biome_report_maps_diagnostics_and_line_numbers() {
    let root = test_dir("biome");
    fs::write(root.join("app.ts"), "const x = 1;\nconst y = x;\n").unwrap();
    let v1_json = br#"{"diagnostics":[{"category":"lint/correctness/noUnusedVariables","severity":"error","description":"This variable is unused.","location":{"path":{"file":"app.ts"},"span":[13,14]}}]}"#;
    let v1_findings = parse_report(&root, "biome", v1_json).unwrap();
    assert_eq!(v1_findings.len(), 1);
    assert_eq!(v1_findings[0].line, 2);
    assert_eq!(v1_findings[0].priority, "error");

    let v2_json = br#"{"diagnostics":[{"category":"lint/correctness/noUnusedVariables","severity":"warning","message":"This variable is unused.","location":{"path":"app.ts","start":{"line":2,"column":7},"end":{"line":2,"column":8}}},{"severity":"information","message":"ignored info","location":{"path":"app.ts"}}]}"#;
    let v2_findings = parse_report(&root, "biome", v2_json).unwrap();
    assert_eq!(v2_findings.len(), 1);
    assert_eq!(v2_findings[0].line, 2);
    assert_eq!(v2_findings[0].column, Some(7));
    assert_eq!(v2_findings[0].end_line, Some(2));
    assert_eq!(v2_findings[0].priority, "warning");
    let _ = fs::remove_dir_all(root);
}

#[test]
fn tsc_parser_and_solution_tsconfig_work_without_bin_symlinks() {
    let root = test_dir("tsc");
    fs::create_dir_all(root.join("src")).unwrap();
    fs::create_dir_all(root.join("node_modules/typescript/bin")).unwrap();
    fs::write(root.join("src/app.ts"), "const x: number = 'bad';\n").unwrap();
    fs::write(
        root.join("node_modules/typescript/bin/tsc"),
        "#!/usr/bin/env node\n",
    )
    .unwrap();
    fs::write(
        root.join("tsconfig.json"),
        r#"{"files":[],"references":[{"path":"./tsconfig.app.json"}]}"#,
    )
    .unwrap();
    fs::write(root.join("tsconfig.app.json"), "{}").unwrap();

    let targets = tsconfig_targets(&root);
    assert_eq!(targets, vec![Some("tsconfig.app.json".to_owned())]);

    let caps = capabilities(&root);
    let tsc = caps.providers.iter().find(|p| p.id == "tsc").unwrap();
    assert!(tsc.available);

    let diag =
        b"src/app.ts(1,7): error TS2322: Type 'string' is not assignable to type 'number'.\n";
    let findings = parse_report(&root, "tsc", diag).unwrap();
    assert_eq!(findings.len(), 1);
    assert_eq!(findings[0].rule, "TS2322");
    assert_eq!(findings[0].category, "type");
    assert_eq!(findings[0].column, Some(7));
    let _ = fs::remove_dir_all(root);
}

#[tokio::test]
async fn baseline_query_matches_migrated_schema_and_picks_latest_completed() {
    let dir = test_dir("db");
    let db_path = dir.join("laplace.sqlite3");
    let options = SqliteConnectOptions::new()
        .filename(&db_path)
        .create_if_missing(true)
        .foreign_keys(true);
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await
        .unwrap();
    MIGRATOR.run(&pool).await.unwrap();

    let make_run = |id: &str, status: &str, completed_at: i64| QualityRun {
        id: id.to_owned(),
        completed_at,
        status: status.to_owned(),
        findings: Vec::new(),
        providers: Vec::new(),
        warnings: Vec::new(),
        source_digest: "d".to_owned(),
        environment_digest: None,
        compared_to: None,
        resolved_count: 0,
        introduced_count: 0,
        scope: "project".to_owned(),
        changed_files: Vec::new(),
        duration_ms: 1,
        completed_providers: Vec::new(),
        failed_providers: Vec::new(),
        baseline_eligible: false,
    };

    persist_run(&pool, &dir, &make_run("r-old", "completed", 10), "op1")
        .await
        .unwrap();
    persist_run(&pool, &dir, &make_run("r-partial", "partial", 20), "op2")
        .await
        .unwrap();
    let mut role_partial = make_run("r-tsc", "partial", 30);
    role_partial.completed_providers = vec!["tsc".to_owned()];
    role_partial.baseline_eligible = true;
    persist_run(&pool, &dir, &role_partial, "op3")
        .await
        .unwrap();
    let mut changes_run = make_run("r-chg", "completed", 40);
    changes_run.scope = "changes".to_owned();
    changes_run.completed_providers = vec!["tsc".to_owned()];
    changes_run.baseline_eligible = true;
    persist_run(&pool, &dir, &changes_run, "op4").await.unwrap();

    let baseline = load_latest_completed_baseline(&pool, &dir, "op5")
        .await
        .unwrap()
        .unwrap();
    assert_eq!(baseline.id, "r-tsc");

    pool.close().await;
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn changes_comparison_does_not_mark_untouched_files_resolved() {
    let provider = Provider {
        id: "tsc".to_owned(),
        language: "JavaScript / TypeScript".to_owned(),
        available: true,
        description: String::new(),
        role: "type".to_owned(),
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
    };
    let untouched = make_finding(
        "tsc",
        "TS2322".to_owned(),
        "old bug".to_owned(),
        "untouched.ts".to_owned(),
        4,
        "error",
    );
    let touched = make_finding(
        "tsc",
        "TS2322".to_owned(),
        "fixed bug".to_owned(),
        "edited.ts".to_owned(),
        9,
        "error",
    );
    let previous = QualityRun {
        id: "base".to_owned(),
        completed_at: 1,
        status: "partial".to_owned(),
        findings: vec![untouched, touched],
        providers: vec![provider.clone()],
        warnings: vec!["Partial coverage".to_owned()],
        source_digest: "a".to_owned(),
        environment_digest: Some("env".to_owned()),
        compared_to: None,
        resolved_count: 0,
        introduced_count: 0,
        scope: "project".to_owned(),
        changed_files: Vec::new(),
        duration_ms: 10,
        completed_providers: vec!["tsc".to_owned()],
        failed_providers: Vec::new(),
        baseline_eligible: true,
    };
    let new_issue = make_finding(
        "tsc",
        "TS2345".to_owned(),
        "new arg err".to_owned(),
        "edited.ts".to_owned(),
        12,
        "error",
    );
    let mut candidate = QualityRun {
        id: "cand".to_owned(),
        completed_at: 2,
        status: "partial".to_owned(),
        findings: vec![new_issue],
        providers: vec![provider],
        warnings: vec!["Partial coverage".to_owned()],
        source_digest: "b".to_owned(),
        environment_digest: Some("env".to_owned()),
        compared_to: None,
        resolved_count: 0,
        introduced_count: 0,
        scope: "changes".to_owned(),
        changed_files: vec!["edited.ts".to_owned()],
        duration_ms: 10,
        completed_providers: vec!["tsc".to_owned()],
        failed_providers: Vec::new(),
        baseline_eligible: true,
    };
    compare_runs(&mut candidate, &previous);
    assert_eq!(candidate.resolved_count, 1);
    assert_eq!(candidate.introduced_count, 1);
    assert_eq!(candidate.findings[0].change.as_deref(), Some("introduced"));
}

#[test]
fn provider_targets_subproject_roots_and_extracts_stderr_hint() {
    let root = test_dir("subroots");
    fs::create_dir_all(root.join("apps/web")).unwrap();
    fs::write(root.join("apps/web/tsconfig.json"), "{}").unwrap();
    let targets = provider_target_roots(&root, &["apps/web".to_owned()], "tsc");
    assert_eq!(targets, vec![root.join("apps/web")]);
    assert_eq!(
        concise_stderr_hint(b"\n   error: invalid biome.json line 2\nmore details"),
        Some("error: invalid biome.json line 2".to_owned())
    );
    let _ = fs::remove_dir_all(root);
}

#[test]
fn autofix_rejects_unsupported_providers_and_traversal_paths() {
    let root = test_dir("autofix-guards");
    fs::write(root.join("app.ts"), "const x = 1;\n").unwrap();
    let bad_provider =
        run_safe_autofix_blocking(&root, None, &["tsc".to_owned()], &["app.ts".to_owned()]);
    assert!(bad_provider.is_err());

    let bad_path = run_safe_autofix_blocking(
        &root,
        None,
        &["biome".to_owned()],
        &["../secret.ts".to_owned()],
    );
    assert!(bad_path.is_err());
    let _ = fs::remove_dir_all(root);
}

#[test]
fn autofix_executes_safe_stub_and_tracks_modified_files() {
    let root = test_dir("autofix-exec");
    fs::create_dir_all(root.join("bin")).unwrap();
    fs::write(root.join("dirty.py"), "import os\nx = 1\n").unwrap();
    let stub = root.join("bin").join("ruff");
    fs::write(&stub, "#!/bin/sh\necho 'fixed' > dirty.py\nexit 1\n").unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&stub, fs::Permissions::from_mode(0o700)).unwrap();
    }
    let result =
        run_safe_autofix_blocking(&root, None, &["ruff".to_owned()], &["dirty.py".to_owned()])
            .unwrap();
    assert_eq!(result.providers_run, vec!["ruff".to_owned()]);
    assert_eq!(result.modified_files, vec!["dirty.py".to_owned()]);
    assert_eq!(
        fs::read_to_string(root.join("dirty.py")).unwrap(),
        "fixed\n"
    );
    let _ = fs::remove_dir_all(root);
}

#[test]
fn version_pinning_and_full_catalog_discovery_work() {
    assert_eq!(
        extract_semver_token("Biome version 2.6.9"),
        Some("2.6.9".to_owned())
    );
    assert_eq!(
        extract_semver_token("staticcheck 2025.1.1 (0.6.1)"),
        Some("2025.1.1".to_owned())
    );
    assert!(is_version_compatible("biome", "2.6.9"));
    assert!(!is_version_compatible("biome", "3.0.0"));
    assert!(is_version_compatible("eslint", "9.22.0"));
    assert!(!is_version_compatible("eslint", "10.0.0"));

    let root = test_dir("pinned-catalog");
    fs::create_dir_all(root.join("node_modules/@biomejs/biome")).unwrap();
    fs::create_dir_all(root.join("node_modules/.bin")).unwrap();
    fs::write(root.join("index.ts"), "export const ok = 1;\n").unwrap();
    fs::write(
        root.join("node_modules/@biomejs/biome/package.json"),
        r#"{"name":"@biomejs/biome","version":"3.0.0"}"#,
    )
    .unwrap();
    fs::write(root.join("node_modules/.bin/biome"), "#!/bin/sh\n").unwrap();

    let caps = capabilities(&root);
    assert_eq!(caps.catalog.len(), provider_catalog().len());
    let biome = caps.providers.iter().find(|p| p.id == "biome").unwrap();
    assert_eq!(biome.installed_version.as_deref(), Some("3.0.0"));
    assert_eq!(biome.version_compatible, Some(false));
    assert_eq!(biome.tested_version.as_deref(), Some("2.x"));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn knip_report_maps_unused_files_exports_dependencies_and_rejects_traversal() {
    let root = test_dir("knip-parse");
    fs::create_dir_all(root.join("src")).unwrap();
    fs::write(root.join("src/unused.ts"), "export const dead = 1;\n").unwrap();
    fs::write(root.join("src/api.ts"), "export const unusedHelper = 2;\n").unwrap();
    fs::write(root.join("package.json"), "{}\n").unwrap();

    let report = br#"{
        "files": ["src/unused.ts"],
        "issues": [
            {
                "file": "src/api.ts",
                "exports": [{"name": "unusedHelper", "line": 1, "col": 14}],
                "unlisted": [{"name": "zod", "line": 3, "col": 1}]
            },
            {
                "file": "package.json",
                "dependencies": [{"name": "lodash", "line": 5, "col": 5}]
            }
        ]
    }"#;
    let findings = parse_knip_json(&root, report).unwrap();
    assert_eq!(findings.len(), 4);
    assert_eq!(findings[0].rule, "knip/unused-file");
    assert_eq!(findings[0].category, "maintainability");
    assert_eq!(findings[1].rule, "knip/unused-export");
    assert_eq!(findings[2].rule, "knip/unlisted-dependency");
    assert_eq!(findings[3].rule, "knip/unused-dependency");

    let bad_report = br#"{"files": ["../escape.ts"], "issues": []}"#;
    assert!(parse_knip_json(&root, bad_report).is_err());
    let _ = fs::remove_dir_all(root);
}
