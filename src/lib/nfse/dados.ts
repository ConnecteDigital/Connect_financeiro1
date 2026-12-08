import type { SupabaseClient } from '@supabase/supabase-js'
import { descricaoSugerida, mascaraDoc } from './regras'

/** Colunas de nfse_config que podem ser lidas (o certificado cifrado não). */
const COLUNAS_CONFIG =
  'ambiente,cnpj,razao_social,inscricao_municipal,fone,email,cep,logradouro,numero,bairro,cidade,uf,ibge,op_simp_nac,reg_ap_trib_sn,reg_esp_trib,p_tot_trib_sn,ctribnac,cnbs,aliquota_iss,descricao_mensalidade,serie,cert_titular,cert_cnpj,cert_validade,cert_enviado_em'

export type Ambiente = 'homologacao' | 'producao'

export interface ConfigNota {
  ambiente: Ambiente
  cnpj: string
  razao_social: string
  inscricao_municipal: string | null
  fone: string | null
  email: string | null
  cep: string | null
  logradouro: string | null
  numero: string | null
  bairro: string | null
  cidade: string | null
  uf: string | null
  ibge: string
  op_simp_nac: number
  reg_ap_trib_sn: number
  reg_esp_trib: number
  p_tot_trib_sn: number
  ctribnac: string
  cnbs: string | null
  aliquota_iss: number | null
  descricao_mensalidade: string
  serie: string
  cert_titular: string | null
  cert_cnpj: string | null
  cert_validade: string | null
  cert_enviado_em: string | null
}

export async function carregarConfigNota(sb: SupabaseClient): Promise<ConfigNota | null> {
  const { data, error } = await sb.from('nfse_config').select(COLUNAS_CONFIG).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) return null
  const d = data as Record<string, unknown>
  return {
    ...(d as unknown as ConfigNota),
    aliquota_iss: d.aliquota_iss == null ? null : Number(d.aliquota_iss),
    p_tot_trib_sn: Number(d.p_tot_trib_sn),
  }
}

export type SituacaoCertificado = 'sem' | 'vencido' | 'vencendo' | 'ok'

export function situacaoCertificado(c: Pick<ConfigNota, 'cert_validade'> | null, agora: Date): SituacaoCertificado {
  if (!c?.cert_validade) return 'sem'
  const v = new Date(c.cert_validade).getTime()
  if (v < agora.getTime()) return 'vencido'
  if (v - agora.getTime() < 30 * 86400_000) return 'vencendo'
  return 'ok'
}

export const NOME_AMBIENTE: Record<Ambiente, string> = { homologacao: 'Teste', producao: 'Produção' }

export interface TomadorForm {
  doc: string
  nome: string
  cep: string
  logradouro: string
  numero: string
  complemento: string
  bairro: string
  cidade: string
  uf: string
  email: string
}

export interface FormNota {
  tomador: TomadorForm
  descricao: string
}

export interface LancamentoParaNota {
  id: string
  tipo: 'entrada' | 'saida'
  valor: number
  descricao: string
  data_competencia: string
  status: string
  cliente_id: string | null
  cliente: string | null
  categoria: string | null
  form: FormNota
}

type Endereco = Partial<Record<'cep' | 'logradouro' | 'numero' | 'complemento' | 'bairro' | 'cidade' | 'uf', string>>

/** Entrada com o que precisa para a nota: cliente, endereço e a descrição sugerida. */
export async function lancamentoParaNota(sb: SupabaseClient, id: string, cfg: ConfigNota): Promise<LancamentoParaNota | null> {
  const { data, error } = await sb
    .from('lancamentos')
    .select('id,tipo,valor,descricao,data_competencia,status,cliente_id, cliente:clientes(nome,cpf_cnpj,email,endereco), categoria:categorias(nome)')
    .eq('id', id)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) return null
  const l = data as unknown as {
    id: string; tipo: 'entrada' | 'saida'; valor: unknown; descricao: string; data_competencia: string; status: string; cliente_id: string | null
    cliente: { nome: string; cpf_cnpj: string | null; email: string | null; endereco: Endereco | null } | null
    categoria: { nome: string } | null
  }
  const e = l.cliente?.endereco ?? {}
  const t = (s: string | null | undefined) => (s ?? '').trim()
  return {
    id: l.id,
    tipo: l.tipo,
    valor: Number(l.valor),
    descricao: l.descricao,
    data_competencia: l.data_competencia,
    status: l.status,
    cliente_id: l.cliente_id,
    cliente: l.cliente?.nome ?? null,
    categoria: l.categoria?.nome ?? null,
    form: {
      tomador: {
        doc: mascaraDoc(l.cliente?.cpf_cnpj ?? ''),
        nome: t(l.cliente?.nome),
        cep: t(e.cep), logradouro: t(e.logradouro), numero: t(e.numero), complemento: t(e.complemento),
        bairro: t(e.bairro), cidade: t(e.cidade), uf: t(e.uf),
        email: t(l.cliente?.email),
      },
      descricao: descricaoSugerida({ descricao: l.descricao, data_competencia: l.data_competencia, categoria: l.categoria?.nome }, cfg.descricao_mensalidade),
    },
  }
}

export type StatusNota = 'processando' | 'emitida' | 'erro' | 'cancelada'

export interface Nota {
  id: string
  lancamento_id: string | null
  status: StatusNota
  ambiente: Ambiente
  numero: string | null
  chave_acesso: string | null
  serie: string
  numero_dps: number
  competencia: string
  valor: number
  valor_iss: number
  valor_liquido: number | null
  iss_retido: boolean
  aliquota: number | null
  tomador_nome: string | null
  tomador_doc: string | null
  local_nome: string | null
  descricao: string
  mensagem: string | null
  emitida_em: string | null
  criado_em: string
}

export const COLUNAS_NOTA =
  'id,lancamento_id,status,ambiente,numero,chave_acesso,serie,numero_dps,competencia,valor,valor_iss,valor_liquido,iss_retido,aliquota,tomador_nome,tomador_doc,local_nome,descricao,mensagem,emitida_em,criado_em'

export function lerNota(n: Record<string, unknown>): Nota {
  return {
    ...(n as unknown as Nota),
    valor: Number(n.valor),
    valor_iss: Number(n.valor_iss),
    valor_liquido: n.valor_liquido == null ? null : Number(n.valor_liquido),
    aliquota: n.aliquota == null ? null : Number(n.aliquota),
  }
}

export async function notasDoLancamento(sb: SupabaseClient, lancamentoId: string): Promise<Nota[]> {
  const { data, error } = await sb.from('notas_fiscais').select(COLUNAS_NOTA).eq('lancamento_id', lancamentoId).order('criado_em', { ascending: false })
  if (error) throw new Error(error.message)
  return ((data ?? []) as Record<string, unknown>[]).map(lerNota)
}
