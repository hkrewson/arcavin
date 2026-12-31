use crate::*;
use arcavin_formula::{EvalError, Expr, Reference, ReferenceKind, Symbol};
use std::collections::{BTreeMap, BTreeSet};

pub(crate) fn symbols(table: &ManagedTable, vars: &[VariableView]) -> Vec<Symbol> {
    table
        .fields
        .iter()
        .map(|f| Symbol {
            reference: Reference {
                kind: ReferenceKind::Field,
                id: f.id.0,
            },
            label: arcavin_formula::reference_label(None, &f.name),
            decimal: matches!(
                f.kind,
                FieldKind::Decimal
                    | FieldKind::Rating
                    | FieldKind::Currency
                    | FieldKind::Percent
                    | FieldKind::Formula
                    | FieldKind::Rollup
                    | FieldKind::Count
            ) || f.related.as_ref().is_some_and(|r| {
                f.kind == FieldKind::Lookup
                    && !r.spec.children
                    && r.source_kind.is_some_and(FieldKind::numeric)
            }),
        })
        .chain(vars.iter().map(|v| Symbol {
            reference: Reference {
                kind: ReferenceKind::Variable,
                id: v.id.0,
            },
            label: arcavin_formula::reference_label(Some(v.scope.as_str()), &v.name),
            decimal: v.kind == VariableKind::Decimal,
        }))
        .collect()
}
async fn definitions(
    tx: &mut Transaction<'_, Postgres>,
    table: TableId,
) -> Result<BTreeMap<Uuid, (Expr, i64)>, ServiceError> {
    let rows=sqlx::query("SELECT f.field_id,f.ast,f.version FROM metadata.formulas f JOIN metadata.catalog_fields cf ON cf.id=f.field_id WHERE cf.table_id=$1").bind(table.0).fetch_all(&mut **tx).await?;
    rows.iter()
        .map(|r| {
            Ok((
                r.try_get("field_id")?,
                (
                    serde_json::from_value(r.try_get("ast")?)
                        .map_err(|_| ServiceError::Unavailable)?,
                    r.try_get("version")?,
                ),
            ))
        })
        .collect()
}
fn view(expr: &Expr, version: i64, symbols: &[Symbol]) -> Result<FormulaView, ServiceError> {
    let deps = expr.dependencies();
    Ok(FormulaView {
        expression: expr
            .render(symbols)
            .map_err(|_| ServiceError::Unavailable)?,
        language_version: expr.language_version(),
        version,
        field_dependencies: deps
            .iter()
            .filter(|r| r.kind == ReferenceKind::Field)
            .map(|r| FieldId(r.id))
            .collect(),
        variable_dependencies: deps
            .iter()
            .filter(|r| r.kind == ReferenceKind::Variable)
            .map(|r| VariableId(r.id))
            .collect(),
    })
}
pub(crate) async fn attach(
    tx: &mut Transaction<'_, Postgres>,
    table: &mut ManagedTable,
) -> Result<(), ServiceError> {
    if !table.fields.iter().any(|f| f.kind == FieldKind::Formula) {
        return Ok(());
    }
    let vars = variables::visible_variables(tx, table).await?;
    let labels = symbols(table, &vars);
    let defs = definitions(tx, table.id).await?;
    for f in &mut table.fields {
        if f.kind == FieldKind::Formula {
            let (expr, revision) = defs.get(&f.id.0).ok_or(ServiceError::Unavailable)?;
            f.formula = Some(view(expr, *revision, &labels)?);
        }
    }
    Ok(())
}
fn graph(defs: &BTreeMap<Uuid, (Expr, i64)>) -> BTreeMap<Uuid, BTreeSet<Uuid>> {
    defs.iter()
        .map(|(id, (e, _))| {
            (
                *id,
                e.dependencies()
                    .iter()
                    .filter(|r| r.kind == ReferenceKind::Field)
                    .map(|r| r.id)
                    .collect(),
            )
        })
        .collect()
}
pub(crate) struct Calculation {
    defs: BTreeMap<Uuid, (Expr, i64)>,
    vars: Vec<VariableView>,
    order: Vec<Uuid>,
}
impl Calculation {
    pub async fn load(
        tx: &mut Transaction<'_, Postgres>,
        table: &ManagedTable,
    ) -> Result<Self, ServiceError> {
        let defs = definitions(tx, table.id).await?;
        let order = arcavin_formula::order(&graph(&defs)).map_err(|_| ServiceError::Unavailable)?;
        let vars = if defs.is_empty() {
            vec![]
        } else {
            variables::visible_variables(tx, table).await?
        };
        Ok(Self { defs, vars, order })
    }
    fn resolve(
        &self,
        record: &RecordView,
        reference: Reference,
    ) -> Result<Option<String>, EvalError> {
        match reference.kind {
            ReferenceKind::Field => {
                let key = reference.id.to_string();
                if record.formula_errors.contains_key(&key) {
                    return Err(EvalError::DependencyError);
                }
                let value = record.values.get(&key).ok_or(EvalError::MissingReference)?;
                if value.is_null() {
                    Ok(None)
                } else {
                    value
                        .as_str()
                        .map(|s| Some(s.into()))
                        .ok_or(EvalError::InvalidValue)
                }
            }
            ReferenceKind::Variable => {
                let var = self
                    .vars
                    .iter()
                    .find(|v| v.id.0 == reference.id)
                    .ok_or(EvalError::MissingReference)?;
                if var.value.is_null() {
                    Ok(None)
                } else {
                    var.value
                        .as_str()
                        .map(|s| Some(s.into()))
                        .ok_or(EvalError::InvalidValue)
                }
            }
        }
    }
    pub fn apply(&self, record: &mut RecordView) {
        for id in &self.order {
            let (expr, version) = &self.defs[id];
            record.formula_revisions.insert(id.to_string(), *version);
            for dep in expr.dependencies() {
                if dep.kind == ReferenceKind::Variable
                    && let Some(var) = self.vars.iter().find(|v| v.id.0 == dep.id)
                {
                    record
                        .variable_revisions
                        .insert(dep.id.to_string(), var.version);
                }
            }
            let result = expr.evaluate(&|reference| self.resolve(record, reference));
            let key = id.to_string();
            match result {
                Ok(value) => {
                    record.values.insert(
                        key,
                        value.map_or(serde_json::Value::Null, serde_json::Value::String),
                    );
                }
                Err(error) => {
                    record.values.insert(key.clone(), serde_json::Value::Null);
                    record.formula_errors.insert(key, error.code().into());
                }
            }
        }
    }
}
pub async fn dependencies(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
) -> Result<Vec<DependencyView>, ServiceError> {
    let table = get_table(pool, actor, ws, id).await?;
    Ok(table
        .fields
        .into_iter()
        .filter_map(|f| {
            f.formula.map(|v| DependencyView {
                field_id: f.id,
                fields: v.field_dependencies,
                variables: v.variable_dependencies,
            })
        })
        .collect())
}
fn diagnostic(error: arcavin_formula::CompileError) -> FormulaDiagnostic {
    FormulaDiagnostic {
        code: error.code.into(),
        message: error.message.into(),
        offset: error.offset,
    }
}
fn validate_graph(
    defs: &mut BTreeMap<Uuid, (Expr, i64)>,
    field: Uuid,
    expr: Expr,
) -> Result<(), FormulaDiagnostic> {
    defs.insert(field, (expr, 1));
    arcavin_formula::order(&graph(defs)).map_err(|_| FormulaDiagnostic {
        code: "cycle".into(),
        message: "This definition creates a circular dependency.".into(),
        offset: 0,
    })?;
    Ok(())
}
pub async fn preview_formula(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
    input: PreviewFormula,
) -> Result<FormulaPreview, ServiceError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
        .execute(&mut *tx)
        .await?;
    let table = catalog::load_table(&mut tx, actor, ws, id, Action::TableRead).await?;
    if input.field_id.is_some_and(|id| {
        !table
            .fields
            .iter()
            .any(|f| f.id == id && f.kind == FieldKind::Formula)
    }) {
        return Err(ServiceError::NotFound);
    }
    let vars = variables::visible_variables(&mut tx, &table).await?;
    let labels = symbols(&table, &vars);
    let mut out = FormulaPreview {
        valid: false,
        diagnostic: None,
        formula: None,
        value: None,
        error: None,
        sampled: false,
    };
    let expr = match arcavin_formula::compile(&input.expression, &labels) {
        Ok(e) => e,
        Err(e) => {
            out.diagnostic = Some(diagnostic(e));
            return Ok(out);
        }
    };
    let field = input.field_id.unwrap_or_default();
    let mut defs = definitions(&mut tx, id).await?;
    if let Err(e) = validate_graph(&mut defs, field.0, expr.clone()) {
        out.diagnostic = Some(e);
        return Ok(out);
    }
    out.valid = true;
    out.formula = Some(view(&expr, 1, &labels)?);
    if let Some(record) = input.record_id {
        let mut row = records::raw_record(&mut tx, &table, record).await?;
        related::fill(&mut tx, &table, std::slice::from_mut(&mut row)).await?;
        let calc = Calculation {
            order: arcavin_formula::order(&graph(&defs)).map_err(|_| ServiceError::Unavailable)?,
            defs,
            vars,
        };
        calc.apply(&mut row);
        out.value = row
            .values
            .get(&field.0.to_string())
            .and_then(|v| v.as_str())
            .map(str::to_string);
        out.error = row.formula_errors.remove(&field.0.to_string());
        out.sampled = true;
    }
    tx.commit().await?;
    Ok(out)
}
pub async fn save_formula(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
    input: SaveFormula,
) -> Result<ManagedTable, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        actor,
        input.request_id,
        "formula.save",
        &(ws, id, &input),
    )
    .await?;
    let mut table =
        catalog::load_table(&mut cmd.tx, &cmd.actor, ws, id, Action::TableSchema).await?;
    if let Some(result) = cmd.replay().await? {
        return Ok(result);
    }
    if input.expected_version != table.version {
        return Err(ServiceError::Conflict);
    }
    let name = validate_name(&input.name)?;
    let field = input.field_id.unwrap_or_default();
    if let Some(existing) = input.field_id {
        if !table
            .fields
            .iter()
            .any(|f| f.id == existing && f.kind == FieldKind::Formula)
        {
            return Err(ServiceError::NotFound);
        }
    } else {
        if table.fields.len() >= 100 {
            return Err(ServiceError::InvalidInput);
        }
        table.fields.push(FieldView {
            description: Default::default(),
            option_colors: vec![],
            default_value: None,
            validation: None,
            related: None,
            collaborators: Default::default(),
            read_only: false,
            source_column: None,
            id: field,
            name: name.clone(),
            kind: FieldKind::Formula,
            options: vec![],
            version: 1,
            formula: None,
        });
    }
    let vars = variables::visible_variables(&mut cmd.tx, &table).await?;
    let expr = arcavin_formula::compile(&input.expression, &symbols(&table, &vars))
        .map_err(|_| ServiceError::InvalidInput)?;
    let mut defs = definitions(&mut cmd.tx, id).await?;
    validate_graph(&mut defs, field.0, expr.clone()).map_err(|_| ServiceError::InvalidInput)?;
    if input.field_id.is_none() {
        sqlx::query("INSERT INTO metadata.catalog_fields(id,table_id,name,kind,position) VALUES($1,$2,$3,'formula',$4)").bind(field.0).bind(id.0).bind(&name).bind((table.fields.len()-1) as i32).execute(&mut *cmd.tx).await?;
    } else {
        sqlx::query("UPDATE metadata.catalog_fields SET name=$1,version=version+1 WHERE id=$2")
            .bind(&name)
            .bind(field.0)
            .execute(&mut *cmd.tx)
            .await?;
        let f = table
            .fields
            .iter_mut()
            .find(|f| f.id == field)
            .ok_or(ServiceError::NotFound)?;
        f.name = name;
        f.version += 1;
    }
    sqlx::query("INSERT INTO metadata.formulas(field_id,ast,language_version) VALUES($1,$2,$3)
        ON CONFLICT(field_id) DO UPDATE SET ast=EXCLUDED.ast,language_version=EXCLUDED.language_version,version=metadata.formulas.version+1")
        .bind(field.0).bind(serde_json::to_value(&expr).map_err(|_|ServiceError::Unavailable)?).bind(expr.language_version()).execute(&mut *cmd.tx).await?;
    sqlx::query("DELETE FROM metadata.formula_field_dependencies WHERE field_id=$1")
        .bind(field.0)
        .execute(&mut *cmd.tx)
        .await?;
    sqlx::query("DELETE FROM metadata.formula_variable_dependencies WHERE field_id=$1")
        .bind(field.0)
        .execute(&mut *cmd.tx)
        .await?;
    for dep in expr.dependencies() {
        match dep.kind {
            ReferenceKind::Field => {
                sqlx::query("INSERT INTO metadata.formula_field_dependencies(field_id,dependency_id) VALUES($1,$2)").bind(field.0).bind(dep.id).execute(&mut *cmd.tx).await?;
            }
            ReferenceKind::Variable => {
                sqlx::query("INSERT INTO metadata.formula_variable_dependencies(field_id,variable_id) VALUES($1,$2)").bind(field.0).bind(dep.id).execute(&mut *cmd.tx).await?;
            }
        }
    }
    sqlx::query("UPDATE metadata.catalog_tables SET version=version+1 WHERE id=$1")
        .bind(id.0)
        .execute(&mut *cmd.tx)
        .await?;
    table.version += 1;
    catalog::place(&mut cmd.tx, &mut table, field, input.position).await?;
    attach(&mut cmd.tx, &mut table).await?;
    cmd.finish(
        table,
        "formula.changed",
        field.0,
        serde_json::json!({"table_id":id}),
    )
    .await
}

