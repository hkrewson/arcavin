// Resolve a mark against the current authorized aggregate, never a client-supplied SQL value.
use crate::*;
use sha2::{Digest, Sha256};
use summaries::{GroupedMeasures, MeasureGroup};

pub(crate) fn mark(row: &MeasureGroup) -> Result<String, ServiceError> {
    let bytes = serde_json::to_vec(row).map_err(|_| ServiceError::InvalidInput)?;
    use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
    Ok(URL_SAFE_NO_PAD.encode(Sha256::digest(bytes)))
}

impl layout::Plan {
    pub(crate) fn bind_mark(&mut self, value: Option<&str>) -> Result<String, ServiceError> {
        let args = self
            .params
            .as_array_mut()
            .ok_or(ServiceError::InvalidInput)?;
        let index = args.len();
        args.push(serde_json::json!(value));
        Ok(format!("($1::jsonb->>{index})"))
    }

    pub(crate) fn drill_group(
        &mut self,
        table: &ManagedTable,
        report: &GroupedMeasures,
        parent: Option<&relationships::Relationship>,
        mark: &str,
        measured: bool,
    ) -> Result<(), ServiceError> {
        let row = report
            .groups
            .iter()
            .find(|r| r.drill.as_deref() == Some(mark))
            .ok_or(ServiceError::Conflict)?;
        let predicate = if let Some(edge) = parent {
            let source = report_parents::source(edge, &self.predicate, report.group_by);
            let param = self.bind_mark(row.parent_record.map(|r| r.to_string()).as_deref())?;
            format!(
                "id IN (SELECT id FROM {source} WHERE report_id IS NOT DISTINCT FROM {param}::uuid)"
            )
        } else {
            let field = table
                .fields
                .iter()
                .find(|f| f.id.0 == report.group_by)
                .ok_or(ServiceError::Forbidden)?;
            let col = column(field.id);
            let param = self.bind_mark(row.key.as_deref())?;
            if let Some(series) = &report.series {
                let (unit, _) = series.parts();
                format!("date_trunc('{unit}',{col}::timestamp)={param}::date")
            } else {
                format!(
                    "{col} IS NOT DISTINCT FROM {param}::{}",
                    field.kind.sql_type()
                )
            }
        };
        self.predicate = format!("({}) AND ({predicate})", self.predicate);
        if measured {
            let field = report.measure.ok_or(ServiceError::InvalidInput)?;
            self.predicate
                .push_str(&format!(" AND {} IS NOT NULL", column(FieldId(field))));
        }
        Ok(())
    }

    pub(crate) fn drill_summary(
        &mut self,
        table: &ManagedTable,
        id: Uuid,
        mark: &str,
    ) -> Result<(), ServiceError> {
        let f = table
            .fields
            .iter()
            .find(|f| f.id.0 == id && !f.kind.related() && f.kind != FieldKind::Formula)
            .ok_or(ServiceError::Forbidden)?;
        let c = column(f.id);
        let condition = match mark {
            "filled" => format!("{c} IS NOT NULL"),
            "empty" => format!("{c} IS NULL"),
            "checked" if f.kind == FieldKind::Checkbox => format!("{c} IS TRUE"),
            "unchecked" if f.kind == FieldKind::Checkbox => format!("{c} IS FALSE"),
            _ if f.kind == FieldKind::SingleSelect => {
                let index = mark
                    .strip_prefix(&format!("option-{}-", f.version))
                    .and_then(|s| s.parse::<usize>().ok())
                    .ok_or(ServiceError::Conflict)?;
                let value = f.options.get(index).ok_or(ServiceError::Conflict)?;
                let param = self.bind_mark(Some(value))?;
                format!("{c}={param}")
            }
            _ => return Err(ServiceError::InvalidInput),
        };
        self.predicate = format!("({}) AND ({condition})", self.predicate);
        Ok(())
    }
}
