'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { carregarConfigNota, notasDoLancamento, type FormNota } from '@/lib/nfse/dados'
import { abreCertificado, certificadoGuardado, cifraCertificado, ErroCertificado } from '@/lib/nfse/certificado'
import { dataHoraBrasilia, montaDps, type Leiaute } from '@/lib/nfse/dps'
import { assinaDps, enviaDps, notaDaDps, SemResposta, type NfseAutorizada } from '@/lib/nfse/sefin'
import { issRetido, soDigitos, tipoDoc, valoresDaNota } from '@/lib/nfse/regras'
import { codigoIbge, ibgeMunicipality } from '@/lib/nfse/danfse/ibge-municipalities'

export type Resultado<T = undefined> = { ok: true; dados: T } | { ok: false; erro: string }

async function executa<T>(fn: () => Promise<T>): Promise<Resultado<T>> {
  try {
    return { ok: true, dados: await fn() }
  } catch (e) {
    return { ok: false, erro: e instanceof Error ? e.message : 'Erro inesperado.' }
  }
}

type Sb = Awaited<ReturnType<typeof createClient>>

async function sessao(): Promise<Sb> {
  const sb = await createClient()
  const { data } = await sb.auth.getUser()
  if (!data.user) throw new Error('Sua sessão expirou. Entre de novo.')
  return sb
}

const atualiza = (lancamentoId?: string) => {
  revalidatePath('/dashboard/notas')
  if (lancamentoId) revalidatePath(`/dashboard/lancamentos/${lancamentoId}`)
}

/** Confere o formulário e calcula o que vai na nota (o servidor é quem decide o ISS). */
function conferir(f: FormNota, ibgePrestador: string) {
  const t = f.tomador
  const nome = t.nome.trim()
  if (!nome) throw new Error('Falta o nome do cliente (tomador).')
  const tipo = tipoDoc(t.doc)
  if (tipo === 'invalido') throw new Error('CPF/CNPJ do cliente inválido. Confira os números.')
  let endereco = null
  let tomadorIbge: string | undefined
  if (tipo === 'cnpj') {
    tomadorIbge = codigoIbge(t.cidade, t.uf)
    if (!tomadorIbge) throw new Error(`Empresa: não achei a cidade "${t.cidade}/${t.uf}" do endereço do cliente.`)
    if (soDigitos(t.cep).length !== 8) throw new Error('Empresa: falta o CEP do cliente (8 números).')
    if (!t.logradouro.trim() || !t.numero.trim() || !t.bairro.trim()) throw new Error('Empresa: preencha rua, número e bairro do cliente.')
    endereco = { ibge: tomadorIbge, cep: t.cep, logradouro: t.logradouro, numero: t.numero, complemento: t.complemento || null, bairro: t.bairro }
  }
  const descricao = f.descricao.trim()
  if (descricao.length < 10) throw new Error('Escreva a descrição do serviço.')
  if (descricao.length > 2000) throw new Error('A descrição passou de 2.000 letras. Resuma um pouco.')
  const retido = issRetido(t.doc, tomadorIbge, ibgePrestador)
  return { tipo, nome, endereco, tomadorIbge, descricao, retido }
}

type ValoresIss = { iss_retido: boolean; aliquota: number | null; valor_iss: number; valor_liquido: number }

async function gravaEmitida(sb: Sb, notaId: string, dpsId: string, n: NfseAutorizada, iss?: ValoresIss) {
  const { error } = await sb.rpc('nfse_resultado', {
    p_nota: notaId,
    p: { status: 'emitida', dps_id: dpsId, numero: n.numero, chave_acesso: n.chave, xml: n.xml, emitida_em: n.emitidaEm, ...iss },
  })
  if (error) throw new Error(`A nota saiu (nº ${n.numero}), mas não consegui gravar no sistema: ${error.message}`)
}

async function gravaErro(sb: Sb, notaId: string, status: 'erro' | 'processando', mensagem: string, dpsId?: string) {
  await sb.rpc('nfse_resultado', { p_nota: notaId, p: { status, mensagem, ...(dpsId ? { dps_id: dpsId } : {}) } })
}

/**
 * Emite a nota de uma entrada: confere, reserva o número da DPS, assina, envia
 * e guarda o XML. Envio sem resposta fica "processando"; na próxima tentativa
 * o sistema pergunta à Receita se aquela DPS virou nota antes de mandar outra.
 */
