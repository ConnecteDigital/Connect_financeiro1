/**
 * Regras da nota que não dependem de rede: documento do tomador, ISS retido,
 * valores e a descrição sugerida.
 */

export const soDigitos = (s: string | null | undefined) => (s ?? '').replace(/\D/g, '')

export function cpfValido(v: string): boolean {
  const d = soDigitos(v)
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false
  const dv = (n: number) => {
    let s = 0
    for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i)
    const r = (s * 10) % 11
    return r === 10 ? 0 : r
  }
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10])
}

export function cnpjValido(v: string): boolean {
  const d = soDigitos(v)
  if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false
  const dv = (n: number) => {
    const pesos = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
    const s = pesos.reduce((acc, p, i) => acc + Number(d[i]) * p, 0)
    const r = s % 11
    return r < 2 ? 0 : 11 - r
  }
  return dv(12) === Number(d[12]) && dv(13) === Number(d[13])
}

export type TipoDoc = 'cpf' | 'cnpj' | 'nenhum' | 'invalido'

export function tipoDoc(v: string | null | undefined): TipoDoc {
  const d = soDigitos(v)
  if (!d) return 'nenhum'
  if (d.length === 11) return cpfValido(d) ? 'cpf' : 'invalido'
  if (d.length === 14) return cnpjValido(d) ? 'cnpj' : 'invalido'
  return 'invalido'
}

export function mascaraDoc(v: string | null | undefined): string {
  const d = soDigitos(v)
  if (d.length === 11) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`
  if (d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`
  return v ?? ''
}

/**
 * Palpite inicial da retenção: empresa (CNPJ) da mesma cidade do prestador
 * (onde o ISS incide) retém. Quem decide de verdade é a prefeitura: a Sefin
 * recusa com E0657 e a emissão inverte sozinha.
 */
export function issRetido(doc: string | null | undefined, ibgeTomador: string | null | undefined, ibgeIncidencia: string): boolean {
  return tipoDoc(doc) === 'cnpj' && soDigitos(ibgeTomador) === soDigitos(ibgeIncidencia)
}

export function valoresDaNota(valor: number, retido: boolean, aliquota: number): { valorIss: number; liquido: number } {
  const valorIss = retido ? Math.round(valor * aliquota) / 100 : 0
  return { valorIss, liquido: Math.round((valor - valorIss) * 100) / 100 }
}

/** Descrição sugerida: mensalidade usa o modelo ({mes} = MM/AAAA da competência); o resto, a descrição do lançamento. */
export function descricaoSugerida(l: { descricao: string; data_competencia: string; categoria?: string | null }, modeloMensalidade: string): string {
  if (/mensalidade/i.test(l.categoria ?? '')) {
    const [ano, mes] = l.data_competencia.split('-')
    return modeloMensalidade.replace(/\{mes\}/g, `${mes}/${ano}`)
  }
  return l.descricao.trim()
}
