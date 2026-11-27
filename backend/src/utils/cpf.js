/** Remove pontuação e espaços de um CPF. */
export function normalizarCpf(valor) {
  return String(valor ?? '').replace(/\D/g, '');
}

/** Valida apenas o formato (11 dígitos); a autoridade é a comparação com o CPF cadastrado. */
export function cpfTemFormatoValido(valor) {
  return normalizarCpf(valor).length === 11;
}

/** Nunca devolvemos o CPF completo em respostas públicas ou no histórico. */
export function finalCpf(valor) {
  const digitos = normalizarCpf(valor);
  return digitos.length === 11 ? digitos.slice(-2) : null;
}
