use crate::*;
use serde_json::Value;
use std::collections::BTreeMap;

// Exact decimal lexical normalization: no floating-point intermediate or rounding.
// At most 20 integer and 18 fractional digits (numeric storage is unconstrained).
pub(crate) fn decimal(input: &str) -> Result<String, ServiceError> {
    let (negative, body) = input
        .strip_prefix('-')
        .map_or((false, input), |s| (true, s));
    let mut parts = body.split('.');
    let whole = parts.next().unwrap_or("");
    let fraction = parts.next();
    if whole.is_empty()
        || !whole.bytes().all(|b| b.is_ascii_digit())
        || parts.next().is_some()
        || fraction.is_some_and(|s| s.is_empty() || !s.bytes().all(|b| b.is_ascii_digit()))
        || input.len() > 100
    {
        return Err(ServiceError::InvalidInput);
    }
    let whole = whole.trim_start_matches('0');
    let whole = if whole.is_empty() { "0" } else { whole };
    let frac = fraction.unwrap_or("").trim_end_matches('0');
    if whole.len() > 20 || frac.len() > 18 {
        return Err(ServiceError::InvalidInput);
    }
    Ok(format!(
        "{}{}{}",
        if negative && (whole != "0" || !frac.is_empty()) {
            "-"
        } else {
            ""
        },
        whole,
        if frac.is_empty() {
            String::new()
        } else {
            format!(".{frac}")
        }
    ))
}
pub(crate) fn values(
    table: &ManagedTable,
    input: &BTreeMap<String, Value>,
) -> Result<BTreeMap<String, Value>, ServiceError> {
    input
        .iter()
        .map(|(id, value)| {
            let field = table
                .fields
                .iter()
                .find(|f| f.id.0.to_string() == *id)
                .ok_or(ServiceError::InvalidInput)?;
            if field.read_only {
                return Err(ServiceError::Forbidden);
            }
            if field.kind == FieldKind::Formula || field.source_column.is_some() {
                return Err(ServiceError::InvalidInput);
            }
            let value = validate(field, value)?;
            Ok((id.clone(), value))
        })
        .collect()
}
pub(crate) fn validate(field: &FieldView, value: &Value) -> Result<Value, ServiceError> {
    let value = if value.is_null() {
        Value::Null
    } else {
        match field.kind {
            FieldKind::Formula
            | FieldKind::LinkedRecord
            | FieldKind::Lookup
            | FieldKind::Rollup
            | FieldKind::Count => return Err(ServiceError::InvalidInput),
            FieldKind::Text => {
                let s = value.as_str().ok_or(ServiceError::InvalidInput)?;
                if s.chars().count() > 10000 || s.contains('\0') {
                    return Err(ServiceError::InvalidInput);
                }
                Value::String(s.into())
            }
            FieldKind::Date => {
                let s = value.as_str().ok_or(ServiceError::InvalidInput)?;
                let date = chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d")
                    .map_err(|_| ServiceError::InvalidInput)?;
                if s.len() != 10 || s.starts_with("0000") || date.to_string() != s {
                    return Err(ServiceError::InvalidInput);
                }
                value.clone()
            }
            FieldKind::Rating => {
                if !matches!(value.as_str(), Some("1" | "2" | "3" | "4" | "5")) {
                    return Err(ServiceError::InvalidInput);
                }
                value.clone()
            }
            FieldKind::Collaborator => {
                let person = value
                    .as_str()
                    .and_then(|s| Uuid::parse_str(s).ok())
                    .filter(|id| field.collaborators.contains_key(id))
                    .ok_or(ServiceError::InvalidInput)?;
                Value::String(person.to_string())
            }
            FieldKind::Attachment => {
                use base64::{Engine, engine::general_purpose::STANDARD};
                let file = value
                    .as_object()
                    .filter(|o| o.len() == 2)
                    .ok_or(ServiceError::InvalidInput)?;
                let name = file
                    .get("name")
                    .and_then(Value::as_str)
                    .ok_or(ServiceError::InvalidInput)?;
                let data = file
                    .get("data")
                    .and_then(Value::as_str)
                    .ok_or(ServiceError::InvalidInput)?;
                if name.trim().is_empty()
                    || matches!(name, "." | "..")
                    || name.len() > 255
                    || name.contains(['/', '\\'])
                    || name.chars().any(char::is_control)
                    || data.len() > 87384
                    || STANDARD
                        .decode(data)
                        .map_err(|_| ServiceError::InvalidInput)?
                        .len()
                        > 65536
                {
                    return Err(ServiceError::InvalidInput);
                }
                value.clone()
            }
            FieldKind::MultiSelect => {
                let items = value
                    .as_array()
                    .filter(|a| !a.is_empty() && a.len() <= field.options.len())
                    .ok_or(ServiceError::InvalidInput)?;
                let mut seen = std::collections::HashSet::new();
                for item in items {
                    let s = item.as_str().ok_or(ServiceError::InvalidInput)?;
                    if !seen.insert(s) || !field.options.iter().any(|o| o == s) {
                        return Err(ServiceError::InvalidInput);
                    }
                }
                value.clone()
            }
            FieldKind::Decimal | FieldKind::Currency | FieldKind::Percent => {
                Value::String(decimal(value.as_str().ok_or(ServiceError::InvalidInput)?)?)
            }
            FieldKind::Checkbox => Value::Bool(value.as_bool().ok_or(ServiceError::InvalidInput)?),
            FieldKind::SingleSelect => {
                let s = value.as_str().ok_or(ServiceError::InvalidInput)?;
                if !field.options.iter().any(|o| o == s) {
                    return Err(ServiceError::InvalidInput);
                }
                Value::String(s.into())
            }
            FieldKind::Uuid => Value::String(
                uuid::Uuid::parse_str(value.as_str().ok_or(ServiceError::InvalidInput)?)
                    .map_err(|_| ServiceError::InvalidInput)?
                    .to_string(),
            ),
        }
    };
    Ok(value)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn decimal_preserves_precision_and_distinguishes_null_from_zero() {
        for (input, expected) in [
            (
                "9007199254740993.123456789012345678",
                "9007199254740993.123456789012345678",
            ),
            ("-000.000", "0"),
            ("0012.3400", "12.34"),
            ("-0.000000000000000001", "-0.000000000000000001"),
        ] {
            assert_eq!(decimal(input).unwrap(), expected);
        }
        for invalid in [
            "",
            "NaN",
            "Infinity",
            "1e3",
            "1.",
            ".1",
            " 1",
            "+1",
            "1.2.3",
            "100000000000000000000",
            "0.0000000000000000001",
        ] {
            assert!(decimal(invalid).is_err(), "{invalid}");
        }
    }
}
