import Link from "next/link";
import { startOfMonth, endOfMonth, format, parseISO, isValid } from "date-fns";
import { createClient } from "@/lib/supabase/server";
import { formatCurrency, formatDate } from "@/lib/format";
import { LancamentosFiltro } from "./LancamentosFiltro";

const STATUS_LABEL: Record<string, string> = {
  pendente: "Pendente",
  pago: "Pago",
  vencido: "Vencido",
};

const POR_PAGINA = 30;
const ISO = (d: Date) => format(d, "yyyy-MM-dd");

function periodoValido(v: string | undefined): Date | null {
  if (!v) return null;
  const d = parseISO(v);
  return isValid(d) ? d : null;
}

export default async function LancamentosPage({
  searchParams,
}: {
  searchParams: Promise<{ tipo?: string; categoria?: string; pagina?: string; inicio?: string; fim?: string }>;
}) {
  const { tipo, categoria, pagina, inicio, fim } = await searchParams;
  const paginaAtual = Math.max(1, Number(pagina) || 1);
  const hoje = new Date();
  const isoInicio = ISO(periodoValido(inicio) ?? startOfMonth(hoje));
  const isoFim = ISO(periodoValido(fim) ?? endOfMonth(hoje));
  const supabase = await createClient();

  const [{ data: categorias }, resultado] = await Promise.all([
    supabase.from("categorias").select("id, nome, grupos_categoria(secao)").order("nome"),
    (() => {
      let query = supabase
        .from("v_lancamentos")
        .select(
          "id, tipo, valor, descricao, data_competencia, status_efetivo, clientes(nome), categorias(nome), contas(nome)",
          { count: "exact" }
        )
        .gte("data_competencia", isoInicio)
        .lte("data_competencia", isoFim);
      if (tipo === "entrada" || tipo === "saida") query = query.eq("tipo", tipo);
      if (categoria) query = query.eq("categoria_id", categoria);
      return query
        .order("data_competencia", { ascending: true })
        .range((paginaAtual - 1) * POR_PAGINA, paginaAtual * POR_PAGINA - 1);
    })(),
  ]);

  const { data: lancamentos, error, count } = resultado;

  // nota fiscal das entradas desta página (no ambiente atual); sem as tabelas da nota, só não mostra
  const idsEntrada = (lancamentos ?? []).filter((l) => l.tipo === "entrada").map((l) => l.id as string);
  const { data: cfgNota } = await supabase.from("nfse_config").select("ambiente").maybeSingle();
  const { data: notasPagina } =
    cfgNota && idsEntrada.length
      ? await supabase
          .from("notas_fiscais")
          .select("id, lancamento_id, numero")
          .eq("ambiente", cfgNota.ambiente)
          .eq("status", "emitida")
          .in("lancamento_id", idsEntrada)
      : { data: null };
  const notaDe = new Map((notasPagina ?? []).map((n) => [n.lancamento_id as string, n as { id: string; numero: string | null }]));

  const categoriasFiltro =
    categorias?.map((c) => ({
      id: c.id,
      nome: c.nome,
      secao: (c.grupos_categoria as unknown as { secao: string } | null)?.secao ?? "",
    })) ?? [];

  const totalPaginas = Math.max(1, Math.ceil((count ?? 0) / POR_PAGINA));

  function hrefPagina(p: number) {
    const params = new URLSearchParams();
    if (tipo) params.set("tipo", tipo);
    if (categoria) params.set("categoria", categoria);
    params.set("inicio", isoInicio);
    params.set("fim", isoFim);
    params.set("pagina", String(p));
    return `/dashboard/lancamentos?${params.toString()}`;
  }

  return (
    <>
      <div className="page-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end" }}>
        <div>
          <h1>Entradas e Saídas</h1>
          <p>Ordenado por competência — mesmo critério usado em Contas a receber/pagar.</p>
        </div>
        <Link href="/dashboard/lancamentos/novo" className="btn-primary">
          Novo lançamento
        </Link>
      </div>

      {error ? (
        <p className="placeholder-note">
          Sem conexão com o Supabase ainda. Assim que as chaves estiverem configuradas, o
          histórico completo aparece aqui.
        </p>
      ) : (
        <>
          <LancamentosFiltro
            tipo={tipo === "entrada" || tipo === "saida" ? tipo : ""}
            categoriaId={categoria ?? ""}
            categorias={categoriasFiltro}
            inicio={isoInicio}
            fim={isoFim}
          />

          {lancamentos && lancamentos.length > 0 ? (
            <div className="card">
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: ".88rem" }}>
                <thead>
                  <tr style={{ textAlign: "left", fontSize: ".75rem", color: "var(--foreground-soft)" }}>
                    <th style={{ padding: ".4rem .5rem .4rem 0" }}>Data</th>
                    <th style={{ padding: ".4rem .5rem" }}>Descrição</th>
                    <th style={{ padding: ".4rem .5rem" }}>Cliente</th>
                    <th style={{ padding: ".4rem .5rem" }}>Categoria</th>
                    <th style={{ padding: ".4rem .5rem" }}>Conta</th>
                    <th style={{ padding: ".4rem .5rem" }}>Status</th>
                    {cfgNota && <th style={{ padding: ".4rem .5rem" }}>NF</th>}
                    <th style={{ padding: ".4rem 0 .4rem .5rem", textAlign: "right" }}>Valor</th>
                  </tr>
                </thead>
                <tbody>
                  {lancamentos.map((l) => (
                    <tr key={l.id} style={{ borderTop: "1px solid var(--border)" }}>
                      <td style={{ padding: ".5rem .5rem .5rem 0" }}>{formatDate(l.data_competencia)}</td>
                      <td style={{ padding: ".5rem" }}>
                        <Link href={`/dashboard/lancamentos/${l.id}`}>{l.descricao}</Link>
                      </td>
                      <td style={{ padding: ".5rem", color: "var(--foreground-soft)" }}>
                        {(l.clientes as unknown as { nome: string } | null)?.nome ?? "—"}
                      </td>
                      <td style={{ padding: ".5rem", color: "var(--foreground-soft)" }}>
                        {(l.categorias as unknown as { nome: string } | null)?.nome ?? "—"}
                      </td>
                      <td style={{ padding: ".5rem", color: "var(--foreground-soft)" }}>
                        {(l.contas as unknown as { nome: string } | null)?.nome ?? "—"}
                      </td>
                      <td style={{ padding: ".5rem" }}>{STATUS_LABEL[l.status_efetivo] ?? l.status_efetivo}</td>
                      {cfgNota && (
                        <td style={{ padding: ".5rem", whiteSpace: "nowrap" }}>
                          {l.tipo !== "entrada" ? null : notaDe.get(l.id) ? (
                            <Link href={`/dashboard/notas/${notaDe.get(l.id)!.id}`} style={{ color: "var(--positive)", fontWeight: 600 }}>
                              Nº {notaDe.get(l.id)!.numero}
                            </Link>
                          ) : l.status_efetivo === "pago" ? (
                            <Link href={`/dashboard/notas/emitir/${l.id}`} style={{ color: "var(--primary-dark)", fontWeight: 600 }}>
                              Emitir
                            </Link>
                          ) : null}
                        </td>
                      )}
                      <td
                        style={{
                          padding: ".5rem 0 .5rem .5rem",
                          textAlign: "right",
                          fontVariantNumeric: "tabular-nums",
                          color: l.tipo === "entrada" ? "var(--positive)" : "var(--negative)",
                        }}
                      >
                        {l.tipo === "saida" ? "-" : ""}
                        {formatCurrency(Number(l.valor))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {totalPaginas > 1 && (
                <div style={{ display: "flex", justifyContent: "center", alignItems: "center", gap: ".5rem", marginTop: "1rem" }}>
                  {paginaAtual > 1 && (
                    <Link href={hrefPagina(paginaAtual - 1)} className="btn-secondary" style={{ padding: ".3rem .7rem", fontSize: ".8rem" }}>
                      {"<"}
                    </Link>
                  )}
                  <span style={{ fontSize: ".82rem", color: "var(--foreground-soft)" }}>
                    Página {paginaAtual} de {totalPaginas} — {count} lançamentos
                  </span>
                  {paginaAtual < totalPaginas && (
                    <Link href={hrefPagina(paginaAtual + 1)} className="btn-secondary" style={{ padding: ".3rem .7rem", fontSize: ".8rem" }}>
                      {">"}
                    </Link>
                  )}
                </div>
              )}
            </div>
          ) : (
            <p className="placeholder-note">Nenhum lançamento encontrado nesse período/filtro.</p>
          )}
        </>
      )}
    </>
  );
}
