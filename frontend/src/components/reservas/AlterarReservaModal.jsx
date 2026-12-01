import { useEffect, useMemo, useState } from 'react';
import { Clock3, ShieldCheck } from 'lucide-react';
import Modal from '../ui/Modal.jsx';
import Button from '../ui/Button.jsx';
import Spinner from '../ui/Spinner.jsx';
import { Input } from '../ui/Field.jsx';
import { reservaService } from '../../services/reservaService.js';
import { useAsync } from '../../hooks/useAsync.js';
import { useToast } from '../../contexts/ToastContext.jsx';
import {
  apenasDigitos,
  formatarCpfEntrada,
  formatarDataLonga,
  formatarTelefoneEntrada,
  hojeISO,
} from '../../utils/formatters.js';

export default function AlterarReservaModal({ reserva, onClose, onSucesso }) {
  const { toast } = useToast();
  const [etapa, setEtapa] = useState('verificacao');
  const [cpf, setCpf] = useState('');
  const [telefone, setTelefone] = useState('');
  const [erroVerificacao, setErroVerificacao] = useState('');
  const [tokenAlteracao, setTokenAlteracao] = useState('');
  const [verificando, setVerificando] = useState(false);

  const [data, setData] = useState(reserva.data_reserva);
  const [pessoas, setPessoas] = useState(reserva.qtd_pessoas);
  const [hora, setHora] = useState(reserva.hora_inicio);
  const [enviando, setEnviando] = useState(false);
  const [maxPessoas, setMaxPessoas] = useState(null);
  const [carregandoCapacidade, setCarregandoCapacidade] = useState(false);

  useEffect(() => {
    if (etapa !== 'form') return;
    let ativo = true;
    setCarregandoCapacidade(true);
    reservaService
      .capacidade()
      .then((resposta) => {
        if (!ativo) return;
        const max = Number(resposta?.max_pessoas || 0);
        setMaxPessoas(max > 0 ? max : null);
        if (max > 0) {
          setPessoas((atual) => {
            const base = Number(atual) >= 1 ? Number(atual) : Number(reserva.qtd_pessoas) || 1;
            return Math.min(base, max);
          });
        }
      })
      .catch(() => {
        if (ativo) setMaxPessoas(null);
      })
      .finally(() => {
        if (ativo) setCarregandoCapacidade(false);
      });
    return () => {
      ativo = false;
    };
  }, [etapa, reserva.qtd_pessoas]);

  const { dados, carregando, erro } = useAsync(
    () => (etapa === 'form' && pessoas ? reservaService.disponibilidade(data, pessoas) : Promise.resolve(null)),
    [data, pessoas, etapa],
  );

  const horarios = dados?.horarios || [];
  const opcoesPessoas = useMemo(() => {
    const max = Number(maxPessoas || 0);
    const atual = Number(reserva.qtd_pessoas) || 1;
    const limite = max > 0 ? Math.max(max, atual) : 10;
    return Array.from({ length: limite }, (_, indice) => indice + 1);
  }, [maxPessoas, reserva.qtd_pessoas]);

  async function confirmarIdentidade() {
    setErroVerificacao('');
    if (apenasDigitos(cpf).length !== 11 || apenasDigitos(telefone).length < 10) {
      setErroVerificacao('Preencha CPF e telefone cadastrados na reserva.');
      return;
    }
    setVerificando(true);
    try {
      const resposta = await reservaService.verificarIdentidadeAlteracao(reserva.id, {
        cpf: apenasDigitos(cpf),
        telefone: apenasDigitos(telefone),
      });
      setTokenAlteracao(resposta.token_alteracao);
      setEtapa('form');
      toast.success('Identidade confirmada. Você já pode alterar a reserva.');
    } catch (err) {
      // Mensagem vem genérica do backend; não expor qual campo falhou.
      setErroVerificacao(err.message || 'Não foi possível confirmar seus dados. Verifique as informações e tente novamente.');
    } finally {
      setVerificando(false);
    }
  }

  async function salvar() {
    if (!tokenAlteracao) {
      setEtapa('verificacao');
      setErroVerificacao('Confirme sua identidade antes de alterar a reserva.');
      return;
    }
    setEnviando(true);
    try {
      await reservaService.alterarPublico(reserva.id, {
        token_alteracao: tokenAlteracao,
        data_reserva: data,
        hora_inicio: hora,
        qtd_pessoas: pessoas,
      });
      toast.success('Reserva alterada com sucesso!');
      onSucesso();
      onClose();
    } catch (err) {
      const msg = err.message || 'Não foi possível alterar a reserva.';
      toast.error(msg);
      if (err.code === 'TOKEN_ALTERACAO_INVALIDO' || err.code === 'TOKEN_ALTERACAO_EXPIRADO' || err.code === 'VERIFICACAO_NECESSARIA') {
        setEtapa('verificacao');
        setTokenAlteracao('');
        setErroVerificacao(msg);
      }
    } finally {
      setEnviando(false);
    }
  }

  const rodape =
    etapa === 'verificacao' ? (
      <>
        <Button variant="ghost" onClick={onClose}>Cancelar</Button>
        <Button loading={verificando} icon={ShieldCheck} onClick={confirmarIdentidade}>
          Confirmar dados
        </Button>
      </>
    ) : (
      <>
        <Button variant="ghost" onClick={onClose}>Cancelar</Button>
        <Button loading={enviando} disabled={!hora || Boolean(erro)} onClick={salvar}>
          Salvar alterações
        </Button>
      </>
    );

  return (
    <Modal
      aberto
      onClose={onClose}
      titulo="Alterar reserva"
      subtitulo={`Código ${reserva.codigo_reserva}`}
      tamanho="lg"
      rodape={rodape}
    >
      {etapa === 'verificacao' ? (
        <div className="space-y-5">
          <div className="flex items-start gap-3 rounded-xl border border-gold/20 bg-gold/5 p-4">
            <ShieldCheck size={20} className="mt-0.5 shrink-0 text-gold" />
            <p className="text-sm leading-relaxed text-ivory/70">
              Para proteger sua reserva, confirme o CPF e o telefone cadastrados antes de editar.
            </p>
          </div>

          <div className="rounded-xl bg-ivory p-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="CPF cadastrado"
                placeholder="000.000.000-00"
                inputMode="numeric"
                autoComplete="off"
                maxLength={14}
                value={cpf}
                onChange={(e) => { setCpf(formatarCpfEntrada(e.target.value)); setErroVerificacao(''); }}
              />
              <Input
                label="Telefone cadastrado"
                placeholder="(11) 98800-1111"
                inputMode="numeric"
                autoComplete="tel"
                maxLength={15}
                value={telefone}
                onChange={(e) => { setTelefone(formatarTelefoneEntrada(e.target.value)); setErroVerificacao(''); }}
              />
            </div>
            {erroVerificacao && (
              <p className="mt-3 text-xs text-red-500">{erroVerificacao}</p>
            )}
          </div>

          <p className="text-xs text-ivory/40">
            Os dados são conferidos com segurança no servidor. A autorização para edição é temporária.
          </p>
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block rounded-xl bg-ivory p-4">
              <span className="label-tech">Nova data</span>
              <input
                type="date"
                min={hojeISO()}
                value={data}
                onChange={(evento) => {
                  setData(evento.target.value);
                  setHora('');
                }}
                className="input-tech"
              />
            </label>
            <label className="block rounded-xl bg-ivory p-4">
              <span className="label-tech">Pessoas</span>
              <select
                value={pessoas}
                onChange={(evento) => {
                  setPessoas(Number(evento.target.value));
                  setHora('');
                }}
                className="input-tech"
                disabled={carregandoCapacidade}
              >
                {opcoesPessoas.map((quantidade) => (
                  <option key={quantidade} value={quantidade}>
                    {quantidade} pessoa(s)
                  </option>
                ))}
              </select>
              {maxPessoas ? (
                <p className="mt-2 text-[11px] text-graphite/50">Capacidade atual: até {maxPessoas} pessoa(s).</p>
              ) : null}
            </label>
          </div>

          <div className="mt-6">
            <p className="mb-3 flex items-center gap-2 text-sm font-semibold text-ivory/80">
              <Clock3 size={16} className="text-gold" /> Escolha o novo horário
            </p>
            {carregando ? (
              <div className="flex justify-center py-8"><Spinner className="text-gold" /></div>
            ) : erro ? (
              <p className="rounded-lg border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300">
                {erro.message}
              </p>
            ) : (
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                {horarios.map((item) => (
                  <button
                    key={item.hora}
                    type="button"
                    disabled={!item.disponivel}
                    onClick={() => setHora(item.hora)}
                    className={`rounded-lg border px-2 py-2.5 text-center text-sm transition ${
                      !item.disponivel
                        ? 'cursor-not-allowed border-white/5 text-ivory/20'
                        : hora === item.hora
                          ? 'border-gold bg-gold font-bold text-graphite'
                          : 'border-gold/25 text-ivory/80 hover:border-gold'
                    }`}
                  >
                    {item.hora}
                  </button>
                ))}
              </div>
            )}
          </div>

          <p className="mt-5 text-xs text-ivory/40">
            Nova data selecionada: {formatarDataLonga(data)}. O prazo de alteração é configurado pelo
            administrador.
          </p>
        </>
      )}
    </Modal>
  );
}
