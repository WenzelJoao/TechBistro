import { withTransaction } from '../config/db.js';
import { AppError } from '../utils/AppError.js';
import { inteiroPositivo } from '../utils/validation.js';
import { cpfTemFormatoValido, finalCpf, normalizarCpf } from '../utils/cpf.js';
import { configuracaoRepository } from '../repositories/configuracaoRepository.js';
import { reservaRepository } from '../repositories/reservaRepository.js';
import {
  formatarSolicitacao,
  solicitacaoCancelamentoRepository,
} from '../repositories/solicitacaoCancelamentoRepository.js';
import { auditoriaService } from './auditoriaService.js';
import { verificarPrazo, verificarPropriedade } from './reservaService.js';

const STATUS_ATIVOS = ['em_analise', 'confirmado'];

function limiteTexto(motivo) {
  return String(motivo ?? '').trim().slice(0, 300) || null;
}

export const solicitacaoCancelamentoService = {
  listar(filtros) {
    return solicitacaoCancelamentoRepository.listar(filtros);
  },

  async buscarPorId(id) {
    const solicitacao = await solicitacaoCancelamentoRepository.buscarPorId(inteiroPositivo(id, 'id'));
    if (!solicitacao) {
      throw AppError.notFound('Solicitação não encontrada.', 'SOLICITACAO_NAO_ENCONTRADA');
    }
    return formatarSolicitacao(solicitacao);
  },

  /**
   * Criação pública: a reserva é identificada pela URL, mas a autorização vem
   * do CPF informado, comparado no servidor com o CPF cadastrado no cliente.
   * Nenhum status, aprovador ou dado da reserva é aceito do navegador.
   */
  async criar({ reservaId, cpf, termo = null }) {
    const id = inteiroPositivo(reservaId, 'reserva_id');
    if (!cpfTemFormatoValido(cpf)) {
      throw AppError.badRequest(
        'Informe um CPF válido com 11 dígitos.',
        'CPF_INVALIDO',
      );
    }
    const cpfDigitado = normalizarCpf(cpf);

    const configuracao = await configuracaoRepository.buscar();
    if (!configuracao) {
      throw AppError.notFound('Configuração do sistema não encontrada.', 'CONFIG_AUSENTE');
    }

    try {
      return await withTransaction(async (connection) => {
        const reserva = await reservaRepository.buscarPorIdParaAtualizar(id, connection);
        if (!reserva) {
          throw AppError.notFound('Reserva não encontrada.', 'RESERVA_NAO_ENCONTRADA');
        }
        // Quando o frontend envia o termo da busca, ele é apenas uma camada
        // extra: a autoridade continua sendo o CPF validado abaixo.
        if (termo !== null && termo !== undefined && String(termo).trim() !== '') {
          verificarPropriedade(reserva, termo);
        }
        if (!STATUS_ATIVOS.includes(reserva.status)) {
          throw AppError.conflict(
            'Esta reserva não está mais ativa e não pode ser cancelada.',
            'RESERVA_INATIVA',
          );
        }
        if (!verificarPrazo(reserva, configuracao.cancelamento_horas)) {
          throw AppError.conflict(
            `Solicitações só são aceitas até ${configuracao.cancelamento_horas} hora(s) antes do horário reservado.`,
            'PRAZO_EXPIRADO',
          );
        }

        const cpfCadastrado = normalizarCpf(reserva.cpf);
        if (!cpfCadastrado) {
          throw AppError.badRequest(
            'Esta reserva não possui CPF cadastrado. Fale com a equipe para regularizar o cadastro.',
            'CPF_NAO_CADASTRADO',
          );
        }
        if (cpfCadastrado !== cpfDigitado) {
          throw AppError.forbidden(
            'CPF informado não corresponde ao titular da reserva.',
            'CPF_INCORRETO',
          );
        }

        const pendente = await solicitacaoCancelamentoRepository.buscarPendentePorReserva(
          id,
          connection,
        );
        if (pendente) {
          throw AppError.conflict(
            'Já existe uma solicitação pendente para esta reserva. Aguarde a decisão da equipe.',
            'SOLICITACAO_PENDENTE',
          );
        }

        const final = finalCpf(cpfCadastrado);
        const solicitacaoId = await solicitacaoCancelamentoRepository.criar(
          {
            reserva_id: id,
            codigo_reserva: reserva.codigo_reserva,
            nome_titular: reserva.nome_completo,
            telefone: reserva.telefone,
            data_reserva: String(reserva.data_reserva).slice(0, 10),
            hora_inicio: String(reserva.hora_inicio).slice(0, 5),
            hora_fim: String(reserva.hora_fim).slice(0, 5),
            cpf_final: final,
          },
          connection,
        );

        await auditoriaService.registrar({
          usuarioId: null,
          acao: 'Solicitação de cancelamento enviada',
          referencia: reserva.codigo_reserva,
          detalhes: `CPF validado (final ${final || '**'}). Reserva mantida ativa até decisão administrativa.`,
          connection,
        });

        return formatarSolicitacao(
          await solicitacaoCancelamentoRepository.buscarPorId(solicitacaoId, connection),
        );
      });
    } catch (erro) {
      if (erro.code === 'ER_DUP_ENTRY') {
        throw AppError.conflict(
          'Já existe uma solicitação pendente para esta reserva. Aguarde a decisão da equipe.',
          'SOLICITACAO_PENDENTE',
        );
      }
      throw erro;
    }
  },

  /** Aprovar cancela a reserva; recusar mantém a reserva ativa. */
  async decidir(id, usuarioId, decisao, motivo = null) {
    const solicitacaoId = inteiroPositivo(id, 'id');
    const aprovada = decisao === 'aprovar';
    if (!aprovada && decisao !== 'recusar') {
      throw AppError.badRequest('Decisão inválida.', 'DECISAO_INVALIDA');
    }

    const atual = await solicitacaoCancelamentoRepository.buscarPorId(solicitacaoId);
    if (!atual) {
      throw AppError.notFound('Solicitação não encontrada.', 'SOLICITACAO_NAO_ENCONTRADA');
    }

    return withTransaction(async (connection) => {
      // Ordem de bloqueio: reserva → solicitação (a criação usa a mesma ordem).
      const reserva = await reservaRepository.buscarPorIdParaAtualizar(
        Number(atual.reserva_id),
        connection,
      );
      if (!reserva) {
        throw AppError.notFound('Reserva vinculada não encontrada.', 'RESERVA_NAO_ENCONTRADA');
      }
      const solicitacao = await solicitacaoCancelamentoRepository.buscarPorIdParaAtualizar(
        solicitacaoId,
        connection,
      );
      if (!solicitacao) {
        throw AppError.notFound('Solicitação não encontrada.', 'SOLICITACAO_NAO_ENCONTRADA');
      }
      if (solicitacao.status !== 'pendente') {
        throw AppError.conflict(
          'Esta solicitação já foi decidida.',
          'SOLICITACAO_JA_DECIDIDA',
        );
      }
      if (!STATUS_ATIVOS.includes(reserva.status)) {
        throw AppError.conflict(
          'A reserva vinculada não está mais ativa.',
          'RESERVA_INATIVA',
        );
      }

      const status = aprovada ? 'aprovada' : 'recusada';
      const decidiu = await solicitacaoCancelamentoRepository.decidir(
        solicitacaoId,
        { status, decididoPor: usuarioId, motivo: limiteTexto(motivo) },
        connection,
      );
      if (!decidiu) {
        throw AppError.conflict('Esta solicitação já foi decidida.', 'SOLICITACAO_JA_DECIDIDA');
      }

      if (aprovada) {
        await reservaRepository.atualizarStatus(Number(solicitacao.reserva_id), 'cancelado', connection);
      }

      await auditoriaService.registrar({
        usuarioId,
        acao: aprovada
          ? 'Solicitação de cancelamento aprovada'
          : 'Solicitação de cancelamento recusada',
        referencia: solicitacao.codigo_reserva,
        detalhes: aprovada
          ? `Reserva cancelada após aprovação. ${limiteTexto(motivo) || ''}`.trim()
          : `Reserva mantida ativa. ${limiteTexto(motivo) || ''}`.trim(),
        connection,
      });

      return formatarSolicitacao(
        await solicitacaoCancelamentoRepository.buscarPorId(solicitacaoId, connection),
      );
    });
  },
};
