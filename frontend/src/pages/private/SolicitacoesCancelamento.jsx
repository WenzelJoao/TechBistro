import { useState } from 'react';
import {
  CalendarDays,
  CheckCircle2,
  Clock3,
  Hash,
  Phone,
  ShieldCheck,
  UserRound,
  XCircle,
} from 'lucide-react';
import PageHeader from '../../components/admin/PageHeader.jsx';
import Button from '../../components/ui/Button.jsx';
import Modal from '../../components/ui/Modal.jsx';
import StatusBadge from '../../components/ui/StatusBadge.jsx';
import Spinner from '../../components/ui/Spinner.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import { TextArea } from '../../components/ui/Field.jsx';
import { solicitacaoCancelamentoService } from '../../services/solicitacaoCancelamentoService.js';
import { useAsync } from '../../hooks/useAsync.js';
import { useToast } from '../../contexts/ToastContext.jsx';
import { formatarData, formatarDataHora, formatarTelefone } from '../../utils/formatters.js';

export default function SolicitacoesCancelamento() {
  const { toast } = useToast();
  const [aba, setAba] = useState('pendente');
  const [decisao, setDecisao] = useState(null);
  const [motivo, setMotivo] = useState('');
  const [processando, setProcessando] = useState(false);

  const {
    dados: pendentes,
    carregando: carregandoPendentes,
    recarregar: recarregarPendentes,
  } = useAsync(() => solicitacaoCancelamentoService.listar('pendente'), []);
  const {
    dados: historico,
    carregando: carregandoHistorico,
    recarregar: recarregarHistorico,
  } = useAsync(() => solicitacaoCancelamentoService.listar('historico'), []);

  const solicitacoes = aba === 'pendente' ? pendentes || [] : historico || [];
  const carregando = aba === 'pendente' ? carregandoPendentes : carregandoHistorico;

  function abrirDecisao(solicitacao, tipo) {
    setDecisao({ solicitacao, tipo });
    setMotivo('');
  }

  async function confirmarDecisao() {
    if (!decisao) return;
    setProcessando(true);
    try {
      const mensagem =
        decisao.tipo === 'aprovar'
          ? 'Solicitação aprovada. A reserva foi cancelada.'
          : 'Solicitação recusada. A reserva permanece ativa.';
      await solicitacaoCancelamentoService[decisao.tipo](decisao.solicitacao.id, motivo);
      toast.success(mensagem);
      setDecisao(null);
      setMotivo('');
      recarregarPendentes();
      recarregarHistorico();
    } catch (erro) {
      toast.error(erro.message);
    } finally {
      setProcessando(false);
    }
  }

  return (
    <>
      <PageHeader
        titulo="Solicitações de cancelamento"
        descricao="Analise pedidos enviados pelo cliente com CPF validado. A reserva só é cancelada após sua aprovação."
        acoes={
          <div className="flex items-center gap-2 rounded-lg border border-gold/20 bg-graphite-light px-3 py-2 text-xs text-ivory/55">
            <Clock3 size={15} className="text-gold" />
            {pendentes?.length ?? 0} pendente(s)
          </div>
        }
      />

      <div className="card-dark mb-6 flex flex-wrap items-center justify-between gap-4 p-4">
        <div className="flex gap-2">
          <Button
            size="sm"
            variant={aba === 'pendente' ? 'primary' : 'ghost'}
            onClick={() => setAba('pendente')}
          >
            Pendentes
          </Button>
          <Button
            size="sm"
            variant={aba === 'historico' ? 'primary' : 'ghost'}
            onClick={() => setAba('historico')}
          >
            Histórico
          </Button>
        </div>
        <p className="flex items-center gap-2 text-[11px] text-ivory/40">
          <ShieldCheck size={14} className="text-gold" /> Decisões restritas a administradores e registradas na auditoria.
        </p>
      </div>

      {carregando ? (
        <div className="flex justify-center py-24"><Spinner size={28} className="text-gold" /></div>
      ) : solicitacoes.length === 0 ? (
        <EmptyState
          icone={ShieldCheck}
          titulo={aba === 'pendente' ? 'Nenhuma solicitação pendente' : 'Nenhuma decisão registrada'}
          descricao={
            aba === 'pendente'
              ? 'Novas solicitações aparecerão aqui após o cliente validar o CPF no site.'
              : 'Aprovações e recusas aparecerão aqui com o responsável e a data da decisão.'
          }
        />
      ) : (
        <div className="card-dark overflow-x-auto">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead>
              <tr className="border-b border-gold/15 text-[10px] uppercase tracking-wider text-ivory/40">
                <th className="px-5 py-4 font-semibold">Titular</th>
                <th className="px-5 py-4 font-semibold">Reserva</th>
                <th className="px-5 py-4 font-semibold">Solicitada em</th>
                <th className="px-5 py-4 font-semibold">Status</th>
                <th className="px-5 py-4 font-semibold">Decisão</th>
                <th className="px-5 py-4 text-right font-semibold">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gold/10">
              {solicitacoes.map((solicitacao) => (
                <tr key={solicitacao.id} className="transition hover:bg-white/[0.02]">
                  <td className="px-5 py-4">
                    <p className="flex items-center gap-2 text-ivory/85">
                      <UserRound size={14} className="text-gold" /> {solicitacao.nome_titular}
                    </p>
                    <p className="mt-1 flex items-center gap-2 text-xs text-ivory/40">
                      <Phone size={12} /> {formatarTelefone(solicitacao.telefone)}
                    </p>
                    {solicitacao.cpf_final && (
                      <p className="mt-1 text-[10px] text-gold/70">CPF final {solicitacao.cpf_final}</p>
                    )}
                  </td>
                  <td className="px-5 py-4">
                    <p className="flex items-center gap-2 text-ivory/75">
                      <CalendarDays size={14} className="text-gold" />
                      {formatarData(solicitacao.data_reserva)} · {solicitacao.hora_inicio} – {solicitacao.hora_fim}
                    </p>
                    <p className="mt-1 flex items-center gap-1.5 text-[10px] text-gold/70">
                      <Hash size={11} /> {solicitacao.codigo_reserva}
                    </p>
                  </td>
                  <td className="px-5 py-4 text-xs text-ivory/60">
                    {formatarDataHora(solicitacao.solicitado_em)}
                  </td>
                  <td className="px-5 py-4"><StatusBadge status={solicitacao.status} /></td>
                  <td className="px-5 py-4 text-xs text-ivory/50">
                    {solicitacao.decidido_em ? (
                      <>
                        <p className="text-ivory/70">{solicitacao.decidido_por_nome || 'Administrador'}</p>
                        <p>{formatarDataHora(solicitacao.decidido_em)}</p>
                        {solicitacao.decisao_motivo && (
                          <p className="mt-1 max-w-[220px] truncate text-[10px]" title={solicitacao.decisao_motivo}>
                            {solicitacao.decisao_motivo}
                          </p>
                        )}
                      </>
                    ) : (
                      'Aguardando decisão'
                    )}
                  </td>
                  <td className="px-5 py-4">
                    {solicitacao.status === 'pendente' ? (
                      <div className="flex flex-wrap justify-end gap-2">
                        <Button
                          size="sm"
                          variant="danger"
                          icon={CheckCircle2}
                          onClick={() => abrirDecisao(solicitacao, 'aprovar')}
                        >
                          Aprovar
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          icon={XCircle}
                          onClick={() => abrirDecisao(solicitacao, 'recusar')}
                        >
                          Recusar
                        </Button>
                      </div>
                    ) : (
                      <span className="text-xs text-ivory/30">Decidida</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {decisao && (
        <Modal
          aberto
          onClose={() => setDecisao(null)}
          titulo={decisao.tipo === 'aprovar' ? 'Aprovar cancelamento' : 'Recusar solicitação'}
          subtitulo={`Solicitação #${decisao.solicitacao.id} · ${decisao.solicitacao.codigo_reserva}`}
          rodape={
            <>
              <Button variant="ghost" onClick={() => setDecisao(null)}>Voltar</Button>
              <Button
                variant={decisao.tipo === 'aprovar' ? 'danger' : 'primary'}
                loading={processando}
                onClick={confirmarDecisao}
              >
                {decisao.tipo === 'aprovar' ? 'Aprovar e cancelar reserva' : 'Recusar solicitação'}
              </Button>
            </>
          }
        >
          <div className="space-y-2 rounded-xl bg-ivory p-4 text-sm text-graphite">
            <p><strong>{decisao.solicitacao.nome_titular}</strong> · {formatarTelefone(decisao.solicitacao.telefone)}</p>
            <p>
              Reserva de {formatarData(decisao.solicitacao.data_reserva)} às{' '}
              {decisao.solicitacao.hora_inicio} – {decisao.solicitacao.hora_fim}
            </p>
            <p className="text-xs text-graphite/60">
              Solicitada em {formatarDataHora(decisao.solicitacao.solicitado_em)}
              {decisao.solicitacao.cpf_final ? ` · CPF validado (final ${decisao.solicitacao.cpf_final})` : ''}
            </p>
          </div>
          <p className="mt-4 text-sm text-ivory/65">
            {decisao.tipo === 'aprovar'
              ? 'A reserva será cancelada e a decisão registrada com seu usuário.'
              : 'A reserva continuará ativa e a decisão registrada com seu usuário.'}
          </p>
          <div className="mt-4">
            <TextArea
              label="Observação (opcional)"
              rows={3}
              value={motivo}
              onChange={(evento) => setMotivo(evento.target.value)}
              placeholder="Registre um motivo ou contexto para a decisão."
            />
          </div>
        </Modal>
      )}
    </>
  );
}
