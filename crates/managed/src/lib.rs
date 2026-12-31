//! Managed commands own policy, validation, physical storage, retry receipts and audit/outbox.
pub mod automations;
mod batch;
mod board;
mod reports;
pub use reports::{ReportLibrary, SaveReport, save_report};
mod board_layout;
mod calendar;
mod drill;
mod series;
mod summaries;
pub use series::{Period, TimeSeries};
mod report_parents;
mod timeline;
pub use board_layout::*;
mod grid_layout;
mod history;
pub use grid_layout::*;
pub use history::*;
pub mod publishing;
pub use batch::*;
mod catalog;
mod defaults;
mod dependencies;
pub use defaults::*;
mod formulas;
pub mod jobs;
mod lifecycle;
mod organization;
pub use lifecycle::*;
pub mod relationships;
pub mod sync;
mod variables;
pub use formulas::*;
pub use organization::*;
pub use variables::*;
mod comments;
pub mod layout;
mod models;
mod records;
pub use comments::*;
pub mod related;
mod transaction;
mod validation;
mod values;
use arcavin_domain::*;
use arcavin_metadata::{ServiceError, validate_name};
use arcavin_policy::Actor;
pub use catalog::*;
pub use models::*;
pub use records::*;
use sqlx::{PgPool, Postgres, Row, Transaction};
use transaction::Command;
use uuid::Uuid;
pub use validation::*;

// These identifier constructors accept UUIDs only. Display names never enter SQL strings.
fn physical(id: TableId) -> String {
    format!("workspace.t_{}", id.0.simple())
}
fn column(id: FieldId) -> String {
    format!("f_{}", id.0.simple())
}
pub mod interfaces;
pub mod search;
pub mod views;
