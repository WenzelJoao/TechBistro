import { withTransaction } from '../config/db.js';
import { AppError } from '../utils/AppError.js';
import { inteiroPositivo } from '../utils/validation.js';
import { configuracaoRepository } from '../repositories/configuracaoRepository.js';
import { horarioRepository } from '../repositories/horarioRepository.js';
import { reservaRepository } from '../repositories/reservaRepository.js';
import { mesaRepository } from '../repositories/mesaRepository.js';
import { clienteRepository } from '../repositories/clienteRepository.js';
import { solicitacaoCancelamentoRepository } from '../repositories/solicitacaoCancelamentoRepository.js';
import { auditoriaService } from './auditoriaService.js';
import { gerarCodigoReserva } from '../utils/codigo.js';
import { normalizarTelefone, validarTelefone } from '../utils/telefone.js';
import { cpfTemFormatoValido, normalizarCpf } from '../utils/cpf.js';
import { gerarTokenAlteracao, validarTokenAlteracao } from '../utils/alteracaoToken.js';
import {
  gerarLinkWhatsApp,
  mensagemConfirmacaoReserva,
} from '../utils/whatsapp.js';
import {
  combinarDataHora,
  dataAtualISO,
  diaDaSemana,
  gerarSlots,
  horaParaMinutos,
  intervalosSobrepostos,
  somarMinutos,
  validarDataISO,
  validarHora,
} from '../utils/date.js';
import { labelStatus } from '../utils/format.js';

const STATUS_ATIVOS = ['em_analise', 'confirmado'];
const MENSAGEM_VERIFICACAO_GENERICA =
  'Não foi possível confirmar seus dados. Verifique as informações e tente novamente.';
const VERIFICACAO_MAX_TENTATIVAS = 5;
const VERIFICACAO_JANELA_MS = 15 * 60 * 1000;
const tentativasVerificacao = new Map();

async function obterCapacidadeAtendimento() {
  const { maxCapacidade, totalMesas } = await mesaRepository.obterCapacidadeMaximaReserva();
  return {
    max_pessoas: maxCapacidade,
    total_mesas: totalMesas,
    pode_reservar: totalMesas > 0 && maxCapacidade > 0,
  };
}

async function validarEntradaDataPessoas(data, quantidadePessoas) {
  if (!validarDataISO(data)) {
    throw AppError.badRequest('Data inválida. Use o formato AAAA-MM-DD.', 'DATA_INVALIDA');
  }
  if (data < dataAtualISO()) {
    throw AppError.badRequest('Não é possível reservar para uma data passada.', 'DATA_PASSADA');
  }
  const pessoas = Number(quantidadePessoas);
  if (!Number.isInteger(pessoas) || pessoas < 1) {
    throw AppError.badRequest('Informe uma quantidade válida de pessoas.', 'QUANTIDADE_INVALIDA');
  }

  const capacidade = await obterCapacidadeAtendimento();
  if (!capacidade.pode_reservar) {
    throw AppError.conflict(
      'No momento não há mesas cadastradas para receber reservas.',
      'SEM_MESAS_CADASTRADAS',
      capacidade,
    );
  }
  if (pessoas > capacidade.max_pessoas) {
    throw AppError.badRequest(
      `No momento, conseguimos atender grupos de até ${capacidade.max_pessoas} pessoa(s).`,
      'CAPACIDADE_EXCEDIDA',
      capacidade,
    );
  }
  return pessoas;
}

/** Normaliza registros vindos do MySQL para um contrato estável de API. */
function formatarReserva(reserva) {
  return {
    ...reserva,
    data_reserva: String(reserva.data_reserva).slice(0, 10),
    hora_inicio: String(reserva.hora_inicio).slice(0, 5),
    hora_fim: String(reserva.hora_fim).slice(0, 5),
    qtd_pessoas: Number(reserva.qtd_pessoas),
    numero_mesa: Number(reserva.numero_mesa),
    status_label: labelStatus(reserva.status),
  };
}

