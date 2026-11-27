import 'dotenv/config';
import mysql from 'mysql2/promise';

const BASE = process.env.API_URL || 'http://localhost:3001/api';
const CRIADOS = [];
const RESULTADOS = [];

function assert(condicao, descricao) {
  if (!condicao) throw new Error(`Falha: ${descricao}`);
  RESULTADOS.push(`✓ ${descricao}`);
}

async function api(metodo, caminho, { token, body } = {}) {
  const resposta = await fetch(`${BASE}${caminho}`, {
    method: metodo,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = await resposta.json();
  return { status: resposta.status, ...json };
}

async function login(email, senha) {
  const resposta = await api('POST', '/auth/login', { body: { email, senha } });
  assert(resposta.status === 200, `login ${email}`);
  return resposta.data.token;
}

async function criarReserva(cpf, telefone) {
  const data = new Date();
  data.setDate(data.getDate() + 10);
  const dataISO = `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, '0')}-${String(data.getDate()).padStart(2, '0')}`;
  const disponibilidade = await api('GET', `/reservas/disponibilidade?data=${dataISO}&pessoas=2`);
  assert(disponibilidade.status === 200, 'disponibilidade consultada');
  const horario = disponibilidade.data.horarios.find((item) => item.disponivel);
  assert(Boolean(horario), 'existe horário disponível para o teste');

  const resposta = await api('POST', '/reservas', {
    body: {
      data_reserva: dataISO,
      hora_inicio: horario.hora,
      qtd_pessoas: 2,
      nome_completo: 'Teste Cancelamento Seguro',
      telefone,
      cpf,
    },
  });
  assert(resposta.status === 201, 'reserva de teste criada');
  CRIADOS.push({ reservaId: resposta.data.id, codigo: resposta.data.codigo_reserva });
  return resposta.data;
}

function dadosUnicos() {
  const agora = Date.now();
  const cpf = String(agora).slice(-9).padStart(9, '0') + String(Math.floor(Math.random() * 90) + 10);
  const telefone = `119${String(agora).slice(-8)}`;
  const cpfErrado = `${cpf.slice(0, 10)}${(Number(cpf.slice(-1)) + 1) % 10}`;
  return { cpf, cpfErrado, telefone };
}

let conexao;
try {
  // Conexão criada cedo para que a limpeza funcione mesmo se um cenário falhar.
  conexao = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
  });

  const adminToken = await login('admin@techbistro.com.br', 'Admin@123');
  const funcionarioToken = await login('funcio@techbistro.com.br', 'Func@123');

  const { cpf, cpfErrado, telefone } = dadosUnicos();
  const reserva = await criarReserva(cpf, telefone);

  // 1. Consulta pública não devolve CPF e expõe a nova ação.
  const consulta = await api('GET', `/reservas/consulta?termo=${telefone}`);
  assert(consulta.status === 200 && consulta.data.length > 0, 'consulta pública encontrou a reserva');
  const encontrada = consulta.data.find((item) => item.id === reserva.id);
  assert(Boolean(encontrada), 'reserva correta está na consulta');
  assert(!Object.prototype.hasOwnProperty.call(encontrada, 'cpf'), 'consulta pública não devolve o CPF');
  assert(encontrada.pode_solicitar_cancelamento === true, 'consulta libera a solicitação');
  assert(encontrada.pode_cancelar === false, 'consulta não permite cancelamento direto');

  // 2. CPF incorreto bloqueia o envio.
  const errada = await api('POST', `/reservas/${reserva.id}/solicitar-cancelamento`, {
    body: { cpf: cpfErrado, termo: telefone },
  });
  assert(errada.status === 403 && errada.error?.code === 'CPF_INCORRETO', 'CPF incorreto é rejeitado no servidor');

  // 3. CPF correto cria pendência sem cancelar a reserva.
  const correta = await api('POST', `/reservas/${reserva.id}/solicitar-cancelamento`, {
    body: { cpf, termo: telefone },
  });
  assert(correta.status === 201 && correta.data.status === 'pendente', 'CPF correto gera solicitação pendente');
  const solicitacaoId = correta.data.id;
  const durantePendencia = await api('GET', `/reservas/${reserva.id}`, { token: adminToken });
  assert(durantePendencia.data.status !== 'cancelado', 'reserva permanece ativa durante a pendência');

  // 4. Duplicidade bloqueada.
  const duplicada = await api('POST', `/reservas/${reserva.id}/solicitar-cancelamento`, {
    body: { cpf, termo: telefone },
  });
  assert(duplicada.status === 409 && duplicada.error?.code === 'SOLICITACAO_PENDENTE', 'solicitação duplicada é bloqueada');

  const listaPendentes = await api('GET', '/solicitacoes-cancelamento?status=pendente', {
    token: adminToken,
  });
  assert(
    listaPendentes.status === 200 && listaPendentes.data.some((item) => item.id === solicitacaoId),
    'painel admin lista a solicitação pendente',
  );

  // 5. Requisições externas não cancelam.
  const antiga = await api('PATCH', `/reservas/${reserva.id}/cancelar-publico`, {
    body: { termo: telefone },
  });
  assert(
    antiga.status === 403 && antiga.error?.code === 'CANCELAMENTO_DIRETO_BLOQUEADO',
    'endpoint antigo de cancelamento público é bloqueado explicitamente',
  );
  const semToken = await api('PATCH', `/solicitacoes-cancelamento/${solicitacaoId}/aprovar`, {
    body: {},
  });
  assert(semToken.status === 401, 'aprovação sem token é bloqueada');
  const semPermissao = await api('PATCH', `/solicitacoes-cancelamento/${solicitacaoId}/aprovar`, {
    token: funcionarioToken,
    body: {},
  });
  assert(semPermissao.status === 403, 'funcionário não pode aprovar');

  // 6. Aprovação cancela a reserva e registra o responsável.
  const aprovada = await api('PATCH', `/solicitacoes-cancelamento/${solicitacaoId}/aprovar`, {
    token: adminToken,
    body: { motivo: 'Verificação automatizada' },
  });
  assert(aprovada.status === 200 && aprovada.data.status === 'aprovada', 'admin aprovou a solicitação');
  assert(Boolean(aprovada.data.decidido_em), 'data/hora da decisão foi registrada');
  assert(/Administrador/i.test(aprovada.data.decidido_por_nome || ''), 'administrador responsável foi registrado');
  const aposAprovacao = await api('GET', `/reservas/${reserva.id}`, { token: adminToken });
  assert(aposAprovacao.data.status === 'cancelado', 'aprovação cancelou a reserva');

  // 7. Recusa mantém a reserva ativa.
  const segundo = dadosUnicos();
  const reserva2 = await criarReserva(segundo.cpf, segundo.telefone);
  const pedido2 = await api('POST', `/reservas/${reserva2.id}/solicitar-cancelamento`, {
    body: { cpf: segundo.cpf },
  });
  assert(pedido2.status === 201, 'segunda solicitação criada apenas com CPF no corpo');
  const recusada = await api('PATCH', `/solicitacoes-cancelamento/${pedido2.data.id}/recusar`, {
    token: adminToken,
    body: { motivo: 'Verificação automatizada' },
  });
  assert(recusada.status === 200 && recusada.data.status === 'recusada', 'admin recusou a solicitação');
  const aposRecusa = await api('GET', `/reservas/${reserva2.id}`, { token: adminToken });
  assert(aposRecusa.data.status !== 'cancelado', 'recusa manteve a reserva ativa');

  // 8. Auditoria das duas decisões.
  const [logs] = await conexao.execute(
    `SELECT COUNT(*) AS total FROM logs_auditoria
      WHERE referencia IN (?, ?)
        AND acao IN ('Solicitação de cancelamento aprovada', 'Solicitação de cancelamento recusada')`,
    [reserva.codigo_reserva, reserva2.codigo_reserva],
  );
  assert(Number(logs[0].total) === 2, 'auditoria registrou aprovação e recusa');

  const listaHistorico = await api('GET', '/solicitacoes-cancelamento?status=historico', {
    token: adminToken,
  });
  const idsHistorico = listaHistorico.data.map((item) => item.id);
  assert(
    listaHistorico.status === 200 && idsHistorico.includes(solicitacaoId) && idsHistorico.includes(pedido2.data.id),
    'painel admin lista aprovações e recusas no histórico',
  );

  console.log(RESULTADOS.join('\n'));
  console.log('\nTodos os cenários passaram.');
} catch (erro) {
  console.error(RESULTADOS.join('\n'));
  console.error(`\n${erro.message}`);
  process.exitCode = 1;
} finally {
  if (conexao) {
    for (const item of CRIADOS) {
      await conexao.execute('DELETE FROM solicitacoes_cancelamento WHERE reserva_id = ?', [item.reservaId]);
      await conexao.execute('DELETE FROM logs_auditoria WHERE referencia = ?', [item.codigo]);
      const [linhas] = await conexao.execute('SELECT cliente_id FROM reservas WHERE id = ?', [item.reservaId]);
      await conexao.execute('DELETE FROM reservas WHERE id = ?', [item.reservaId]);
      if (linhas[0]) await conexao.execute('DELETE FROM clientes WHERE id = ?', [linhas[0].cliente_id]);
    }
    await conexao.end();
  }
}
