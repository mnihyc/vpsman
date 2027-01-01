//! Session tables search the retained rows. Current rosters, used to
//! identify live connections and review operator actions, are read separately.
use super::{invalid, read_page, EvidencePage, EvidenceRequest, Scope};
use crate::{
    model::{GatewaySessionView, OperatorSessionView},
    repository::Repository,
    repository_auth::{operator_session_view, OPERATOR_SIGN_IN},
    repository_gateway_sessions::gateway_session_view,
    ApiError,
};
use sqlx::QueryBuilder;
use uuid::Uuid;

impl Repository {
    pub(crate) async fn gateway_history(
        &self,
        request: EvidenceRequest,
    ) -> Result<EvidencePage<GatewaySessionView>, ApiError> {
        let sql = QueryBuilder::new(
            r#"
        WITH records AS NOT MATERIALIZED (
            SELECT s.id,s.gateway_id,s.client_id,s.noise_public_key_hex,
              host(s.remote_ip) AS remote_ip,s.internal_build_number,c.display_name,
              COALESCE(s.agent_version,'') AS agent_version,s.status,s.status AS state,
              s.started_at AS connected,s.last_seen_at AS last_activity,
              s.started_at::text AS started_at,s.last_seen_at::text AS last_seen_at,
              s.ended_at::text AS ended_at,s.end_reason,
              concat_ws(' ',s.id,s.client_id,c.display_name,s.gateway_id,s.status,
                CASE WHEN s.status='active' THEN 'connected' END,
                host(s.remote_ip),s.agent_version,s.internal_build_number,s.end_reason,
                replace(s.end_reason,'_',' ')) AS search_text
            FROM gateway_sessions s JOIN visible_clients c ON s.client_id=c.id
        )"#,
        );
        read_page(self, Scope::Gateway, sql, request, gateway_session_view).await
    }

    pub(crate) async fn session_history(
        &self,
        request: EvidenceRequest,
        current: Uuid,
    ) -> Result<EvidencePage<OperatorSessionView>, ApiError> {
        if request.client_ids.is_some() {
            return Err(invalid(
                "Operator sessions belong to accounts. Remove the server filter.",
            ));
        }
        let mut sql = QueryBuilder::new(
            "WITH sessions AS (SELECT s.id,s.operator_id,o.username AS operator_username,
            o.role AS operator_role, CASE WHEN s.revoked_at IS NOT NULL THEN 'ended'
            WHEN s.refresh_expires_at<=now() THEN 'expired' WHEN s.id=",
        );
        sql.push_bind(current).push(r#" THEN 'this browser' WHEN s.expires_at<=now() THEN 'idle' ELSE 'active' END AS state,
            s.created_at AS renewed,s.refresh_expires_at AS ends,
            s.created_at::text AS created_at,s.expires_at::text AS expires_at,
            s.refresh_expires_at::text AS refresh_expires_at,s.revoked_at::text AS revoked_at,"#)
            .push(OPERATOR_SIGN_IN).push("->>'remote_ip' AS sign_in_ip,")
            .push(OPERATOR_SIGN_IN).push(r#"->>'user_agent' AS sign_in_user_agent
            FROM operator_sessions s JOIN operators o ON o.id=s.operator_id
        ), records AS NOT MATERIALIZED (
            SELECT sessions.*,
                   concat_ws(' ',id,operator_id,operator_username,operator_role,state,
                     sign_in_ip,sign_in_user_agent) AS search_text
            FROM sessions
        )"#);
        read_page(self, Scope::OperatorSession, sql, request, |row| {
            operator_session_view(row, current)
        })
        .await
    }
}