export async function emitirNota(lancamentoId: string, form: FormNota): Promise<Resultado<{ id: string; numero: string }>> {
  return executa(async () => {
    const sb = await sessao()
    const cfg = await carregarConfigNota(sb)
    if (!cfg) throw new Error('Nota fiscal não configurada.')
    const { data: cifrado, error: eCert } = await sb.rpc('nfse_certificado')
    if (eCert) throw new Error(eCert.message)
    if (!cifrado) throw new Error('O certificado digital ainda não foi enviado: Configurações → Nota fiscal.')
    let cert
    try {
      cert = certificadoGuardado(cifrado as string)
    } catch (e) {
      throw new Error(e instanceof Error ? e.message : 'Certificado inválido.')
    }
    if (cert.validoAte.getTime() < Date.now()) throw new Error('O certificado digital venceu. Envie o novo em Configurações → Nota fiscal.')

    const ambiente = cfg.ambiente

    // tentativa anterior sem resposta: confere na Receita antes de mandar de novo
    const { data: pendentes } = await sb
      .from('notas_fiscais')
      .select('id,dps_id')
      .eq('lancamento_id', lancamentoId)
      .eq('ambiente', ambiente)
      .eq('status', 'processando')
    for (const p of (pendentes ?? []) as { id: string; dps_id: string | null }[]) {
      if (p.dps_id) {
        const achada = await notaDaDps(ambiente, p.dps_id, cert).catch((e) => {
          throw new Error(`Ainda sem resposta da Receita sobre o envio anterior (${e instanceof Error ? e.message : 'erro'}). Tente de novo em alguns minutos.`)
        })
        if (achada) {
          await gravaEmitida(sb, p.id, p.dps_id, achada)
          atualiza(lancamentoId)
          return { id: p.id, numero: achada.numero }
        }
      }
      await gravaErro(sb, p.id, 'erro', 'O envio anterior não chegou à Receita.')
    }

    const c = conferir(form, cfg.ibge)
    const local = ibgeMunicipality(cfg.ibge)
    const t = form.tomador
    const { data: ini, error: eIni } = await sb.rpc('nfse_iniciar', {
      p_lancamento: lancamentoId,
      p: {
        descricao: c.descricao,
        tomador: {
          tipo: c.tipo, doc: soDigitos(t.doc), nome: c.nome, cep: soDigitos(t.cep), logradouro: t.logradouro.trim(), numero: t.numero.trim(),
          complemento: t.complemento.trim(), bairro: t.bairro.trim(), cidade: t.cidade.trim(), uf: t.uf.trim().toUpperCase(),
          ibge: c.tomadorIbge ?? null, email: t.email.trim(),
        },
        local_ibge: cfg.ibge,
        local_nome: local ? `${local.name}/${local.state}` : `${cfg.cidade}/${cfg.uf}`,
        iss_retido: false,
        valor_iss: 0,
      },
    })
    if (eIni) throw new Error(eIni.message)
    const nota = ini as { id: string; serie: string; numero_dps: number; valor: number }
    const valor = Number(nota.valor)

    const valoresIss = (ret: boolean): ValoresIss => {
      const v = valoresDaNota(valor, ret, cfg.aliquota_iss ?? 0)
      return { iss_retido: ret, aliquota: ret ? cfg.aliquota_iss : null, valor_iss: v.valorIss, valor_liquido: v.liquido }
    }

    // produção restrita já exige a 1.02; produção ainda está na 1.01. Se a Receita recusar o esquema, tenta a próxima
    const ordem: Leiaute[] = ambiente === 'homologacao' ? ['v102', 'v102s', 'novo', 'antigo'] : ['antigo', 'novo', 'v102', 'v102s']
    let retido = c.retido
    let inverteu = false
    let ultimo = ''
    for (let i = 0; i < ordem.length; ) {
      if (retido && cfg.aliquota_iss == null) {
        const msg = 'A prefeitura manda o cliente reter o ISS nessa nota, mas a alíquota do ISS não está configurada. Peça ao contador e preencha em Configurações → Nota fiscal.'
        await gravaErro(sb, nota.id, 'erro', msg)
        atualiza(lancamentoId)
        throw new Error(msg)
      }
      const leiaute = ordem[i]
      const agora = new Date(Date.now() - 60_000)
      const hoje = dataHoraBrasilia(agora).slice(0, 10)
      const { id: dpsId, xml } = montaDps({
        ambiente, leiaute, serie: nota.serie, numero: nota.numero_dps, emissao: agora, competencia: hoje,
        prestador: {
          cnpj: cfg.cnpj, ibge: cfg.ibge, fone: cfg.fone, email: cfg.email, opSimpNac: cfg.op_simp_nac, regApTribSN: cfg.reg_ap_trib_sn,
          regEspTrib: cfg.reg_esp_trib, pTotTribSN: cfg.p_tot_trib_sn,
        },
        tomador: c.tipo === 'nenhum' ? null : { doc: t.doc, nome: c.nome, endereco: c.endereco, email: t.email || null },
        servico: { localIbge: cfg.ibge, cTribNac: cfg.ctribnac, cNBS: cfg.cnbs, descricao: c.descricao },
        valor,
        issRetido: retido,
        aliquota: retido ? cfg.aliquota_iss : null,
      })
      const assinado = assinaDps(xml, dpsId, cert)
      await gravaErro(sb, nota.id, 'processando', 'Enviando para a Receita…', dpsId)

      let r
      try {
        r = await enviaDps(ambiente, assinado, cert)
      } catch (e) {
        if (!(e instanceof SemResposta)) throw e
        const achada = await notaDaDps(ambiente, dpsId, cert).catch(() => null)
        if (achada) {
          await gravaEmitida(sb, nota.id, dpsId, achada, valoresIss(retido))
          atualiza(lancamentoId)
          return { id: nota.id, numero: achada.numero }
        }
        await gravaErro(sb, nota.id, 'processando', `Sem resposta da Receita (${e.message}). Tente de novo: o sistema confere antes de reenviar.`, dpsId)
        atualiza(lancamentoId)
        throw new Error('A Receita não respondeu. Espere um minuto e clique em emitir de novo: o sistema confere se a nota saiu antes de mandar outra.')
      }
      if (r.ok) {
        await gravaEmitida(sb, nota.id, dpsId, r.nfse, valoresIss(retido))
        atualiza(lancamentoId)
        return { id: nota.id, numero: r.nfse.numero }
      }
      // mostra o erro da variação mais provável, a não ser que seja só a versão do leiaute
      if (!ultimo || ultimo.includes("'versao'")) ultimo = r.mensagem
      // E0657 = a prefeitura tem outra regra de retenção: inverte uma vez
      if (!inverteu && r.erros.some((x) => x.codigo === 'E0657')) {
        retido = !retido
        inverteu = true
        ultimo = ''
        continue
      }
      // E1235 = falha no esquema XML: tenta a próxima variação
      if (!r.erros.some((x) => x.codigo === 'E1235')) break
      i++
    }
    await gravaErro(sb, nota.id, 'erro', ultimo)
    atualiza(lancamentoId)
    throw new Error(`A Receita recusou: ${ultimo}`)
  })
}

