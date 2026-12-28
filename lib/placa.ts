export const PADRAO_PLACA_MERCOSUL = /^[A-Z]{3}[0-9][A-Z][0-9]{2}$/
export const PADRAO_PLACA_ANTIGA = /^[A-Z]{3}[0-9]{4}$/

export function normalizarPlaca(valor: string): string {
  return valor
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 7)
}

export function placaValida(placa: string): boolean {
  const normalizada = placa.toUpperCase().replace(/[^A-Z0-9]/g, "")
  return PADRAO_PLACA_MERCOSUL.test(normalizada) || PADRAO_PLACA_ANTIGA.test(normalizada)
}

export function extrairPlacas(texto: string): string[] {
  const textoLimpo = texto.toUpperCase().replace(/[^A-Z0-9\s]/g, "")
  const encontradas: string[] = []

  const adicionar = (placa: string) => {
    if (!encontradas.includes(placa)) encontradas.push(placa)
  }

  for (const palavra of textoLimpo.split(/\s+/)) {
    const limpa = palavra.replace(/[^A-Z0-9]/g, "")
    if (limpa.length === 7 && placaValida(limpa)) adicionar(limpa)
  }

  const semEspaco = textoLimpo.replace(/\s+/g, "")
  for (let i = 0; i <= semEspaco.length - 7; i++) {
    const possivel = semEspaco.slice(i, i + 7)
    if (placaValida(possivel)) adicionar(possivel)
  }

  return encontradas
}
