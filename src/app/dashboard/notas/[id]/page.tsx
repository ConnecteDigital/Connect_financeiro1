import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckCircle2, Download, FileText, ExternalLink } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { formatCurrency, formatDate } from "@/lib/format";
import { COLUNAS_NOTA, lerNota, NOME_AMBIENTE } from "@/lib/nfse/dados";
import { mascaraDoc } from "@/lib/nfse/regras";
import { consultaPublica } from "@/lib/nfse/sefin";

const STATUS: Record<string, { rotulo: string; tom: string }> = {
  emitida: { rotulo: "Emitida", tom: "ok" },
  processando: { rotulo: "Processando", tom: "aviso" },
  erro: { rotulo: "Erro", tom: "erro" },
  cancelada: { rotulo: "Cancelada", tom: "" },
};

const dataHora = (iso: string) =>
  new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" }).format(new Date(iso));

export default async function NotaPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ nova?: string }>;
}) {
  const { id } = await params;
  const { nova } = await searchParams;
  const supabase = await createClient();
  const { data } = await supabase.from("notas_fiscais").select(COLUNAS_NOTA).eq("id", id).maybeSingle();
  if (!data) notFound();
  const n = lerNota(data as Record<string, unknown>);
  const st = STATUS[n.status] ?? { rotulo: n.status, tom: "" };
  const teste = n.ambiente === "homologacao";

  return (
    <>
      <div className="page-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: "1rem", flexWrap: "wrap" }}>
        <div>
          <h1>{n.numero ? `Nota nº ${n.numero}` : `DPS ${n.serie}/${n.numero_dps}`}</h1>
          <p>
            {n.tomador_nome ?? "Sem tomador"} · {formatCurrency(n.valor)}
          </p>
        </div>
        <div style={{ display: "flex", gap: ".4rem" }}>
          <span className="badge" data-tom={st.tom}>{st.rotulo}</span>
          {teste && <span className="badge" data-tom="teste">Teste · sem valor fiscal</span>}
        </div>
      </div>

      <div style={{ display: "grid", gap: "1rem", maxWidth: "44rem" }}>
        {n.status === "emitida" && (
          <div className="card" style={{ display: "grid", gap: ".9rem" }}>
            {nova && (
              <p className="note-box" data-tom="ok" style={{ margin: 0, display: "flex", gap: ".5rem", alignItems: "center" }}>
                <CheckCircle2 size={17} color="var(--positive)" /> Nota emitida{teste ? " no ambiente de teste da Receita" : ""}.
              </p>
            )}
            <div style={{ display: "flex", gap: ".6rem", flexWrap: "wrap" }}>
              <a className="btn-primary" href={`/api/notas/${n.id}/pdf`} target="_blank" rel="noreferrer">
                <FileText size={16} /> Abrir PDF
              </a>
              <a className="btn-secondary" href={`/api/notas/${n.id}/pdf?baixar=1`}>
                <Download size={16} /> Baixar
              </a>
              {n.chave_acesso && !teste && (
                <a className="btn-secondary" href={consultaPublica(n.chave_acesso)} target="_blank" rel="noreferrer">
                  <ExternalLink size={16} /> Consultar no portal
                </a>
              )}
            </div>
          </div>
        )}

        {(n.status === "erro" || n.status === "processando") && (
          <div className="card" style={{ display: "grid", gap: ".8rem" }}>
            {n.mensagem && <p className="note-box" data-tom={n.status === "erro" ? "erro" : "aviso"} style={{ margin: 0 }}>{n.mensagem}</p>}
            {n.lancamento_id && (
              <Link className="btn-primary" href={`/dashboard/notas/emitir/${n.lancamento_id}`}>
                Corrigir e emitir de novo
              </Link>
            )}
          </div>
        )}

        <div className="card">
          <dl className="info-grid">
            <div>
              <dt>Número</dt>
              <dd>{n.numero ?? "—"}</dd>
            </div>
            <div>
              <dt>DPS</dt>
              <dd>{n.serie}/{n.numero_dps}</dd>
            </div>
            <div>
              <dt>Emitida em</dt>
              <dd>{n.emitida_em ? dataHora(n.emitida_em) : "—"}</dd>
            </div>
            <div>
              <dt>Competência</dt>
              <dd>{formatDate(n.competencia)}</dd>
            </div>
            <div style={{ gridColumn: "1 / -1" }}>
              <dt>Cliente</dt>
              <dd>
                {n.tomador_nome ?? "Sem tomador"}
                {n.tomador_doc ? ` · ${mascaraDoc(n.tomador_doc)}` : ""}
              </dd>
            </div>
            <div>
              <dt>Valor</dt>
              <dd>{formatCurrency(n.valor)}</dd>
            </div>
            <div>
              <dt>ISS</dt>
              <dd>{n.iss_retido ? `Retido · ${formatCurrency(n.valor_iss)}` : "Não retido"}</dd>
            </div>
            <div>
              <dt>Líquido</dt>
              <dd>{formatCurrency(n.valor_liquido ?? n.valor)}</dd>
            </div>
            <div>
              <dt>Ambiente</dt>
              <dd>{NOME_AMBIENTE[n.ambiente]}</dd>
            </div>
            {n.chave_acesso && (
              <div style={{ gridColumn: "1 / -1" }}>
                <dt>Chave de acesso</dt>
                <dd style={{ wordBreak: "break-all", fontSize: ".8rem" }}>{n.chave_acesso}</dd>
              </div>
            )}
          </dl>
        </div>

        <div className="card">
          <p className="section-label">Descrição</p>
          <p style={{ margin: 0, fontSize: ".9rem", whiteSpace: "pre-line" }}>{n.descricao}</p>
        </div>

        {n.lancamento_id && (
          <p style={{ margin: 0, fontSize: ".85rem" }}>
            <Link href={`/dashboard/lancamentos/${n.lancamento_id}`}>Ver o lançamento</Link>
          </p>
        )}
      </div>
    </>
  );
}
