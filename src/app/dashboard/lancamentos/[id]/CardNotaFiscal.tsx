import Link from "next/link";
import { FileText } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { formatDiaBrasilia } from "@/lib/format";
import { carregarConfigNota, notasDoLancamento } from "@/lib/nfse/dados";

/** Nota fiscal da entrada: a que já saiu ou o botão de emitir. */
export async function CardNotaFiscal({ lancamentoId, pago }: { lancamentoId: string; pago: boolean }) {
  const supabase = await createClient();
  const cfg = await carregarConfigNota(supabase).catch(() => null);
  if (!cfg) return null;
  const notas = (await notasDoLancamento(supabase, lancamentoId).catch(() => [])).filter((n) => n.ambiente === cfg.ambiente);
  const emitida = notas.find((n) => n.status === "emitida");
  const falha = notas.find((n) => n.status === "erro" || n.status === "processando");
  const teste = cfg.ambiente === "homologacao";

  return (
    <div className="card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "1rem", flexWrap: "wrap", maxWidth: "38rem", marginBottom: "1rem" }}>
      <div style={{ display: "flex", gap: ".7rem", alignItems: "center" }}>
        <FileText size={20} color="var(--primary-dark)" />
        <div>
          <p style={{ margin: 0, fontWeight: 700, fontSize: ".92rem" }}>
            {emitida ? `Nota fiscal nº ${emitida.numero}` : "Nota fiscal"}
            {teste && <span className="badge" data-tom="teste" style={{ marginLeft: ".5rem" }}>Teste</span>}
          </p>
          <p style={{ margin: 0, fontSize: ".8rem", color: falha && !emitida ? "var(--negative)" : "var(--foreground-soft)" }}>
            {emitida
              ? `Emitida em ${formatDiaBrasilia(emitida.emitida_em ?? emitida.criado_em)}`
              : falha
                ? "A última tentativa não deu certo."
                : pago
                  ? "Ainda sem nota."
                  : "Ainda sem nota (entrada pendente)."}
          </p>
        </div>
      </div>
      {emitida ? (
        <Link className="btn-secondary" href={`/dashboard/notas/${emitida.id}`}>Ver nota</Link>
      ) : (
        <Link className="btn-primary" href={`/dashboard/notas/emitir/${lancamentoId}`}>Emitir nota fiscal</Link>
      )}
    </div>
  );
}
