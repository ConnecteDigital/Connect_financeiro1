import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { carregarConfigNota, lancamentoParaNota, notasDoLancamento, situacaoCertificado } from "@/lib/nfse/dados";
import { ibgeMunicipality } from "@/lib/nfse/danfse/ibge-municipalities";
import { FormEmitir } from "./FormEmitir";

// emitir espera a Receita responder (e às vezes tenta de novo)
export const maxDuration = 60;

const agora = () => new Date();

export default async function EmitirNotaPage({ params }: { params: Promise<{ lancamentoId: string }> }) {
  const { lancamentoId } = await params;
  const supabase = await createClient();
  const cfg = await carregarConfigNota(supabase);
  if (!cfg) {
    return (
      <p className="placeholder-note">
        A nota fiscal ainda não foi configurada no banco. Rode a migração <code>0002_nfse.sql</code> no Supabase.
      </p>
    );
  }
  const lancamento = await lancamentoParaNota(supabase, lancamentoId, cfg);
  if (!lancamento) notFound();
  const notas = await notasDoLancamento(supabase, lancamentoId);
  const valendo = notas.find((n) => n.ambiente === cfg.ambiente && n.status === "emitida");
  if (valendo) redirect(`/dashboard/notas/${valendo.id}`);

  const ultimaFalha = notas.find((n) => n.ambiente === cfg.ambiente && (n.status === "erro" || n.status === "processando"));
  const local = ibgeMunicipality(cfg.ibge);

  return (
    <>
      <div className="page-header">
        <h1>Emitir nota fiscal</h1>
        <p>
          <Link href={`/dashboard/lancamentos/${lancamento.id}`}>{lancamento.descricao}</Link>
          {lancamento.cliente ? ` · ${lancamento.cliente}` : ""}
        </p>
      </div>

      {lancamento.tipo !== "entrada" ? (
        <p className="placeholder-note">Nota fiscal só sai de entrada.</p>
      ) : (
        <FormEmitir
          lancamentoId={lancamento.id}
          valor={lancamento.valor}
          pago={lancamento.status === "pago"}
          formInicial={lancamento.form}
          ambiente={cfg.ambiente}
          certificado={situacaoCertificado(cfg, agora())}
          aliquota={cfg.aliquota_iss}
          localServico={local ? `${local.name}/${local.state}` : `${cfg.cidade ?? ""}/${cfg.uf ?? ""}`}
          erroAnterior={ultimaFalha?.mensagem ?? null}
        />
      )}
    </>
  );
}
