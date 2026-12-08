import Link from "next/link";
import { format, subDays } from "date-fns";
import { createClient } from "@/lib/supabase/server";
import { formatCurrency, formatDate, formatDiaBrasilia } from "@/lib/format";
import { carregarConfigNota, COLUNAS_NOTA, lerNota, situacaoCertificado } from "@/lib/nfse/dados";

const STATUS: Record<string, { rotulo: string; tom: string }> = {
  emitida: { rotulo: "Emitida", tom: "ok" },
  processando: { rotulo: "Processando", tom: "aviso" },
  erro: { rotulo: "Erro", tom: "erro" },
  cancelada: { rotulo: "Cancelada", tom: "" },
};

const agora = () => new Date();
const DIAS_SEM_NOTA = 60;

export default async function NotasPage() {
  const supabase = await createClient();
  const cfg = await carregarConfigNota(supabase).catch(() => null);
  if (!cfg) {
    return (
      <>
        <div className="page-header">
          <h1>Notas fiscais</h1>
        </div>
        <p className="placeholder-note">
          A nota fiscal ainda não foi configurada no banco. Rode a migração <code>0002_nfse.sql</code> no Supabase.
        </p>
      </>
    );
  }
  const hoje = agora();
  const desde = format(subDays(hoje, DIAS_SEM_NOTA), "yyyy-MM-dd");

  const [{ data: notasRaw }, { data: entradas }] = await Promise.all([
    supabase.from("notas_fiscais").select(COLUNAS_NOTA).eq("ambiente", cfg.ambiente).order("criado_em", { ascending: false }).limit(100),
    supabase
      .from("lancamentos")
      .select("id, valor, descricao, data_pagamento, clientes(nome), categorias(nome)")
      .eq("tipo", "entrada")
      .eq("status", "pago")
      .gte("data_pagamento", desde)
      .order("data_pagamento", { ascending: false })
      .limit(200),
  ]);
  const notas = ((notasRaw ?? []) as Record<string, unknown>[]).map(lerNota);

  // entradas que já têm nota valendo neste ambiente
  const ids = (entradas ?? []).map((e) => e.id);
  const { data: comNota } = ids.length
    ? await supabase.from("notas_fiscais").select("lancamento_id").eq("ambiente", cfg.ambiente).eq("status", "emitida").in("lancamento_id", ids)
    : { data: [] };
  const jaTem = new Set((comNota ?? []).map((n) => n.lancamento_id as string));
  const semNota = (entradas ?? []).filter((e) => !jaTem.has(e.id));

  const cert = situacaoCertificado(cfg, hoje);
  const teste = cfg.ambiente === "homologacao";

  return (
    <>
      <div className="page-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: "1rem", flexWrap: "wrap" }}>
        <div>
          <h1>Notas fiscais</h1>
          <p>Emita a nota das entradas recebidas. Mensalidade já vem com a descrição pronta.</p>
        </div>
        {teste && <span className="badge" data-tom="teste">Modo teste · sem valor fiscal</span>}
      </div>

      <div style={{ display: "grid", gap: "1rem" }}>
        {(cert === "sem" || cert === "vencido" || cert === "vencendo") && (
          <p className="note-box" data-tom={cert === "vencendo" ? "aviso" : "erro"} style={{ margin: 0 }}>
            {cert === "sem"
              ? "O certificado digital ainda não foi enviado."
              : cert === "vencido"
                ? "O certificado digital venceu."
                : `O certificado digital vence em ${formatDate(cfg.cert_validade!)}. Providencie a renovação.`}{" "}
            <Link href="/dashboard/configuracoes/nota-fiscal">Configurações → Nota fiscal</Link>
          </p>
        )}
        {teste && (
          <p className="note-box" data-tom="aviso" style={{ margin: 0 }}>
            Modo teste: as notas vão para o ambiente de teste da Receita e não têm valor fiscal. Quando estiver tudo certo, troque para Produção em{" "}
            <Link href="/dashboard/configuracoes/nota-fiscal">Configurações → Nota fiscal</Link>.
          </p>
        )}

        <div className="card">
          <h2 className="card-title">
            Recebidas sem nota <span className="badge">{semNota.length}</span>
          </h2>
          {semNota.length === 0 ? (
            <p style={{ margin: 0, fontSize: ".88rem", color: "var(--foreground-soft)" }}>Nenhuma entrada recebida nos últimos {DIAS_SEM_NOTA} dias está sem nota.</p>
          ) : (
            <div className="table-scroll">
              <table className="table-notas">
                <thead>
                  <tr>
                    <th>Recebido</th>
                    <th>Cliente</th>
                    <th>Descrição</th>
                    <th>Valor</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {semNota.map((e) => (
                    <tr key={e.id}>
                      <td>{e.data_pagamento ? formatDate(e.data_pagamento) : "—"}</td>
                      <td>{(e.clientes as unknown as { nome: string } | null)?.nome ?? "—"}</td>
                      <td style={{ color: "var(--foreground-soft)" }}>
                        <Link href={`/dashboard/lancamentos/${e.id}`}>{e.descricao}</Link>
                        {(e.categorias as unknown as { nome: string } | null)?.nome ? ` · ${(e.categorias as unknown as { nome: string }).nome}` : ""}
                      </td>
                      <td style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{formatCurrency(Number(e.valor))}</td>
                      <td>
                        <Link className="btn-primary" style={{ padding: ".35rem .7rem", fontSize: ".8rem" }} href={`/dashboard/notas/emitir/${e.id}`}>
                          Emitir
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="card">
          <h2 className="card-title">Notas {teste ? "de teste" : "emitidas"}</h2>
          {notas.length === 0 ? (
            <p style={{ margin: 0, fontSize: ".88rem", color: "var(--foreground-soft)" }}>Nenhuma nota ainda.</p>
          ) : (
            <div className="table-scroll">
              <table className="table-notas">
                <thead>
                  <tr>
                    <th>Nº</th>
                    <th>Data</th>
                    <th>Cliente</th>
                    <th>Status</th>
                    <th>Valor</th>
                  </tr>
                </thead>
                <tbody>
                  {notas.map((n) => {
                    const st = STATUS[n.status] ?? { rotulo: n.status, tom: "" };
                    return (
                      <tr key={n.id}>
                        <td>
                          <Link href={`/dashboard/notas/${n.id}`}>{n.numero ?? `DPS ${n.numero_dps}`}</Link>
                        </td>
                        <td>{formatDiaBrasilia(n.emitida_em ?? n.criado_em)}</td>
                        <td>{n.tomador_nome ?? "Sem tomador"}</td>
                        <td>
                          <span className="badge" data-tom={st.tom}>{st.rotulo}</span>
                        </td>
                        <td style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{formatCurrency(n.valor)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
