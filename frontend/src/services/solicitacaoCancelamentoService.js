import api, { extrairDados } from './api.js';

export const solicitacaoCancelamentoService = {
  listar: (status = null) =>
    extrairDados(api.get('/solicitacoes-cancelamento', { params: { status } })),

  buscar: (id) => extrairDados(api.get(`/solicitacoes-cancelamento/${id}`)),

  aprovar: (id, motivo) =>
    extrairDados(api.patch(`/solicitacoes-cancelamento/${id}/aprovar`, { motivo })),

  recusar: (id, motivo) =>
    extrairDados(api.patch(`/solicitacoes-cancelamento/${id}/recusar`, { motivo })),
};