#[derive(serde::Serialize, utoipa::ToSchema)]
pub struct FormulaTrace {
    pub record_id: RecordId,
    pub revision: i64,
    pub formulas: Vec<TracedFormula>,
    pub truncated: bool,
}
#[derive(serde::Serialize, utoipa::ToSchema)]
pub struct TracedFormula {
    pub field_id: FieldId,
    pub name: String,
    pub version: i64,
    pub value: Option<String>,
    pub error: Option<String>,
    pub steps: Vec<TraceStep>,
}
#[derive(serde::Serialize, utoipa::ToSchema)]
pub struct TraceStep {
    pub expression: String,
    pub value: Option<String>,
    pub error: Option<String>,
    pub variable_version: Option<i64>,
}

pub async fn trace_formula(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
    record: RecordId,
    field: FieldId,
) -> Result<FormulaTrace, ServiceError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
        .execute(&mut *tx)
        .await?;
    let table = catalog::load_table(&mut tx, actor, ws, id, Action::TableRead).await?;
    let visible: BTreeMap<_, _> = table
        .fields
        .iter()
        .filter(|f| f.formula.is_some())
        .map(|f| (f.id.0, &f.name))
        .collect();
    if !visible.contains_key(&field.0) {
        return Err(ServiceError::NotFound);
    }
    let mut row = records::raw_record(&mut tx, &table, record).await?;
    related::fill(&mut tx, &table, std::slice::from_mut(&mut row)).await?;
    let mut calc = Calculation::load(&mut tx, &table).await?;
    tx.commit().await?;
    calc.order.retain(|key| visible.contains_key(key));
    calc.apply(&mut row);
    let labels = symbols(&table, &calc.vars);
    let mut needed = BTreeSet::from([field.0]);
    let mut report = FormulaTrace {
        record_id: record,
        revision: row.revision,
        formulas: vec![],
        truncated: false,
    };
    let mut budget = 512;
    // Walk consumers first so only references actually read by lazy functions expand.
    for key in calc.order.iter().rev() {
        if !needed.remove(key) {
            continue;
        }
        if budget == 0 {
            report.truncated = true;
            break;
        }
        let (expr, version) = &calc.defs[key];
        let mut steps = Vec::new();
        let outcome = expr.trace(&|r| calc.resolve(&row, r), |node, result| {
            if budget == 0 {
                report.truncated = true;
                return;
            }
            budget -= 1;
            let mut variable_version = None;
            if let Expr::Reference { reference } = node {
                match reference.kind {
                    ReferenceKind::Field => {
                        needed.insert(reference.id);
                    }
                    ReferenceKind::Variable => {
                        variable_version = row
                            .variable_revisions
                            .get(&reference.id.to_string())
                            .copied()
                    }
                }
            }
            let (value, error) = split_outcome(result);
            steps.push(TraceStep {
                expression: node
                    .render(&labels)
                    .unwrap_or_else(|_| "Unavailable".into()),
                value,
                error,
                variable_version,
            });
        });
        let (value, error) = split_outcome(outcome);
        report.formulas.push(TracedFormula {
            field_id: FieldId(*key),
            name: visible[key].clone(),
            version: *version,
            value,
            error,
            steps,
        });
    }
    Ok(report)
}
fn split_outcome(outcome: Result<Option<String>, EvalError>) -> (Option<String>, Option<String>) {
    match outcome {
        Ok(value) => (value, None),
        Err(e) => (None, Some(e.code().into())),
    }
}