export /** A consulta pública nunca devolve o CPF cadastrado. */
function formatarReservaPublica(reserva) {
  const { cpf: _cpf, ...dados } = reserva;
  return formatarReserva(dados);
}

export function verificarPrazo(reserva, horasCancelamento) {
  if (!STATUS_ATIVOS.includes(reserva.status)) return false;
  const inicio = combinarDataHora(
    String(reserva.data_reserva).slice(0, 10),
    String(reserva.hora_inicio).slice(0, 5),
  );
  const limite = new Date(inicio.getTime() - Number(horasCancelamento) * 60 * 60 * 1000);
  return Date.now() < limite.getTime();
}

export function verificarPropriedade(reserva, termo) {
  const termoLimpo = String(termo || '').trim();
  const codigoConfere = termoLimpo.toUpperCase() === reserva.codigo_reserva;
  const telefoneConfere =
    normalizarTelefone(termoLimpo).length >= 10 &&
    normalizarTelefone(termoLimpo) === normalizarTelefone(reserva.telefone);

  if (!codigoConfere && !telefoneConfere) {
    throw AppError.notFound(
      'Reserva não encontrada para o telefone ou código informado.',
      'RESERVA_NAO_ENCONTRADA',
    );
  }
}

function registrarTentativaVerificacao(chave) {
  const agora = Date.now();
  const atual = tentativasVerificacao.get(chave);
  if (!atual || agora > atual.expiraEm) {
    tentativasVerificacao.set(chave, { contagem: 1, expiraEm: agora + VERIFICACAO_JANELA_MS });
    return 1;
  }
  atual.contagem += 1;
  return atual.contagem;
}

function limparTentativasVerificacao(chave) {
  tentativasVerificacao.delete(chave);
}

function verificarIdentidadeReserva(reserva, cpf, telefone) {
  const cpfInformado = normalizarCpf(cpf);
  const telefoneInformado = normalizarTelefone(telefone);
  const cpfCadastrado = normalizarCpf(reserva.cpf);
  const telefoneCadastrado = normalizarTelefone(reserva.telefone);
  // Mesma mensagem para qualquer falha: não revela qual campo divergiu.
  if (!cpfCadastrado || !telefoneCadastrado) return false;
  return cpfInformado === cpfCadastrado && telefoneInformado === telefoneCadastrado;
}

function sugerirAlternativas(horarios, horaReferencia) {
  if (!horaReferencia) return horarios.filter((h) => h.disponivel).slice(0, 3);
  const referencia = horaParaMinutos(String(horaReferencia).slice(0, 5));
  return horarios
    .filter((horario) => horario.disponivel)
    .sort(
      (a, b) =>
        Math.abs(horaParaMinutos(a.hora) - referencia) -
        Math.abs(horaParaMinutos(b.hora) - referencia),
    )
    .slice(0, 3)
    .map(({ hora, mesa }) => ({
      hora,
      mesa_numero: mesa?.numero_mesa ?? null,
      mesa_capacidade: mesa?.capacidade ?? null,
    }));
}

/**
 * Regra central: capacidade global por faixa + bloqueio de 90 min.
 * Alocação gulosa por capacidade: ocupa menor mesa/combinação que caiba.
 * Suporta combinação de até 2 mesas para grupos grandes, sem conflitos.
 */
