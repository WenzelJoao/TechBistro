-- Ajusta restrição de capacidade de mesas para permitir mesas grandes.
-- Idempotente para MySQL 8.0+.

SET @existe := (
  SELECT COUNT(*)
    FROM information_schema.TABLE_CONSTRAINTS
   WHERE CONSTRAINT_SCHEMA = DATABASE()
     AND TABLE_NAME = 'mesas'
     AND CONSTRAINT_NAME = 'chk_mesa_capacidade'
     AND CONSTRAINT_TYPE = 'CHECK'
);

SET @drop_sql := IF(@existe > 0, 'ALTER TABLE mesas DROP CHECK chk_mesa_capacidade', 'SELECT 1');
PREPARE stmt_drop FROM @drop_sql;
EXECUTE stmt_drop;
DEALLOCATE PREPARE stmt_drop;

SET @existe_novo := (
  SELECT COUNT(*)
    FROM information_schema.TABLE_CONSTRAINTS
   WHERE CONSTRAINT_SCHEMA = DATABASE()
     AND TABLE_NAME = 'mesas'
     AND CONSTRAINT_NAME = 'chk_mesa_capacidade'
     AND CONSTRAINT_TYPE = 'CHECK'
);

SET @add_sql := IF(@existe_novo = 0, 'ALTER TABLE mesas ADD CONSTRAINT chk_mesa_capacidade CHECK (capacidade >= 1)', 'SELECT 1');
PREPARE stmt_add FROM @add_sql;
EXECUTE stmt_add;
DEALLOCATE PREPARE stmt_add;
