-- One-time manual maintenance script for existing audit_logs rows.
-- Run explicitly during maintenance windows (do NOT run in request paths or on every boot).

-- 1. Backfill previously misclassified /api/staff-portal rows
UPDATE audit_logs
SET module = 'Services',
    entity_type = 'service_invoice',
    description = 'Updated Services (' || COALESCE(entity_label, entity_id) || ')'
WHERE LOWER(module) = 'attendance'
  AND (entity_label ~* '^(SR|MB)-' OR entity_id ~* '^(SR|MB)-');

UPDATE audit_logs
SET action = 'Punched In',
    entity_label = 'Shift',
    description = 'Punched In Attendance (Shift)'
WHERE LOWER(module) = 'attendance'
  AND LOWER(COALESCE(entity_label, entity_id, '')) = 'shift'
  AND action = 'Created';

UPDATE audit_logs
SET action = 'Updated Break',
    entity_label = 'Break',
    description = 'Updated Break Attendance (Break)'
WHERE LOWER(module) = 'attendance'
  AND LOWER(COALESCE(entity_label, entity_id, '')) = 'break'
  AND action = 'Created';

UPDATE audit_logs
SET module = 'Payments',
    entity_type = 'payment',
    description = action || ' Payments (' || COALESCE(entity_label, entity_id) || ')'
WHERE LOWER(module) = 'attendance'
  AND (entity_label ~* '^(PAY|RCPT)-' OR entity_id ~* '^(PAY|RCPT)-');

UPDATE audit_logs
SET module = 'Support',
    entity_type = 'support_ticket',
    description = action || ' Support (' || COALESCE(entity_label, entity_id) || ')'
WHERE LOWER(module) = 'attendance'
  AND (entity_label ~* '^TKT-' OR entity_id ~* '^TKT-');

UPDATE audit_logs
SET module = 'Leave',
    entity_type = 'leave_request',
    description = action || ' Leave (' || COALESCE(entity_label, entity_id) || ')'
WHERE LOWER(module) = 'attendance'
  AND (entity_label ~* '^(LV|LR)-' OR entity_id ~* '^(LV|LR)-');

-- 2. Scrub any top-level password / credential keys previously persisted into audit_logs
UPDATE audit_logs
SET new_value = (
  SELECT jsonb_object_agg(
    key,
    CASE
      WHEN key ~* '(password|passwd|secret|apikey|api_key|refreshtoken|refresh_token|accesstoken|access_token|authtoken|auth_token|^token$|^otp$)'
        THEN to_jsonb('[REDACTED]'::text)
      ELSE value
    END
  )
  FROM jsonb_each(new_value)
)
WHERE new_value IS NOT NULL
  AND jsonb_typeof(new_value) = 'object'
  AND EXISTS (
    SELECT 1
    FROM jsonb_object_keys(new_value) AS k
    WHERE k ~* '(password|passwd|secret|apikey|api_key|refreshtoken|refresh_token|accesstoken|access_token|authtoken|auth_token|^token$|^otp$)'
  );

UPDATE audit_logs
SET old_value = (
  SELECT jsonb_object_agg(
    key,
    CASE
      WHEN key ~* '(password|passwd|secret|apikey|api_key|refreshtoken|refresh_token|accesstoken|access_token|authtoken|auth_token|^token$|^otp$)'
        THEN to_jsonb('[REDACTED]'::text)
      ELSE value
    END
  )
  FROM jsonb_each(old_value)
)
WHERE old_value IS NOT NULL
  AND jsonb_typeof(old_value) = 'object'
  AND EXISTS (
    SELECT 1
    FROM jsonb_object_keys(old_value) AS k
    WHERE k ~* '(password|passwd|secret|apikey|api_key|refreshtoken|refresh_token|accesstoken|access_token|authtoken|auth_token|^token$|^otp$)'
  );