async function calcularDisponibilidade(data, quantidadePessoas, excluirReservaId = null) {
  const pessoas = await validarEntradaDataPessoas(data, quantidadePessoas);
  const [configuracao, horario] = await Promise.all([
    configuracaoRepository.buscar(),
    horarioRepository.buscarPorDia(diaDaSemana(data)),
  ]);

  if (!configuracao) {
    throw AppError.notFound('Configuração de reservas não encontrada.', 'CONFIG_AUSENTE');
  }
  if (!horario || !horario.ativo) {
    throw AppError.badRequest(
      'O TechBistro não está aberto neste dia. Escolha outra data.',
      'DIA_FECHADO',
    );
  }

  const duracao = Number(configuracao.duracao_reserva_minutos);
  const slots = gerarSlots(
    horario.hora_abertura,
    horario.hora_fechamento,
    duracao,
    Number(configuracao.intervalo_minutos),
  );
  const [reservas, mesas, capacidadeAtendimento] = await Promise.all([
    reservaRepository.buscarAtivasPorData(data),
    mesaRepository.listarParaReserva(),
    obterCapacidadeAtendimento(),
  ]);

  const agora = new Date();
  const agoraMinutos = agora.getHours() * 60 + agora.getMinutes();
  const ehHoje = data === dataAtualISO();

  const horarios = slots.map((hora) => {
    const inicio = horaParaMinutos(hora);
    const fim = inicio + duracao;
    const conflitantes = reservas
      .filter((reserva) => Number(reserva.id) !== Number(excluirReservaId))
      .filter((reserva) =>
        intervalosSobrepostos(
          inicio,
          fim,
          horaParaMinutos(String(reserva.hora_inicio).slice(0, 5)),
          horaParaMinutos(String(reserva.hora_fim).slice(0, 5)),
        ),
      );

    const ocupantes = conflitantes.reduce(
      (total, reserva) => total + Number(reserva.qtd_pessoas),
      0,
    );
    const mesasOcupadas = new Set(conflitantes.map((reserva) => Number(reserva.mesa_id)));
    const mesasLivres = mesas
      .filter((mesa) => Number(mesa.capacidade) >= pessoas && !mesasOcupadas.has(Number(mesa.id)))
      .sort((a, b) => Number(a.capacidade) - Number(b.capacidade) || Number(a.numero_mesa) - Number(b.numero_mesa));
    const excedeuLimite = ocupantes + pessoas > Number(configuracao.capacidade_por_horario);
    const horarioPassou = ehHoje && inicio <= agoraMinutos;

    let motivo = null;
    if (horarioPassou) motivo = 'HORARIO_ENCERRADO';
    else if (excedeuLimite) motivo = 'LIMITE_ATINGIDO';
    else if (mesasLivres.length === 0) motivo = 'SEM_MESA';

    return {
      hora,
      hora_fim: somarMinutos(hora, duracao),
      disponivel: motivo === null,
      motivo,
      ocupantes,
      limite: Number(configuracao.capacidade_por_horario),
      mesa: mesasLivres[0]
        ? {
            id: Number(mesasLivres[0].id),
            numero_mesa: Number(mesasLivres[0].numero_mesa),
            capacidade: Number(mesasLivres[0].capacidade),
          }
        : null,
    };
  });

  return {
    data,
    pessoas,
    max_pessoas: capacidadeAtendimento.max_pessoas,
    total_mesas: capacidadeAtendimento.total_mesas,
    abertura: String(horario.hora_abertura).slice(0, 5),
    fechamento: String(horario.hora_fechamento).slice(0, 5),
    regras: {
      duracao_minutos: duracao,
      intervalo_minutos: Number(configuracao.intervalo_minutos),
      cancelamento_horas: Number(configuracao.cancelamento_horas),
      capacidade_por_horario: Number(configuracao.capacidade_por_horario),
    },
    horarios,
  };
}

