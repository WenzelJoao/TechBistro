import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from '../config/env.js';
import { AppError } from './AppError.js';

const TTL_MS = 15 * 60 * 1000; // 15 minutos de inatividade/validade

function assinar(payloadB64) {
  return createHmac('sha256', config.jwt.secret).update(payloadB64).digest('base64url');
}

export function gerarTokenAlteracao(reservaId) {
  const payload = {
    rid: Number(reservaId),
    exp: Date.now() + TTL_MS,
    p: 'alterar-reserva',
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const assinatura = assinar(payloadB64);
  return `${payloadB64}.${assinatura}`;
}

export function validarTokenAlteracao(token, reservaIdEsperado) {
  if (!token || typeof token !== 'string') {
    throw AppError.forbidden(
      'Confirme sua identidade antes de alterar a reserva.',
      'VERIFICACAO_NECESSARIA',
    );
  }
  const [payloadB64, assinatura] = token.split('.');
  if (!payloadB64 || !assinatura) {
    throw AppError.forbidden('Autorização de alteração inválida ou expirada.', 'TOKEN_ALTERACAO_INVALIDO');
  }

  const esperada = assinar(payloadB64);
  const a = Buffer.from(assinatura);
  const b = Buffer.from(esperada);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw AppError.forbidden('Autorização de alteração inválida ou expirada.', 'TOKEN_ALTERACAO_INVALIDO');
  }

  let payload;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    throw AppError.forbidden('Autorização de alteração inválida ou expirada.', 'TOKEN_ALTERACAO_INVALIDO');
  }

  if (payload.p !== 'alterar-reserva') {
    throw AppError.forbidden('Autorização de alteração inválida ou expirada.', 'TOKEN_ALTERACAO_INVALIDO');
  }
  if (Number(payload.rid) !== Number(reservaIdEsperado)) {
    throw AppError.forbidden('Autorização de alteração inválida para esta reserva.', 'TOKEN_ALTERACAO_INVALIDO');
  }
  if (!payload.exp || Date.now() > Number(payload.exp)) {
    throw AppError.forbidden('A confirmação de identidade expirou. Confirme seus dados novamente.', 'TOKEN_ALTERACAO_EXPIRADO');
  }

  return payload;
}
