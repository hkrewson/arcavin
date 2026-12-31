//! Fail-closed policy intersection: membership × table grant × token ceiling.
use arcavin_domain::{Action, PrincipalId, Role, TableId, TokenId, WorkspaceId};

#[derive(Clone, Debug)]
pub struct Actor {
    pub principal_id: PrincipalId,
    pub workspace_id: WorkspaceId,
    pub token_id: TokenId,
    pub role: Role,
    pub scopes: Vec<Action>,
    pub table_ids: Option<Vec<TableId>>,
}

pub fn role_allows(role: Role, action: Action) -> bool {
    match role {
        Role::Owner => true,
        Role::Editor => matches!(
            action,
            Action::WorkspaceRead | Action::TableRead | Action::TableWrite
        ),
        Role::Viewer => matches!(action, Action::WorkspaceRead | Action::TableRead),
    }
}

pub fn allows(
    actor: &Actor,
    workspace: WorkspaceId,
    table: Option<TableId>,
    grants: &[Action],
    action: Action,
) -> bool {
    if actor.workspace_id != workspace
        || !actor.scopes.contains(&action)
        || !role_allows(actor.role, action)
    {
        return false;
    }
    match action {
        Action::WorkspaceRead => table.is_none(),
        Action::WorkspaceManage => table.is_none() && actor.table_ids.is_none(),
        _ => {
            let Some(table) = table else {
                return false;
            };
            if actor
                .table_ids
                .as_ref()
                .is_some_and(|ids| !ids.contains(&table))
            {
                return false;
            }
            actor.role == Role::Owner || grants.contains(&action)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn actor(role: Role) -> Actor {
        Actor {
            principal_id: PrincipalId::new(),
            workspace_id: WorkspaceId::new(),
            token_id: TokenId::new(),
            role,
            scopes: Action::ALL.to_vec(),
            table_ids: None,
        }
    }
    #[test]
    fn roles_cannot_be_elevated_by_grants() {
        for role in [Role::Owner, Role::Editor, Role::Viewer] {
            let a = actor(role);
            let t = TableId::new();
            assert_eq!(
                allows(
                    &a,
                    a.workspace_id,
                    Some(t),
                    &Action::ALL,
                    Action::TableWrite
                ),
                role != Role::Viewer
            );
            assert_eq!(
                allows(
                    &a,
                    a.workspace_id,
                    Some(t),
                    &Action::ALL,
                    Action::TableSchema
                ),
                role == Role::Owner
            );
        }
    }
    #[test]
    fn grants_are_required_for_nonowners() {
        let a = actor(Role::Editor);
        assert!(!allows(
            &a,
            a.workspace_id,
            Some(TableId::new()),
            &[],
            Action::TableRead
        ));
    }
    #[test]
    fn workspace_and_token_scopes_are_boundaries_even_for_owner() {
        let mut a = actor(Role::Owner);
        let t = TableId::new();
        assert!(!allows(
            &a,
            WorkspaceId::new(),
            None,
            &[],
            Action::WorkspaceRead
        ));
        a.table_ids = Some(vec![t]);
        assert!(!allows(
            &a,
            a.workspace_id,
            None,
            &[],
            Action::WorkspaceManage
        ));
        assert!(!allows(
            &a,
            a.workspace_id,
            Some(TableId::new()),
            &[],
            Action::TableRead
        ));
        a.scopes = vec![Action::TableRead];
        assert!(!allows(
            &a,
            a.workspace_id,
            Some(t),
            &Action::ALL,
            Action::TableWrite
        ));
        assert!(allows(&a, a.workspace_id, Some(t), &[], Action::TableRead));
    }
}