/** Notas da entrada (para a tela atualizar depois de emitir). */
export async function notasDaEntrada(lancamentoId: string) {
  return executa(async () => notasDoLancamento(await sessao(), lancamentoId))
}

/** Dados públicos do CNPJ (BrasilAPI) para preencher nome e endereço do cliente. */
export async function buscarCnpj(cnpj: string): Promise<Resultado<{ nome: string; cep: string; logradouro: string; numero: string; complemento: string; bairro: string; cidade: string; uf: string; email: string }>> {
  return executa(async () => {
    await sessao()
    const d = soDigitos(cnpj)
    if (tipoDoc(d) !== 'cnpj') throw new Error('Digite um CNPJ válido.')
    let r: Response
    try {
      r = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${d}`, { signal: AbortSignal.timeout(10_000), cache: 'no-store' })
    } catch {
      throw new Error('A consulta do CNPJ não respondeu. Preencha à mão.')
    }
    if (r.status === 404) throw new Error('CNPJ não encontrado na Receita.')
    if (!r.ok) throw new Error('A consulta do CNPJ falhou. Preencha à mão.')
    const j = (await r.json()) as Record<string, unknown>
    const s = (k: string) => (typeof j[k] === 'string' ? (j[k] as string).trim() : typeof j[k] === 'number' ? String(j[k]) : '')
    const tipoLogr = s('descricao_tipo_de_logradouro')
    const logr = s('logradouro')
    return {
      nome: s('razao_social'),
      cep: s('cep').replace(/\D/g, ''),
      logradouro: tipoLogr && !logr.toUpperCase().startsWith(tipoLogr.toUpperCase()) ? `${tipoLogr} ${logr}` : logr,
      numero: s('numero') || 'S/N',
      complemento: s('complemento'),
      bairro: s('bairro'),
      cidade: s('municipio'),
      uf: s('uf'),
      email: s('email').toLowerCase(),
    }
  })
}

/* ------------------------------------------------------------------ configuração */

/** Recebe o .pfx e a senha, confere, cifra e guarda. Nada disso volta para a tela. */
export async function salvarCertificado(fd: FormData): Promise<Resultado<{ titular: string; validade: string }>> {
  return executa(async () => {
    const sb = await sessao()
    const arquivo = fd.get('arquivo')
    const senha = String(fd.get('senha') ?? '')
    if (!(arquivo instanceof File) || arquivo.size === 0) throw new Error('Escolha o arquivo do certificado (.pfx).')
    if (arquivo.size > 100_000) throw new Error('Arquivo grande demais para ser um certificado A1.')
    if (!senha) throw new Error('Digite a senha do certificado.')
    const cfg = await carregarConfigNota(sb)
    if (!cfg) throw new Error('Nota fiscal não configurada.')
    const pfx = Buffer.from(await arquivo.arrayBuffer())
    let cert
    try {
      cert = abreCertificado(pfx, senha)
    } catch (e) {
      throw new Error(e instanceof ErroCertificado ? e.message : 'Não consegui abrir o certificado.')
    }
    if (cert.cnpj && cert.cnpj !== soDigitos(cfg.cnpj)) throw new Error(`Esse certificado é do CNPJ ${cert.cnpj}, não do CNPJ da nota (${cfg.cnpj}).`)
    if (cert.validoAte.getTime() < Date.now()) throw new Error('Esse certificado já venceu.')
    let cifrado
    try {
      cifrado = cifraCertificado(pfx, senha)
    } catch (e) {
      throw new Error(e instanceof Error ? e.message : 'Erro ao cifrar.')
    }
    const { error } = await sb.rpc('nfse_salvar_certificado', {
      p_cifrado: cifrado, p_titular: cert.titular, p_cnpj: cert.cnpj, p_validade: cert.validoAte.toISOString(),
    })
    if (error) throw new Error(error.message)
    revalidatePath('/dashboard/configuracoes/nota-fiscal')
    atualiza()
    return { titular: cert.titular, validade: cert.validoAte.toISOString() }
  })
}

export interface AjustesNota {
  ambiente: 'homologacao' | 'producao'
  inscricao_municipal: string
  fone: string
  email: string
  aliquota_iss: string
  descricao_mensalidade: string
}

export async function salvarAjustesNota(a: AjustesNota): Promise<Resultado> {
  return executa(async () => {
    const sb = await sessao()
    if (!['homologacao', 'producao'].includes(a.ambiente)) throw new Error('Ambiente inválido.')
    const txt = a.aliquota_iss.trim().replace(',', '.')
    const aliquota = txt ? Number(txt) : null
    if (aliquota != null && !(aliquota >= 0 && aliquota <= 5)) throw new Error('Alíquota do ISS entre 0 e 5%.')
    const modelo = a.descricao_mensalidade.trim()
    if (modelo.length < 10) throw new Error('Escreva a descrição da mensalidade.')
    const { error } = await sb
      .from('nfse_config')
      .update({
        ambiente: a.ambiente,
        inscricao_municipal: a.inscricao_municipal.trim() || null,
        fone: soDigitos(a.fone) || null,
        email: a.email.trim() || null,
        aliquota_iss: aliquota,
        descricao_mensalidade: modelo,
        atualizado_em: new Date().toISOString(),
      })
      .eq('id', true)
    if (error) throw new Error(error.message)
    revalidatePath('/dashboard/configuracoes/nota-fiscal')
    atualiza()
    return undefined
  })
}
