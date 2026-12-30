SELECT COUNT(CASE WHEN m.copies > 1 THEN 1 END) AS duplicate_memberships,
       COUNT(DISTINCT CASE WHEN EXISTS (
         SELECT 1 FROM user_roles other_role
         WHERE other_role.user_id=m.user_id AND other_role.deleted_at IS NULL
           AND BINARY other_role.role <> BINARY m.role
       ) THEN m.user_id END) AS mixed_role_users
FROM (
  SELECT ur.kindergarten_id,ur.user_id,ur.role,COUNT(*) AS copies
  FROM user_roles ur JOIN kindergartens k ON k.id=ur.kindergarten_id
  WHERE k.app_channel='dedicated' AND ur.deleted_at IS NULL
    AND ur.role IN ('teacher','parent')
  GROUP BY ur.kindergarten_id,ur.user_id,ur.role
) AS m;
