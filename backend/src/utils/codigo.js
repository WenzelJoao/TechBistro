import { randomInt } from 'node:crypto';

/**
 * Gera código de reserva seguro e não previsível.
 * Formato: TB-XXXX-XXXX-XXXX (12 caracteres aleatórios, grupos de 4).
 * Sem data/horário/ID sequencial. Charset sem caracteres ambíguos (O/0, I/1).
 */
const CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function gerarCodigoReserva() {
  const grupos = [];
  for (let g = 0; g < 3; g += 1) {
    let grupo = '';
    for (let i = 0; i < 4; i += 1) {
      grupo += CHARSET[randomInt(CHARSET.length)];
    }
    grupos.push(grupo);
  }
  return `TB-${grupos.join('-')}`;
}
