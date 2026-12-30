-- Safe, idempotent migration adding dedicated Remarks permissions to the RBAC matrix
INSERT INTO permissions (code, name, description, module, created_date)
VALUES
  (
    'remarks:view',
    'View 10-Day Recall Remarks',
    'View post-service recall remarks and staff remark history',
    'contracts',
    EXTRACT(EPOCH FROM NOW())::BIGINT
  ),
  (
    'remarks:edit',
    'Manage & Close Remarks',
    'Close/classify recall remarks and configure the recycle remark window',
    'contracts',
    EXTRACT(EPOCH FROM NOW())::BIGINT
  )
ON CONFLICT (code) DO NOTHING;

-- Backfill role_permissions for ADMINISTRATOR and roles holding complaints:view / complaints:edit
INSERT INTO role_permissions (role_id, permission_id)
SELECT DISTINCT rp.role_id, p_new.permission_id
FROM role_permissions rp
JOIN permissions p_old ON p_old.permission_id = rp.permission_id
JOIN permissions p_new ON p_new.code = CASE p_old.code
  WHEN 'complaints:view' THEN 'remarks:view'
  WHEN 'complaints:edit' THEN 'remarks:edit'
END
ON CONFLICT (role_id, permission_id) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.role_id, p.permission_id
FROM roles r
JOIN permissions p ON p.code IN ('remarks:view', 'remarks:edit')
WHERE UPPER(r.name) = 'ADMINISTRATOR'
ON CONFLICT (role_id, permission_id) DO NOTHING;
