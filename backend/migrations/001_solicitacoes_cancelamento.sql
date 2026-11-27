-- ============================================================
-- TechBistro - Solicitações de cancelamento com aprovação
-- Migration idempotente: não altera nem remove dados existentes.
-- Execute: node migrations/aplicar.js
-- ============================================================

CREATE TABLE IF NOT EXISTS solicitacoes_cancelamento (
  id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  reserva_id      INT UNSIGNED NOT NULL,
  codigo_reserva  VARCHAR(24) NOT NULL,
  nome_titular    VARCHAR(150) NOT NULL,
  telefone        VARCHAR(20) NOT NULL,
  data_reserva    DATE NOT NULL,
  hora_inicio     TIME NOT NULL,
  hora_fim        TIME NOT NULL,
  -- Apenas os dois últimos dígitos: nunca armazenamos o CPF completo nesta tabela.
  cpf_final       VARCHAR(2) NULL,
  solicitado_em   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  status          ENUM('pendente', 'aprovada', 'recusada') NOT NULL DEFAULT 'pendente',
  decidido_em     TIMESTAMP NULL,
  decidido_por    INT UNSIGNED NULL,
  decisao_motivo  VARCHAR(300) NULL,
  -- Coluna gerada: NULL quando a solicitação não está pendente.
  -- O índice único impede duas pendências para a mesma reserva no próprio banco.
  pendente_unica  TINYINT UNSIGNED GENERATED ALWAYS AS (
                    CASE WHEN status = 'pendente' THEN 1 ELSE NULL END
                  ) STORED,
  CONSTRAINT fk_solicitacao_reserva
    FOREIGN KEY (reserva_id) REFERENCES reservas(id) ON DELETE RESTRICT,
  CONSTRAINT fk_solicitacao_decidente
    FOREIGN KEY (decidido_por) REFERENCES usuarios(id) ON DELETE SET NULL,
  UNIQUE KEY uq_solicitacao_pendente (reserva_id, pendente_unica),
  INDEX idx_solicitacao_status_data (status, solicitado_em),
  INDEX idx_solicitacao_reserva (reserva_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
