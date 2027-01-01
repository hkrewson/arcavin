use reqwest::{Client, RequestBuilder, Url};
use serde_json::{Value, json};
use uuid::Uuid;

pub fn catalog() -> Value {
    let id = json!({"type":"string","format":"uuid"});
    let limit = json!({"type":"integer","minimum":1,"maximum":200,"default":25});
    let tool = |name: &str, description: &str, properties: Value, required: Value| {
        json!({
 "name":name,"description":description,
 "annotations":{"readOnlyHint":name!="update_record","destructiveHint":name=="update_record","openWorldHint":false},
 "inputSchema":{"type":"object","properties":properties,"required":required,"additionalProperties":false}})
    };
    json!({"tools":[
    tool("list_tables","List visible table IDs and names.",json!({}),json!([])),
    tool("get_table","Inspect fields, field IDs and mirror status.",json!({"table_id":id}),json!(["table_id"])),
    tool("query_records","Read one page. Pass next_cursor as after.",json!({"table_id":id,"limit":limit,"after":id}),json!(["table_id"])),
    tool("get_record","Read a record and its current revision.",json!({"table_id":id,"record_id":id}),json!(["table_id","record_id"])),
    tool("get_relationship_graph","List authorized occurrences and relationships.",json!({}),json!([])),
    tool("query_related","Read one hop from the specified record.",json!({"relationship_id":id,"record_id":id,"direction":{"type":"string","enum":["parent","children"]},"limit":limit,"after":id}),json!(["relationship_id","record_id","direction"])),
    tool("update_record","Patch one record by field UUID. Use exact decimal strings. Reuse request_id only for identical retries. Source and formula values are read only.",json!({"table_id":id,"record_id":id,"request_id":id,"expected_revision":{"type":"integer","minimum":1,"maximum":9_007_199_254_740_991_u64},"values":{"type":"object","minProperties":1,"propertyNames":{"format":"uuid"},"additionalProperties":{"type":["string","boolean","null"]}}}),json!(["table_id","record_id","request_id","expected_revision","values"]))
    ]})
}
pub fn uuid(v: &Value) -> Option<Uuid> {
    Uuid::parse_str(v.as_str()?).ok()
}
pub fn build(
    client: &Client,
    origin: &Url,
    ws: Uuid,
    name: &str,
    a: &Value,
) -> Option<RequestBuilder> {
    let tools = catalog();
    let schema = &tools["tools"]
        .as_array()?
        .iter()
        .find(|t| t["name"] == name)?["inputSchema"];
    let args = a.as_object()?;
    if schema["required"]
        .as_array()?
        .iter()
        .any(|k| a.get(k.as_str().unwrap_or_default()).is_none())
    {
        return None;
    }
    for (key, v) in args {
        let spec = schema["properties"].get(key)?;
        let valid = match key.as_str() {
            "limit" | "expected_revision" => v
                .as_u64()
                .is_some_and(|n| n >= 1 && n <= spec["maximum"].as_u64().unwrap_or_default()),
            "direction" => matches!(v.as_str(), Some("parent" | "children")),
            "values" => v.as_object().is_some_and(|m| {
                !m.is_empty()
                    && m.iter().all(|(k, v)| {
                        Uuid::parse_str(k).is_ok()
                            && (v.is_string() || v.is_boolean() || v.is_null())
                    })
            }),
            _ => uuid(v).is_some(),
        };
        if !valid {
            return None;
        }
    }
    let limit = a["limit"].as_u64().unwrap_or(25);
    // Only append validated path segments to the configured origin.
    let mut url = origin.clone();
    {
        let mut path = url.path_segments_mut().ok()?;
        path.clear()
            .extend(["api", "v1", "workspaces", &ws.to_string()]);
        match name {
            "list_tables" => {
                path.push("tables");
            }
            "get_relationship_graph" => {
                path.extend(["relationships", "graph"]);
            }
            "query_related" => {
                path.extend([
                    "relationships",
                    &uuid(&a["relationship_id"])?.to_string(),
                    "query",
                ]);
            }
            "get_table" | "query_records" | "get_record" | "update_record" => {
                path.extend(["tables", &uuid(&a["table_id"])?.to_string()]);
                if name != "get_table" {
                    path.push("records");
                }
                if matches!(name, "get_record" | "update_record") {
                    path.push(&uuid(&a["record_id"])?.to_string());
                }
            }
            _ => return None,
        }
    }
    Some(match name {
        "query_records" => {
            url.query_pairs_mut().append_pair("limit", &limit.to_string());
            if let Some(after) = uuid(&a["after"]) {
                url.query_pairs_mut().append_pair("after", &after.to_string());
            }
            client.get(url)
        }
        "query_related" => client.post(url).json(&json!({
            "direction":a["direction"], "record_id":a["record_id"], "after":a["after"], "limit":limit
        })),
        "update_record" => client.patch(url).json(&json!({
            "request_id":a["request_id"], "expected_revision":a["expected_revision"], "values":a["values"]
        })),
        _ => client.get(url),
    })
}
