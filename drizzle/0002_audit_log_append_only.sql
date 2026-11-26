REVOKE UPDATE, DELETE, TRUNCATE ON trust.audit_log FROM niyog_app;--> statement-breakpoint
CREATE FUNCTION trust.audit_log_reject_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'trust.audit_log is append-only (% rejected)', TG_OP USING ERRCODE = '42501';
END $$;--> statement-breakpoint
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON trust.audit_log
  FOR EACH ROW EXECUTE FUNCTION trust.audit_log_reject_change();
