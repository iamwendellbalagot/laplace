use super::*;

use crate::capabilities::{atomic_write, is_symlink, pi_agent_dir};
use std::collections::HashSet;

const PROVIDER_APIS: [&str; 4] = [
    "openai-completions",
    "openai-responses",
    "anthropic-messages",
    "google-generative-ai",
];
const MODELS_SCHEMA: &str = "https://pi.dev/schemas/models.schema.json";
const DEFAULT_CONTEXT_WINDOW: u64 = 128_000;
const DEFAULT_MAX_TOKENS: u64 = 16_384;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CustomProviderModel {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context_window: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_tokens: Option<u64>,
    /// Input kinds from models.json ("text", "image"). Absent means text only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CustomProviderConfig {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub base_url: String,
    pub api: String,
    /// "stored" (key in auth.json), "env" ($NAME), "command" (!cmd), or "literal" (read-only, legacy).
    pub auth_mode: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub api_key_ref: Option<String>,
    /// Write-only: a raw key for auth.json. Never returned to the UI.
    #[serde(default, skip_serializing)]
    pub api_key: Option<String>,
    #[serde(default)]
    pub has_stored_key: bool,
    #[serde(default)]
    pub models: Vec<CustomProviderModel>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomProvidersSnapshot {
    pub path: String,
    pub providers: Vec<CustomProviderConfig>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomProviderUpsertRequest {
    schema_version: u16,
    operation_id: String,
    provider: CustomProviderConfig,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomProviderRemoveRequest {
    schema_version: u16,
    operation_id: String,
    id: String,
}

#[tauri::command]
pub(crate) async fn list_custom_providers() -> Result<CustomProvidersSnapshot, IpcError> {
    let operation_id = crypto_operation_id();
    let path = models_path();
    let doc = read_models_doc(&path)
        .map_err(|message| terminal_error("invalid_models_config", &message, &operation_id))?;
    Ok(snapshot_from_doc(&path, &doc, &stored_key_ids()))
}

#[tauri::command]
pub(crate) async fn upsert_custom_provider(
    request: CustomProviderUpsertRequest,
) -> Result<CustomProvidersSnapshot, IpcError> {
    if !request_is_valid(request.schema_version, &request.operation_id) {
        return Err(terminal_error(
            "invalid_provider_request",
            "Provider request is invalid.",
            &request.operation_id,
        ));
    }
    let mut provider = request.provider;
    normalize_provider(&mut provider);
    validate_provider(&provider)
        .map_err(|message| terminal_error("invalid_provider", &message, &request.operation_id))?;
    if let Some(key) = provider.api_key.as_deref() {
        store_api_key(&request.operation_id, &provider.id, key)?;
    }
    mutate_models_file(&request.operation_id, |doc| {
        upsert_provider_doc(doc, &provider)?;
        Ok(true)
    })
}

#[tauri::command]
pub(crate) async fn remove_custom_provider(
    request: CustomProviderRemoveRequest,
) -> Result<CustomProvidersSnapshot, IpcError> {
    if !request_is_valid(request.schema_version, &request.operation_id) {
        return Err(terminal_error(
            "invalid_provider_request",
            "Provider request is invalid.",
            &request.operation_id,
        ));
    }
    let id = request.id.trim().to_owned();
    if !valid_provider_id(&id) {
        return Err(terminal_error(
            "invalid_provider",
            "Provider ID is invalid.",
            &request.operation_id,
        ));
    }
    let snapshot = mutate_models_file(&request.operation_id, |doc| {
        Ok(remove_provider_doc(doc, &id))
    })?;
    remove_stored_key(&request.operation_id, &id)?;
    Ok(snapshot)
}

fn request_is_valid(schema_version: u16, operation_id: &str) -> bool {
    schema_version == IPC_SCHEMA_VERSION && validate_operation_id(operation_id)
}

fn models_path() -> PathBuf {
    pi_agent_dir().join("models.json")
}

fn read_models_doc(path: &Path) -> Result<serde_json::Value, String> {
    match fs::read_to_string(path) {
        Ok(raw) => {
            let doc: serde_json::Value =
                serde_json::from_str(raw.trim_start_matches('\u{feff}'))
                    .map_err(|_| format!("{} is not valid JSON; fix it first.", path.display()))?;
            if !doc.is_object() {
                return Err(format!("{} must contain a JSON object.", path.display()));
            }
            Ok(doc)
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(serde_json::json!({
            "$schema": MODELS_SCHEMA,
            "providers": {},
        })),
        Err(_) => Err(format!("Could not read {}.", path.display())),
    }
}

fn mutate_models_file(
    operation_id: &str,
    mutate: impl FnOnce(&mut serde_json::Value) -> Result<bool, String>,
) -> Result<CustomProvidersSnapshot, IpcError> {
    let path = models_path();
    let fail = |message: String| terminal_error("invalid_models_config", &message, operation_id);
    if is_symlink(&path) {
        return Err(fail(
            "Refusing to edit a symbolic-linked models.json.".to_owned(),
        ));
    }
    let mut doc = read_models_doc(&path).map_err(fail)?;
    if mutate(&mut doc).map_err(fail)? {
        let mut bytes = serde_json::to_vec_pretty(&doc)
            .map_err(|_| fail("Could not serialize models.json.".to_owned()))?;
        bytes.push(b'\n');
        atomic_write(&path, &bytes, true).map_err(fail)?;
    }
    Ok(snapshot_from_doc(&path, &doc, &stored_key_ids()))
}

fn auth_path() -> PathBuf {
    pi_agent_dir().join("auth.json")
}

fn read_auth_doc(path: &Path) -> Result<serde_json::Value, String> {
    match fs::read_to_string(path) {
        Ok(raw) => {
            let doc: serde_json::Value =
                serde_json::from_str(raw.trim_start_matches('\u{feff}'))
                    .map_err(|_| format!("{} is not valid JSON; fix it first.", path.display()))?;
            if !doc.is_object() {
                return Err(format!("{} must contain a JSON object.", path.display()));
            }
            Ok(doc)
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(serde_json::json!({})),
        Err(_) => Err(format!("Could not read {}.", path.display())),
    }
}

fn stored_key_ids() -> HashSet<String> {
    let doc = read_auth_doc(&auth_path()).unwrap_or_else(|_| serde_json::json!({}));
    doc.as_object()
        .map(|entries| {
            entries
                .iter()
                .filter(|(_, value)| {
                    value.get("type").and_then(serde_json::Value::as_str) == Some("api_key")
                })
                .map(|(id, _)| id.clone())
                .collect()
        })
        .unwrap_or_default()
}

fn upsert_auth_doc(doc: &mut serde_json::Value, id: &str, key: &str) -> Result<(), String> {
    doc.as_object_mut()
        .ok_or("auth.json must contain a JSON object.")?
        .insert(
            id.to_owned(),
            serde_json::json!({ "type": "api_key", "key": key }),
        );
    Ok(())
}

fn remove_auth_doc(doc: &mut serde_json::Value, id: &str) -> bool {
    let Some(entries) = doc.as_object_mut() else {
        return false;
    };
    let is_api_key = entries
        .get(id)
        .and_then(|value| value.get("type"))
        .and_then(serde_json::Value::as_str)
        == Some("api_key");
    is_api_key && entries.remove(id).is_some()
}

fn store_api_key(operation_id: &str, provider_id: &str, key: &str) -> Result<(), IpcError> {
    let fail = |message: String| terminal_error("invalid_auth_store", &message, operation_id);
    let path = auth_path();
    if is_symlink(&path) {
        return Err(fail(
            "Refusing to edit a symbolic-linked auth.json.".to_owned(),
        ));
    }
    let mut doc = read_auth_doc(&path).map_err(fail)?;
    upsert_auth_doc(&mut doc, provider_id, key).map_err(fail)?;
    let mut bytes = serde_json::to_vec_pretty(&doc)
        .map_err(|_| fail("Could not serialize auth.json.".to_owned()))?;
    bytes.push(b'\n');
    atomic_write(&path, &bytes, true).map_err(fail)
}

fn remove_stored_key(operation_id: &str, provider_id: &str) -> Result<(), IpcError> {
    let fail = |message: String| terminal_error("invalid_auth_store", &message, operation_id);
    let path = auth_path();
    if is_symlink(&path) || !path.exists() {
        return Ok(());
    }
    let mut doc = read_auth_doc(&path).map_err(fail)?;
    if !remove_auth_doc(&mut doc, provider_id) {
        return Ok(());
    }
    let mut bytes = serde_json::to_vec_pretty(&doc)
        .map_err(|_| fail("Could not serialize auth.json.".to_owned()))?;
    bytes.push(b'\n');
    atomic_write(&path, &bytes, true).map_err(fail)
}

fn snapshot_from_doc(
    path: &Path,
    doc: &serde_json::Value,
    stored: &HashSet<String>,
) -> CustomProvidersSnapshot {
    let providers: Vec<CustomProviderConfig> = doc
        .get("providers")
        .and_then(serde_json::Value::as_object)
        .map(|map| {
            map.iter()
                .map(|(id, value)| {
                    let mut provider = provider_from_json(id, value);
                    provider.has_stored_key = stored.contains(id);
                    provider
                })
                .collect()
        })
        .unwrap_or_default();
    CustomProvidersSnapshot {
        path: path.to_string_lossy().into_owned(),
        providers,
    }
}

fn provider_from_json(id: &str, value: &serde_json::Value) -> CustomProviderConfig {
    let text = |key: &str| {
        value
            .get(key)
            .and_then(serde_json::Value::as_str)
            .map(str::to_owned)
    };
    let api_key = text("apiKey");
    let (auth_mode, api_key_ref) = match api_key {
        None => ("stored", None),
        Some(key) if key.starts_with('!') => ("command", Some(key)),
        Some(key) if is_env_ref(&key) => ("env", Some(key)),
        Some(_) => ("literal", None),
    };
    let models: Vec<CustomProviderModel> = value
        .get("models")
        .and_then(serde_json::Value::as_array)
        .map(|items| items.iter().filter_map(model_from_json).collect())
        .unwrap_or_default();
    CustomProviderConfig {
        id: id.to_owned(),
        name: text("name"),
        base_url: text("baseUrl").unwrap_or_default(),
        api: text("api").unwrap_or_default(),
        auth_mode: auth_mode.to_owned(),
        api_key_ref,
        api_key: None,
        has_stored_key: false,
        models,
    }
}

fn model_from_json(value: &serde_json::Value) -> Option<CustomProviderModel> {
    Some(CustomProviderModel {
        id: value.get("id")?.as_str()?.to_owned(),
        name: value
            .get("name")
            .and_then(serde_json::Value::as_str)
            .map(str::to_owned),
        context_window: value
            .get("contextWindow")
            .and_then(serde_json::Value::as_u64),
        max_tokens: value.get("maxTokens").and_then(serde_json::Value::as_u64),
        input: value
            .get("input")
            .and_then(serde_json::Value::as_array)
            .map(|items| {
                items
                    .iter()
                    .filter_map(|item| item.as_str().map(str::to_owned))
                    .collect()
            }),
    })
}

fn normalize_provider(provider: &mut CustomProviderConfig) {
    provider.id = provider.id.trim().to_owned();
    provider.name = provider
        .name
        .take()
        .map(|name| name.trim().to_owned())
        .filter(|name| !name.is_empty());
    provider.base_url = provider.base_url.trim().to_owned();
    provider.api = provider.api.trim().to_owned();
    provider.api_key_ref = provider
        .api_key_ref
        .take()
        .map(|key| key.trim().to_owned())
        .filter(|key| !key.is_empty());
    provider.api_key = provider
        .api_key
        .take()
        .map(|key| key.trim().to_owned())
        .filter(|key| !key.is_empty());
    for model in &mut provider.models {
        model.id = model.id.trim().to_owned();
        model.name = model
            .name
            .take()
            .map(|name| name.trim().to_owned())
            .filter(|name| !name.is_empty());
    }
}

fn valid_provider_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
}

fn is_env_ref(value: &str) -> bool {
    value.strip_prefix('$').is_some_and(|name| {
        let mut chars = name.chars();
        chars
            .next()
            .is_some_and(|c| c.is_ascii_alphabetic() || c == '_')
            && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
    })
}

fn validate_base_url(value: &str) -> Result<(), String> {
    let url = tauri::Url::parse(value).map_err(|_| "Base URL must be a valid URL.".to_owned())?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return Err("Base URL must be an http:// or https:// URL.".to_owned());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("Base URL must not embed credentials; use auth instead.".to_owned());
    }
    Ok(())
}

fn validate_provider(provider: &CustomProviderConfig) -> Result<(), String> {
    if !valid_provider_id(&provider.id) {
        return Err("Provider ID must be 1-64 letters, digits, '-' or '_'.".to_owned());
    }
    if provider.name.as_deref().is_some_and(|name| name.len() > 80) {
        return Err("Display name must be 80 characters or fewer.".to_owned());
    }
    validate_base_url(&provider.base_url)?;
    if !PROVIDER_APIS.contains(&provider.api.as_str()) {
        return Err("Unsupported API protocol.".to_owned());
    }
    let key_ref = provider.api_key_ref.as_deref();
    match provider.auth_mode.as_str() {
        "stored" => {}
        "env" if key_ref.is_some_and(is_env_ref) => {}
        "env" => return Err("Env var auth needs a $NAME reference.".to_owned()),
        "command"
            if key_ref
                .is_some_and(|cmd| cmd.strip_prefix('!').is_some_and(|c| !c.trim().is_empty())) => {
        }
        "command" => return Err("Command auth needs a !command reference.".to_owned()),
        _ => return Err("Unsupported authentication mode.".to_owned()),
    }
    if let Some(key) = provider.api_key.as_deref() {
        if provider.auth_mode != "stored" {
            return Err("An API key can only be saved with stored auth.".to_owned());
        }
        if key.len() > 4096 || key.starts_with('$') || key.starts_with('!') {
            return Err(
                "API key must be the raw key (no leading $ or !, 4096 characters or fewer)."
                    .to_owned(),
            );
        }
    }
    if provider.models.is_empty() {
        return Err("Add at least one model.".to_owned());
    }
    let mut seen = HashSet::new();
    for model in &provider.models {
        if model.id.is_empty() || model.id.len() > 200 {
            return Err("Each model needs an ID of up to 200 characters.".to_owned());
        }
        if !seen.insert(model.id.as_str()) {
            return Err(format!(
                "Model ID \"{}\" is listed more than once.",
                model.id
            ));
        }
        if model.context_window == Some(0) || model.max_tokens == Some(0) {
            return Err("Context window and max tokens must be positive numbers.".to_owned());
        }
        if let Some(input) = &model.input {
            if input.is_empty()
                || !input.iter().all(|kind| kind == "text" || kind == "image")
                || !input.iter().any(|kind| kind == "text")
            {
                return Err("Model input must include text and may add image.".to_owned());
            }
        }
    }
    Ok(())
}

fn upsert_provider_doc(
    doc: &mut serde_json::Value,
    provider: &CustomProviderConfig,
) -> Result<(), String> {
    let providers = doc
        .as_object_mut()
        .ok_or("models.json must contain a JSON object.")?
        .entry("providers")
        .or_insert_with(|| serde_json::json!({}))
        .as_object_mut()
        .ok_or("\"providers\" must be an object.")?;
    let entry = providers
        .entry(provider.id.clone())
        .or_insert_with(|| serde_json::json!({}))
        .as_object_mut()
        .ok_or("Existing provider entry must be an object.")?;

    match &provider.name {
        Some(name) => entry.insert("name".to_owned(), serde_json::json!(name)),
        None => entry.remove("name"),
    };
    entry.insert("baseUrl".to_owned(), serde_json::json!(provider.base_url));
    entry.insert("api".to_owned(), serde_json::json!(provider.api));
    match provider.api_key_ref.as_deref() {
        Some(key_ref) if provider.auth_mode != "stored" => {
            entry.insert("apiKey".to_owned(), serde_json::json!(key_ref));
        }
        _ => {
            entry.remove("apiKey");
        }
    }

    let previous = entry
        .get("models")
        .and_then(serde_json::Value::as_array)
        .cloned()
        .unwrap_or_default();
    let models = provider
        .models
        .iter()
        .map(|model| {
            // Keep hand-written fields (e.g. reasoning, input) on models that already exist.
            let mut item = previous
                .iter()
                .find(|old| {
                    old.get("id").and_then(serde_json::Value::as_str) == Some(model.id.as_str())
                })
                .and_then(serde_json::Value::as_object)
                .cloned()
                .unwrap_or_default();
            item.insert("id".to_owned(), serde_json::json!(model.id));
            match &model.name {
                Some(name) => item.insert("name".to_owned(), serde_json::json!(name)),
                None => item.remove("name"),
            };
            item.insert(
                "contextWindow".to_owned(),
                serde_json::json!(model.context_window.unwrap_or(DEFAULT_CONTEXT_WINDOW)),
            );
            item.insert(
                "maxTokens".to_owned(),
                serde_json::json!(model.max_tokens.unwrap_or(DEFAULT_MAX_TOKENS)),
            );
            if let Some(input) = &model.input {
                item.insert("input".to_owned(), serde_json::json!(input));
            }
            serde_json::Value::Object(item)
        })
        .collect();
    entry.insert("models".to_owned(), serde_json::Value::Array(models));
    Ok(())
}

fn remove_provider_doc(doc: &mut serde_json::Value, id: &str) -> bool {
    doc.get_mut("providers")
        .and_then(serde_json::Value::as_object_mut)
        .is_some_and(|providers| providers.remove(id).is_some())
}

#[cfg(test)]
mod custom_providers_tests {
    use super::*;

    fn sample_provider(auth_mode: &str, api_key_ref: Option<&str>) -> CustomProviderConfig {
        CustomProviderConfig {
            id: "RONE_Models".to_owned(),
            name: Some("RONE Models".to_owned()),
            base_url: "https://api.example.com/v1".to_owned(),
            api: "openai-completions".to_owned(),
            auth_mode: auth_mode.to_owned(),
            api_key_ref: api_key_ref.map(str::to_owned),
            api_key: None,
            has_stored_key: false,
            models: vec![CustomProviderModel {
                id: "gpt-6-sol".to_owned(),
                name: None,
                context_window: None,
                max_tokens: Some(8_192),
                input: None,
            }],
        }
    }

    #[test]
    fn upsert_preserves_unrelated_fields_and_defaults_model_limits() {
        let mut doc = serde_json::json!({
            "$schema": MODELS_SCHEMA,
            "providers": {
                "RONE_Models": {
                    "apiKey": "sk-literal",
                    "headers": { "x-team": "apt" },
                    "models": [{ "id": "gpt-6-sol", "reasoning": true }]
                },
                "other": { "baseUrl": "https://other.example.com" }
            }
        });
        upsert_provider_doc(&mut doc, &sample_provider("env", Some("$RDSEC_API_KEY"))).unwrap();

        let entry = &doc["providers"]["RONE_Models"];
        assert_eq!(entry["apiKey"], "$RDSEC_API_KEY");
        assert_eq!(entry["headers"]["x-team"], "apt");
        assert_eq!(entry["models"][0]["reasoning"], true);
        assert_eq!(entry["models"][0]["contextWindow"], DEFAULT_CONTEXT_WINDOW);
        assert_eq!(entry["models"][0]["maxTokens"], 8_192);
        assert_eq!(
            doc["providers"]["other"]["baseUrl"],
            "https://other.example.com"
        );
        assert_eq!(doc["$schema"], MODELS_SCHEMA);
    }

    #[test]
    fn model_image_input_round_trips_and_rejects_unknown_kinds() {
        let mut provider = sample_provider("stored", None);
        provider.models[0].input = Some(vec!["text".to_owned(), "image".to_owned()]);
        let mut doc = serde_json::json!({ "providers": {} });
        upsert_provider_doc(&mut doc, &provider).unwrap();

        let stored = &doc["providers"]["RONE_Models"]["models"][0];
        assert_eq!(stored["input"], serde_json::json!(["text", "image"]));
        let reloaded = model_from_json(stored).unwrap();
        assert_eq!(reloaded.input, provider.models[0].input);

        let mut text_only = sample_provider("stored", None);
        text_only.models[0].input = Some(vec!["text".to_owned()]);
        assert!(validate_provider(&text_only).is_ok());

        provider.models[0].input = Some(vec!["audio".to_owned()]);
        assert!(validate_provider(&provider).is_err());
    }

    #[test]
    fn stored_auth_removes_api_key_and_remove_only_drops_target() {
        let mut doc = serde_json::json!({
            "providers": {
                "RONE_Models": { "apiKey": "$OLD" },
                "other": {}
            }
        });
        upsert_provider_doc(&mut doc, &sample_provider("stored", None)).unwrap();
        assert!(doc["providers"]["RONE_Models"].get("apiKey").is_none());

        assert!(remove_provider_doc(&mut doc, "RONE_Models"));
        assert!(doc["providers"].get("RONE_Models").is_none());
        assert!(doc["providers"].get("other").is_some());
    }

    #[test]
    fn validation_rejects_literal_keys_bad_urls_and_empty_models() {
        assert!(validate_provider(&sample_provider("env", Some("sk-123"))).is_err());
        assert!(validate_provider(&sample_provider("command", Some("rone token"))).is_err());
        assert!(validate_provider(&sample_provider(
            "command",
            Some("!rone token generate ai --quiet")
        ))
        .is_ok());

        let mut bad_url = sample_provider("stored", None);
        bad_url.base_url = "https://user:pw@api.example.com".to_owned();
        assert!(validate_provider(&bad_url).is_err());

        let mut no_models = sample_provider("stored", None);
        no_models.models.clear();
        assert!(validate_provider(&no_models).is_err());
    }

    #[test]
    fn literal_keys_in_existing_file_are_reported_without_exposing_value() {
        let doc = serde_json::json!({
            "providers": { "legacy": { "apiKey": "sk-secret", "baseUrl": "https://x.example.com", "api": "openai-completions" } }
        });
        let snapshot = snapshot_from_doc(Path::new("models.json"), &doc, &HashSet::new());
        assert_eq!(snapshot.providers[0].auth_mode, "literal");
        assert_eq!(snapshot.providers[0].api_key_ref, None);
    }

    #[test]
    fn api_key_is_stored_in_auth_doc_and_never_in_models() {
        let mut auth = serde_json::json!({
            "openai": { "type": "oauth", "access": "token" }
        });
        upsert_auth_doc(&mut auth, "RONE_Models", "sk-typed").unwrap();
        assert_eq!(auth["RONE_Models"]["type"], "api_key");
        assert_eq!(auth["RONE_Models"]["key"], "sk-typed");
        assert_eq!(auth["openai"]["type"], "oauth");

        let mut models = serde_json::json!({ "providers": {} });
        upsert_provider_doc(&mut models, &sample_provider("stored", None)).unwrap();
        assert!(models["providers"]["RONE_Models"].get("apiKey").is_none());

        let stored = HashSet::from(["RONE_Models".to_owned()]);
        let snapshot = snapshot_from_doc(Path::new("models.json"), &models, &stored);
        assert!(snapshot.providers[0].has_stored_key);
        assert!(snapshot.providers[0].api_key.is_none());
    }

    #[test]
    fn remove_auth_doc_only_drops_api_key_entries_for_the_target() {
        let mut auth = serde_json::json!({
            "RONE_Models": { "type": "api_key", "key": "sk-typed" },
            "openai": { "type": "oauth", "access": "token" }
        });
        assert!(!remove_auth_doc(&mut auth, "openai"));
        assert!(auth.get("openai").is_some());
        assert!(remove_auth_doc(&mut auth, "RONE_Models"));
        assert!(auth.get("RONE_Models").is_none());
    }

    #[test]
    fn validation_rejects_keys_outside_stored_auth_or_with_reference_prefixes() {
        let mut keyed = sample_provider("stored", None);
        keyed.api_key = Some("sk-typed".to_owned());
        assert!(validate_provider(&keyed).is_ok());

        let mut env_keyed = sample_provider("env", Some("$RDSEC_API_KEY"));
        env_keyed.api_key = Some("sk-typed".to_owned());
        assert!(validate_provider(&env_keyed).is_err());

        let mut reference = sample_provider("stored", None);
        reference.api_key = Some("$RDSEC_API_KEY".to_owned());
        assert!(validate_provider(&reference).is_err());
    }
}
