use super::*;
use serde_json::Map;

fn check(ok: bool) -> ResultOf<()> {
    if ok {
        Ok(())
    } else {
        Err(ServiceError::InvalidInput)
    }
}
fn object(value: &Value) -> ResultOf<&Map<String, Value>> {
    value.as_object().ok_or(ServiceError::InvalidInput)
}
fn identifier(id: &str) -> bool {
    id.len() <= 63
        && id.as_bytes().first().is_some_and(u8::is_ascii_lowercase)
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}
fn token(group: &str, key: &str, v: &Value) -> bool {
    let (min, max) = match (group, key) {
        ("typography", "fontFamily") => {
            return matches!(v.as_str(), Some("system" | "serif" | "mono"));
        }
        ("effects", "shadow") => return matches!(v.as_str(), Some("none" | "subtle" | "strong")),
        ("typography", "fontSize") => (14, 18),
        ("layout", "radius") => (0, 16),
        ("layout", "panelRadius") => (0, 24),
        ("layout", "gridRowHeight") => (36, 52),
        ("layout", "spacing") => (4, 6),
        ("layout", "sidebarWidth") => (192, 276),
        ("icons", "size") => (16, 22),
        ("icons", "stroke") => return v.as_f64().is_some_and(|n| (1.5..=2.5).contains(&n)),
        _ => return false,
    };
    v.as_f64()
        .is_some_and(|n| n.fract() == 0.0 && (f64::from(min)..=f64::from(max)).contains(&n))
}
pub(super) fn validate(doc: &Value) -> ResultOf<&str> {
    let id = doc["id"].as_str().ok_or(ServiceError::InvalidInput)?;
    check(
        identifier(id)
            && id != "validate"
            && !id.starts_with("arcavin-")
            && doc["schemaVersion"] == 1
            && doc["name"].is_string(),
    )?;
    for (key, v) in object(doc)? {
        match key.as_str() {
            "schemaVersion" | "id" => {}
            "name" | "author" => check(v.as_str().is_some_and(|s| {
                !s.trim().is_empty()
                    && s.encode_utf16().count() <= 80
                    && !s.chars().any(|c| c < ' ' || c == '\x7f')
            }))?,
            "extends" => check(v.as_str().is_some_and(identifier))?,
            "tokens" => {
                for (g, vals) in object(v)? {
                    check(matches!(
                        g.as_str(),
                        "layout" | "typography" | "icons" | "effects"
                    ))?;
                    for (k, n) in object(vals)? {
                        check(token(g, k, n))?
                    }
                }
            }
            "light" | "dark" => {
                for (k, color) in object(v)? {
                    check(
                        builtins()[0][key].get(k).is_some()
                            && color.as_str().is_some_and(|c| {
                                c.len() == 7
                                    && c.starts_with('#')
                                    && c.bytes().skip(1).all(|b| b.is_ascii_hexdigit())
                            }),
                    )?;
                }
            }
            _ => return Err(ServiceError::InvalidInput),
        }
    }
    Ok(id)
}

fn luminance(hex: &str) -> ResultOf<f64> {
    let mut sum = 0.;
    check(hex.is_ascii() && hex.len() == 7)?;
    for (i, weight) in [0.2126, 0.7152, 0.0722].into_iter().enumerate() {
        let v = f64::from(
            u8::from_str_radix(&hex[1 + i * 2..3 + i * 2], 16)
                .map_err(|_| ServiceError::InvalidInput)?,
        ) / 255.;
        sum += weight
            * if v <= 0.04045 {
                v / 12.92
            } else {
                ((v + 0.055) / 1.055).powf(2.4)
            };
    }
    Ok(sum)
}

pub(super) fn inspect(items: &[Theme], id: &str) -> ResultOf<Vec<String>> {
    let mut chain = Vec::new();
    let mut key = id;
    loop {
        check(chain.len() < 12)?;
        let entry = items
            .iter()
            .find(|t| t.definition["id"] == key)
            .ok_or(ServiceError::InvalidInput)?;
        chain.push(&entry.definition);
        if key == CLASSIC {
            break;
        }
        key = entry.definition["extends"].as_str().unwrap_or(CLASSIC);
        // A private draft must never block an administrator editing a shared parent.
        check(
            key.starts_with("arcavin-") || key.starts_with("shared-") == id.starts_with("shared-"),
        )?;
    }
    let mut warnings = vec![];
    for mode in ["light", "dark"] {
        let mut values = std::collections::HashMap::new();
        for item in chain.iter().rev() {
            if let Some(colors) = item[mode].as_object() {
                for (k, c) in colors {
                    values.insert(
                        k.as_str(),
                        luminance(c.as_str().ok_or(ServiceError::InvalidInput)?)?,
                    );
                }
            }
        }
        let mut pair = |a: &str, b: &str, min: f64| -> ResultOf<()> {
            let x = *values.get(a).ok_or(ServiceError::InvalidInput)?;
            let y = *values.get(b).ok_or(ServiceError::InvalidInput)?;
            let ratio = (x.max(y) + 0.05) / (x.min(y) + 0.05);
            check(ratio >= min)?;
            if ratio < min + 0.25 {
                warnings.push(format!("{mode} {a} / {b} ({ratio:.2}:1)"));
            }
            Ok(())
        };
        for bg in ["surface", "canvas", "hover", "selection"] {
            for fg in ["ink", "muted", "accent"] {
                pair(fg, bg, 4.5)?;
            }
            pair("focus", bg, 3.)?;
        }
        for tone in ["success", "warn", "info", "secondary", "danger"] {
            pair(tone, &format!("{tone}-bg"), 4.5)?;
        }
        for bg in ["accent", "pressed"] {
            pair("on-accent", bg, 4.5)?;
        }
        for bg in ["canvas", "surface"] {
            pair("danger", bg, 4.5)?;
        }
        pair("control", "surface", 3.)?;
    }
    Ok(warnings)
}
