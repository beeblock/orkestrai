/** SQLite metadata projections, used only through scoped ORM queries with bound values. */
export const HUMAN_REPLY_SQL = "CASE WHEN author_kind = 'owner' AND json_valid(meta_json) THEN COALESCE(json_type(meta_json, '$.humanReply'), '') = 'object' ELSE 0 END";
export const OPERATIONAL_FAILURE_SQL = "CASE WHEN json_valid(meta_json) THEN COALESCE(json_type(meta_json, '$.operationalFailure'), '') = 'object' ELSE 0 END";
export const REPLY_SOURCE_SQL = "COALESCE(CASE WHEN json_valid(meta_json) THEN json_extract(meta_json, '$.operationalFailure.sourceId') END, reply_to_id, CASE WHEN json_valid(meta_json) THEN substr(json_extract(meta_json, '$.structuredReply'), -36) END)";
