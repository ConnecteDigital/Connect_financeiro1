import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { carregarConfigNota, situacaoCertificado } from "@/lib/nfse/dados";
import { mascaraDoc } from "@/lib/nfse/regras";
import { ConfigNotaForm } from "./ConfigNotaForm";

const agora = () => new Date();

const REG_ESP: Record<number, string> = {
  0: "Nenhum",
  1: "Ato cooperado",
  2: "Estimativa",
  3: "ME/EPP",
  4: "Notário ou registrador",
  5: "Profissional autônomo",
  6: "Sociedade de profissionais",
  9: "Outros",
};

const codigo = (c: string) => (c.length === 6 ? `${c.slice(0, 2)}.${c.slice(2, 4)}.${c.slice(4)}` : c);
const nbs = (c: string | null) => (c && c.length === 9 ? `${c[0]}.${c.slice(1, 5)}.${c.slice(5, 7)}.${c.slice(7)}` : c ?? "—");

export default async function ConfigNotaFiscalPage() {
  const supabase = await createClient();
  const cfg = await carregarConfigNota(supabase).catch(() => null);

  return (
    <>
      <div className="page-header">
        <h1>Nota fiscal</h1>
        <p>
          <Link href="/dashboard/configuracoes">Configurações</Link> · certificado digital, ambiente e dados da nota.
        </p>
      </div>

      {!cfg ? (
        <p className="placeholder-note">
          A nota fiscal ainda não foi configurada no banco. Rode a migração <code>0002_nfse.sql</code> no Supabase.
        </p>
      ) : (
        <div style={{ display: "grid", gap: "1rem", maxWidth: "40rem" }}>
          <ConfigNotaForm
            situacao={situacaoCertificado(cfg, agora())}
            cert={{ titular: cfg.cert_titular, cnpj: cfg.cert_cnpj, validade: cfg.cert_validade, enviadoEm: cfg.cert_enviado_em }}
            ajustes={{
              ambiente: cfg.ambiente,
              inscricao_municipal: cfg.inscricao_municipal ?? "",
              fone: cfg.fone ?? "",
              email: cfg.email ?? "",
              aliquota_iss: cfg.aliquota_iss == null ? "" : String(cfg.aliquota_iss).replace(".", ","),
              descricao_mensalidade: cfg.descricao_mensalidade,
            }}
          />

          <div className="card">
            <h2 className="card-title">Prestador</h2>
            <dl className="info-grid">
              <div style={{ gridColumn: "1 / -1" }}>
                <dt>Empresa</dt>
                <dd>{cfg.razao_social}</dd>
              </div>
              <div>
                <dt>CNPJ</dt>
                <dd>{mascaraDoc(cfg.cnpj)}</dd>
              </div>
              <div>
                <dt>Município</dt>
                <dd>{cfg.cidade}/{cfg.uf}</dd>
              </div>
              <div style={{ gridColumn: "1 / -1" }}>
                <dt>Endereço</dt>
                <dd>{[cfg.logradouro, cfg.numero, cfg.bairro].filter(Boolean).join(", ")}</dd>
              </div>
              <div>
                <dt>Simples Nacional</dt>
                <dd>{cfg.op_simp_nac === 3 ? "ME/EPP" : cfg.op_simp_nac === 2 ? "MEI" : "Não optante"}</dd>
              </div>
              <div>
                <dt>Regime especial</dt>
                <dd>{REG_ESP[cfg.reg_esp_trib] ?? cfg.reg_esp_trib}</dd>
              </div>
              <div>
                <dt>Código do serviço</dt>
                <dd>{codigo(cfg.ctribnac)}</dd>
              </div>
              <div>
                <dt>NBS</dt>
                <dd>{nbs(cfg.cnbs)}</dd>
              </div>
              <div>
                <dt>Série da DPS</dt>
                <dd>{cfg.serie}</dd>
              </div>
            </dl>
            <p style={{ margin: ".9rem 0 0", fontSize: ".8rem", color: "var(--foreground-soft)" }}>
              Tirado da última nota emitida no portal. Para mudar código do serviço ou regime, fale com o contador.
            </p>
          </div>
        </div>
      )}
    </>
  );
}
