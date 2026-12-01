import { query } from '../config/db.js';
import { labelStatusSolicitacao } from '../utils/format.js';

const SELECT_SOLICITACAO = `
  SELECT s.*, u.nome AS decidido_por_nome
    FROM solicitacoes_cancelamento s
    LEFT JOIN usuarios u ON u.id = s.decidido_por
`;

/** Remove a coluna técnica usada no índice único e normaliza os dados para a API. */
export function formatarSolicitacao(solicitacao) {
  if (!solicitacao) return null;
  const { pendente_unica: _pendenteUnica, ...dados } = solicitacao;
  return {
    ...dados,
    id: Number(dados.id),
    reserva_id: Number(dados.reserva_id),
    data_reserva: String(dados.data_reserva).slice(0, 10),
    hora_inicio: String(dados.hora_inicio).slice(0, 5),
    hora_fim: String(dados.hora_fim).slice(0, 5),
    status_label: labelStatusSolicitacao(dados.status),
  };
}

export const solicitacaoCancelamentoRepository = {
  async listar({ status = null, limite = 200 } = {}) {
    const condicoes = [];
    const parametros = [];
    if (status === 'historico') {
      condicoes.push("s.status IN ('aprovada', 'recusada')");
    } else if (status) {
      condicoes.push('s.status = ?');
      parametros.push(status);
    }
    const where = condicoes.length ? `WHERE ${condicoes.join(' AND ')}` : '';
    const linhas = await query(
      `${SELECT_SOLICITACAO} ${where}
        ORDER BY (s.status = 'pendente') DESC, s.solicitado_em DESC, s.id DESC
        LIMIT ?`,
      [...parametros, Number(limite)],
    );
    return linhas.map(formatarSolicitacao);
  },

  async buscarPorId(id, connection = null) {
    if (connection) {
      const [linhas] = await connection.execute(`${SELECT_SOLICITACAO} WHERE s.id = ? LIMIT 1`, [id]);
      return linhas[0] || null;
    }
    const linhas = await query(`${SELECT_SOLICITACAO} WHERE s.id = ? LIMIT 1`, [id]);
    return linhas[0] || null;
  },

  /** Bloqueia a linha para decisão concorrente. */
  async buscarPorIdParaAtualizar(id, connection) {
    const [linhas] = await connection.execute(
      `${SELECT_SOLICITACAO} WHERE s.id = ? LIMIT 1 FOR UPDATE`,
      [id],
    );
    return linhas[0] || null;
  },

  async buscarPendentePorReserva(reservaId, connection) {
    const [linhas] = await connection.execute(
      `${SELECT_SOLICITACAO} WHERE s.reserva_id = ? AND s.status = 'pendente' LIMIT 1 FOR UPDATE`,
      [reservaId],
    );
    return linhas[0] || null;
  },

  /** Status mais recente por reserva, usado na consulta pública. */
  async listarStatusPorReservas(ids) {
    if (!ids.length) return [];
    const placeholders = ids.map(() => '?').join(', ');
    return query(
      `SELECT s.reserva_id, s.status, s.solicitado_em
         FROM solicitacoes_cancelamento s
        WHERE s.reserva_id IN (${placeholders})
        ORDER BY FIELD(s.status, 'pendente', 'aprovada', 'recusada'), s.solicitado_em DESC`,
      ids.map((id) => Number(id)),
    );
  },

  async criar(
    {
      reserva_id,
      codigo_reserva,
      nome_titular,
      telefone,
      data_reserva,
      hora_inicio,
      hora_fim,
      cpf_final,
    },
    connection,
  ) {
    const [result] = await connection.execute(
      `INSERT INTO solicitacoes_cancelamento
        (reserva_id, codigo_reserva, nome_titular, telefone, data_reserva,
         hora_inicio, hora_fim, cpf_final, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pendente')`,
      [
        reserva_id,
        codigo_reserva,
        nome_titular,
        telefone,
        data_reserva,
        hora_inicio,
        hora_fim,
        cpf_final,
      ],
    );
    return result.insertId;
  },

  async decidir(id, { status, decididoPor, motivo }, connection) {
    const [result] = await connection.execute(
      `UPDATE solicitacoes_cancelamento
          SET status = ?, decidido_por = ?, decidido_em = CURRENT_TIMESTAMP, decisao_motivo = ?
        WHERE id = ? AND status = 'pendente'`,
      [status, decididoPor, motivo || null, id],
    );
    return result.affectedRows > 0;
  },

  async contarPorReserva(reservaId, connection = null) {
    if (connection) {
      const [linhas] = await connection.execute(
        'SELECT COUNT(*) AS total FROM solicitacoes_cancelamento WHERE reserva_id = ?',
        [reservaId],
      );
      return Number(linhas[0].total);
    }
    const linhas = await query(
      'SELECT COUNT(*) AS total FROM solicitacoes_cancelamento WHERE reserva_id = ?',
      [reservaId],
    );
    return Number(linhas[0].total);
  },
};