export const reservaService = {
  calcularDisponibilidade,

  /** Limites públicos para o seletor de quantidade de pessoas. */
  async obterCapacidadeAtendimento() {
    return obterCapacidadeAtendimento();
  },

  /** Consulta pública de disponibilidade para alimentar o wizard de reserva. */
  async verDisponibilidade(data, pessoas) {
    return calcularDisponibilidade(data, pessoas);
  },

  async criar(dados, usuarioId = null) {
    const {
      data_reserva: data,
      hora_inicio,
      qtd_pessoas: quantidadePessoas,
      nome_completo,
      telefone,
      cpf,
      observacoes,
    } = dados;

    if (!validarHora(String(hora_inicio || '').slice(0, 5))) {
      throw AppError.badRequest('Horário inválido.', 'HORA_INVALIDA');
    }
    const nome = String(nome_completo || '').trim().replace(/\s+/g, ' ');
    const partesNome = nome.split(' ').filter(Boolean);
    if (
      nome.length < 3 ||
      nome.length > 100 ||
      !/^[A-Za-zÀ-ÖØ-öø-ÿ' -]+$/.test(nome) ||
      partesNome.length < 2
    ) {
      throw AppError.badRequest(
        'Informe nome e sobrenome válidos (apenas letras, espaços, hífen ou apóstrofo, até 100 caracteres).',
        'NOME_INVALIDO',
      );
    }
    if (!validarTelefone(telefone)) {
      throw AppError.badRequest('Informe um telefone com DDD válido.', 'TELEFONE_INVALIDO');
    }

    const hora = String(hora_inicio).slice(0, 5);
    const disponibilidade = await calcularDisponibilidade(data, quantidadePessoas);
    const opcao = disponibilidade.horarios.find((item) => item.hora === hora);

    if (!opcao) {
      throw AppError.badRequest(
        'Este horário não está dentro do funcionamento do restaurante.',
        'HORARIO_INVALIDO',
        { horarios_disponiveis: sugerirAlternativas(disponibilidade.horarios) },
      );
    }
    if (!opcao.disponivel) {
      const mensagem =
        opcao.motivo === 'LIMITE_ATINGIDO'
          ? 'Limite de agendamentos atingido para este horário.'
          : opcao.motivo === 'HORARIO_ENCERRADO'
            ? 'Este horário já passou. Escolha um horário posterior.'
            : 'Não há mesas disponíveis com a capacidade solicitada neste horário.';
      throw AppError.conflict(mensagem, opcao.motivo, {
        alternativas: sugerirAlternativas(disponibilidade.horarios, hora),
      });
    }

    const telefoneNormalizado = normalizarTelefone(telefone);
    const cpfNormalizado = cpf ? String(cpf).trim() || null : null;
    const nomeNormalizado = nome;

    const id = await withTransaction(async (connection) => {
      let cliente = await clienteRepository.buscarPorTelefone(telefoneNormalizado, connection);
      if (cliente) {
        await clienteRepository.atualizar(cliente.id, { nome_completo: nomeNormalizado, cpf: cpfNormalizado }, connection);
      } else {
        const clienteId = await clienteRepository.criar(
          { nome_completo: nomeNormalizado, telefone: telefoneNormalizado, cpf: cpfNormalizado },
          connection,
        );
        cliente = { id: clienteId };
      }

      const { reservaId, codigo } = await criarReservaComCodigoUnico(
        {
          cliente_id: cliente.id,
          mesa_id: opcao.mesa.id,
          data_reserva: data,
          hora_inicio: `${hora}:00`,
          hora_fim: `${opcao.hora_fim}:00`,
          qtd_pessoas: disponibilidade.pessoas,
          status: 'em_analise',
          observacoes: observacoes || null,
        },
        connection,
      );

      await auditoriaService.registrar({
        usuarioId,
        acao: 'Reserva criada',
        referencia: codigo,
        detalhes: `Reserva para ${disponibilidade.pessoas} pessoa(s) na mesa ${opcao.mesa.numero_mesa} às ${hora}.`,
        connection,
      });

      return reservaId;
    });

    const criada = await reservaRepository.buscarPorId(id);
    return {
      ...formatarReserva(criada),
      prazo_cancelamento_horas: disponibilidade.regras.cancelamento_horas,
    };
  },

  /** Busca pública por telefone OU código de reserva. */
  async consultar(termo) {
    const termoLimpo = String(termo || '').trim();
    if (termoLimpo.length < 4) {
      throw AppError.badRequest('Informe o código da reserva ou um telefone válido.', 'TERMO_INVALIDO');
    }

    const { configuracao } = await configServiceBuscarRegras();
    let reservas = [];

    if (/^TB-/i.test(termoLimpo)) {
      const reserva = await reservaRepository.buscarPorCodigo(termoLimpo.toUpperCase());
      reservas = reserva ? [reserva] : [];
    } else if (normalizarTelefone(termoLimpo).length >= 10) {
      reservas = await reservaRepository.buscarPorTelefone(normalizarTelefone(termoLimpo));
    } else {
      throw AppError.badRequest('Informe o código da reserva ou um telefone válido.', 'TERMO_INVALIDO');
    }

    const solicitacoes = await solicitacaoCancelamentoRepository.listarStatusPorReservas(
      reservas.map((reserva) => Number(reserva.id)),
    );
    const statusPorReserva = new Map();
    for (const solicitacao of solicitacoes) {
      const reservaId = Number(solicitacao.reserva_id);
      if (!statusPorReserva.has(reservaId)) {
        statusPorReserva.set(reservaId, solicitacao.status);
      }
    }

    return reservas.map((reserva) => {
      const statusSolicitacao = statusPorReserva.get(Number(reserva.id)) || null;
      const dentroDoPrazo = verificarPrazo(reserva, configuracao.cancelamento_horas);
      return {
        ...formatarReservaPublica(reserva),
        pode_alterar: dentroDoPrazo,
        // Cancelamento direto não existe mais na área pública.
        pode_cancelar: false,
        pode_solicitar_cancelamento: dentroDoPrazo && statusSolicitacao !== 'pendente',
        solicitacao_status: statusSolicitacao,
        possui_solicitacao_pendente: statusSolicitacao === 'pendente',
      };
    });
  },

  async verificarIdentidadeAlteracao(id, dados, ip = 'unknown') {
    const reservaId = inteiroPositivo(id, 'id');
    const cpf = String(dados?.cpf ?? '');
    const telefone = String(dados?.telefone ?? '');

    if (!cpfTemFormatoValido(cpf)) {
      throw AppError.badRequest('Informe um CPF válido com 11 dígitos.', 'CPF_INVALIDO');
    }
    const telDigitos = normalizarTelefone(telefone);
    if (telDigitos.length < 10 || telDigitos.length > 11) {
      throw AppError.badRequest('Informe um telefone com DDD válido.', 'TELEFONE_INVALIDO');
    }

    const chave = `${ip}|${reservaId}`;
    const tentativas = registrarTentativaVerificacao(chave);
    if (tentativas > VERIFICACAO_MAX_TENTATIVAS) {
      throw AppError.badRequest(
        'Muitas tentativas de verificação. Aguarde alguns minutos e tente novamente.',
        'MUITAS_TENTATIVAS',
      );
    }

    const reserva = await reservaRepository.buscarPorId(reservaId);
    // Reserva inexistente ou dados divergentes: mesma resposta genérica.
    if (!reserva || !STATUS_ATIVOS.includes(reserva.status) || !verificarIdentidadeReserva(reserva, cpf, telefone)) {
      throw AppError.forbidden(MENSAGEM_VERIFICACAO_GENERICA, 'DADOS_NAO_CONFIRMADOS');
    }

    limparTentativasVerificacao(chave);
    const token = gerarTokenAlteracao(reservaId);
    return { verificado: true, token_alteracao: token, expira_em_minutos: 15 };
  },

  async alterarPublico(id, dados) {
    const { token_alteracao: tokenAlteracao, data_reserva: data, hora_inicio, qtd_pessoas } = dados;
    const reserva = await reservaRepository.buscarPorId(id);
    if (!reserva) throw AppError.notFound('Reserva não encontrada.', 'RESERVA_NAO_ENCONTRADA');
    // Exige autorização temporária emitida pelo endpoint de verificação.
    validarTokenAlteracao(tokenAlteracao, id);

    const { configuracao } = await configServiceBuscarRegras();
    if (!verificarPrazo(reserva, configuracao.cancelamento_horas)) {
      throw AppError.conflict(
        `Alterações só são permitidas até ${configuracao.cancelamento_horas} hora(s) antes do horário marcado.`,
        'PRAZO_EXPIRADO',
      );
    }

    const hora = String(hora_inicio || '').slice(0, 5);
    if (!validarHora(hora)) throw AppError.badRequest('Horário inválido.', 'HORA_INVALIDA');

    const disponibilidade = await calcularDisponibilidade(data, qtd_pessoas, reserva.id);
    const opcao = disponibilidade.horarios.find((item) => item.hora === hora);
    if (!opcao || !opcao.disponivel) {
      throw AppError.conflict('O novo horário não está disponível.', 'HORARIO_INDISPONIVEL', {
        alternativas: sugerirAlternativas(disponibilidade.horarios, hora),
      });
    }

    await withTransaction(async (connection) => {
      await reservaRepository.atualizarDados(
        id,
        {
          mesa_id: opcao.mesa.id,
          data_reserva: data,
          hora_inicio: `${hora}:00`,
          hora_fim: `${opcao.hora_fim}:00`,
          qtd_pessoas: disponibilidade.pessoas,
        },
        connection,
      );
      await auditoriaService.registrar({
        usuarioId: null,
        acao: 'Reserva alterada pelo cliente',
        referencia: reserva.codigo_reserva,
        detalhes: `Alterada para ${data} às ${hora}, mesa ${opcao.mesa.numero_mesa}.`,
        connection,
      });
    });

    const alterada = await reservaRepository.buscarPorId(id);
    return formatarReserva(alterada);
  },

  // -------------------------- ÁREA INTERNA --------------------------

  listarInterno(filtros) {
    return reservaRepository.listar(filtros).then((linhas) => linhas.map(formatarReserva));
  },

  buscarPorId(id) {
    return reservaRepository.buscarPorId(id).then((reserva) => {
      if (!reserva) throw AppError.notFound('Reserva não encontrada.', 'RESERVA_NAO_ENCONTRADA');
      return formatarReserva(reserva);
    });
  },

  /** Confirma a reserva e devolve o link wa.me com mensagem pré-formatada. */
  async confirmar(id, usuarioId) {
    const reserva = await reservaRepository.buscarPorId(id);
    if (!reserva) throw AppError.notFound('Reserva não encontrada.', 'RESERVA_NAO_ENCONTRADA');
    if (['cancelado', 'limite_atingido'].includes(reserva.status)) {
      throw AppError.badRequest('Não é possível confirmar uma reserva cancelada.', 'STATUS_INVALIDO');
    }

    const hora = String(reserva.hora_inicio).slice(0, 5);
    const primeiroNome = String(reserva.nome_completo).trim().split(/\s+/)[0];
    const mensagem = mensagemConfirmacaoReserva({
      nome: primeiroNome,
      data: String(reserva.data_reserva).slice(0, 10),
      hora,
      numeroMesa: reserva.numero_mesa,
      qtdPessoas: reserva.qtd_pessoas,
    });
    const whatsappLink = gerarLinkWhatsApp(reserva.telefone, mensagem);

    if (reserva.status !== 'confirmado') {
      await withTransaction(async (connection) => {
        await reservaRepository.atualizarStatus(id, 'confirmado', connection);
        await auditoriaService.registrar({
          usuarioId,
          acao: 'Reserva confirmada',
          referencia: reserva.codigo_reserva,
          detalhes: `Link de confirmação gerado para ${reserva.telefone}.`,
          connection,
        });
      });
    }

    return {
      ...formatarReserva({ ...reserva, status: 'confirmado' }),
      whatsapp_link: whatsappLink,
      mensagem_whatsapp: mensagem,
    };
  },

  async cancelar(id, usuarioId, motivo = null) {
    const reserva = await reservaRepository.buscarPorId(id);
    if (!reserva) throw AppError.notFound('Reserva não encontrada.', 'RESERVA_NAO_ENCONTRADA');
    if (reserva.status === 'cancelado') {
      throw AppError.badRequest('Esta reserva já está cancelada.', 'STATUS_INVALIDO');
    }

    await withTransaction(async (connection) => {
      await reservaRepository.atualizarStatus(id, 'cancelado', connection);
      await auditoriaService.registrar({
        usuarioId,
        acao: 'Reserva cancelada',
        referencia: reserva.codigo_reserva,
        detalhes: motivo || 'Cancelamento realizado pela equipe.',
        connection,
      });
    });

    return formatarReserva({ ...reserva, status: 'cancelado' });
  },

  async alterarMesa(id, mesaId, usuarioId) {
    const reserva = await reservaRepository.buscarPorId(id);
    if (!reserva) throw AppError.notFound('Reserva não encontrada.', 'RESERVA_NAO_ENCONTRADA');
    const mesa = await mesaRepository.buscarPorId(mesaId);
    if (!mesa) throw AppError.notFound('Mesa não encontrada.', 'MESA_NAO_ENCONTRADA');
    if (Number(mesa.capacidade) < Number(reserva.qtd_pessoas)) {
      throw AppError.badRequest('A mesa escolhida não comporta a quantidade de pessoas.', 'CAPACIDADE_INSUFICIENTE');
    }

    await withTransaction(async (connection) => {
      await reservaRepository.atualizarDados(id, {
        mesa_id: mesaId,
        data_reserva: reserva.data_reserva,
        hora_inicio: reserva.hora_inicio,
        hora_fim: reserva.hora_fim,
        qtd_pessoas: reserva.qtd_pessoas,
      }, connection);
      await auditoriaService.registrar({
        usuarioId,
        acao: 'Alteração de mesa',
        referencia: reserva.codigo_reserva,
        detalhes: `Mesa ${reserva.numero_mesa} → ${mesa.numero_mesa}.`,
        connection,
      });
    });

    return this.buscarPorId(id);
  },

  async excluir(id, usuarioId) {
    const reserva = await reservaRepository.buscarPorId(id);
    if (!reserva) throw AppError.notFound('Reserva não encontrada.', 'RESERVA_NAO_ENCONTRADA');

    await withTransaction(async (connection) => {
      const totalSolicitacoes = await solicitacaoCancelamentoRepository.contarPorReserva(id, connection);
      if (totalSolicitacoes > 0) {
        throw AppError.conflict(
          'Não é possível excluir uma reserva que possui solicitações de cancelamento. O histórico deve ser preservado.',
          'RESERVA_COM_SOLICITACAO',
        );
      }
      await reservaRepository.excluir(id, connection);
      await auditoriaService.registrar({
        usuarioId,
        acao: 'Exclusão de reserva',
        referencia: reserva.codigo_reserva,
        detalhes: 'Registro histórico removido pelo administrador.',
        connection,
      });
    });
    return { id: Number(id), removido: true };
  },
};

async function criarReservaComCodigoUnico(dados, connection) {
  const MAX_TENTATIVAS = 10;
  for (let tentativa = 0; tentativa < MAX_TENTATIVAS; tentativa += 1) {
    const codigo = gerarCodigoReserva();
    // Verifica colisão antes de salvar; o índice UNIQUE do banco é a garantia final.
    if (await reservaRepository.existeCodigo(codigo, connection)) continue;
    try {
      const reservaId = await reservaRepository.criar(
        { codigo_reserva: codigo, ...dados },
        connection,
      );
      return { reservaId, codigo };
    } catch (erro) {
      if (erro.code === 'ER_DUP_ENTRY' && tentativa < MAX_TENTATIVAS - 1) {
        continue;
      }
      throw erro;
    }
  }
  throw AppError.conflict('Não foi possível gerar um código de reserva único.', 'CODIGO_RESERVA_COLISAO');
}

// Mantém o service autocontido sem criar dependência circular com configService.
async function configServiceBuscarRegras() {
  const configuracao = await configuracaoRepository.buscar();
  if (!configuracao) {
    throw AppError.notFound('Configuração do sistema não encontrada.', 'CONFIG_AUSENTE');
  }
  return { configuracao };
}
