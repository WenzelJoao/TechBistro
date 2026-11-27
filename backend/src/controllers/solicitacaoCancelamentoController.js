import { solicitacaoCancelamentoService } from '../services/solicitacaoCancelamentoService.js';
import { exigirCampos } from '../utils/validation.js';
import { created, ok } from '../utils/response.js';

export const solicitacaoCancelamentoController = {
  /** Público: exige CPF; status da reserva nunca é alterado aqui. */
  async criar(req, res) {
    exigirCampos(req.body, ['cpf']);
    const solicitacao = await solicitacaoCancelamentoService.criar({
      reservaId: req.params.id,
      cpf: req.body.cpf,
      termo: req.body.termo ?? null,
    });
    return created(
      res,
      solicitacao,
      'Solicitação enviada. Sua reserva continua ativa até a aprovação da equipe.',
    );
  },

  // ----- Interno (admin) -----
  async listar(req, res) {
    const solicitacoes = await solicitacaoCancelamentoService.listar({
      status: req.query.status || null,
      limite: req.query.limite || 200,
    });
    return ok(res, solicitacoes);
  },

  async buscarPorId(req, res) {
    return ok(res, await solicitacaoCancelamentoService.buscarPorId(req.params.id));
  },

  async aprovar(req, res) {
    const solicitacao = await solicitacaoCancelamentoService.decidir(
      req.params.id,
      req.user.id,
      'aprovar',
      req.body?.motivo,
    );
    return ok(res, solicitacao, 'Solicitação aprovada. Reserva cancelada e decisão registrada.');
  },

  async recusar(req, res) {
    const solicitacao = await solicitacaoCancelamentoService.decidir(
      req.params.id,
      req.user.id,
      'recusar',
      req.body?.motivo,
    );
    return ok(res, solicitacao, 'Solicitação recusada. A reserva permanece ativa.');
  },
};
