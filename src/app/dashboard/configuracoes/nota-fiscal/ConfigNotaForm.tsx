"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ShieldCheck, Upload } from "lucide-react";
import { formatDiaBrasilia } from "@/lib/format";
import { mascaraDoc } from "@/lib/nfse/regras";
import type { SituacaoCertificado } from "@/lib/nfse/dados";
import { salvarAjustesNota, salvarCertificado, type AjustesNota } from "../../notas/actions";

export function ConfigNotaForm({
  situacao,
  cert,
  ajustes,
}: {
  situacao: SituacaoCertificado;
  cert: { titular: string | null; cnpj: string | null; validade: string | null; enviadoEm: string | null };
  ajustes: AjustesNota;
}) {
  const router = useRouter();
  const arquivo = useRef<HTMLInputElement>(null);
  const [senha, setSenha] = useState("");
  const [msgCert, setMsgCert] = useState<{ tom: string; texto: string } | null>(null);
  const [enviandoCert, iniciaCert] = useTransition();
  const [a, setA] = useState<AjustesNota>(ajustes);
  const [msgAjustes, setMsgAjustes] = useState<{ tom: string; texto: string } | null>(null);
  const [salvando, iniciaAjustes] = useTransition();

  const enviarCertificado = () => {
    setMsgCert(null);
    const f = arquivo.current?.files?.[0];
    if (!f) {
      setMsgCert({ tom: "erro", texto: "Escolha o arquivo do certificado (.pfx ou .p12)." });
      return;
    }
    const fd = new FormData();
    fd.set("arquivo", f);
    fd.set("senha", senha);
    iniciaCert(async () => {
      const r = await salvarCertificado(fd);
      if (!r.ok) {
        setMsgCert({ tom: "erro", texto: r.erro });
        return;
      }
      setSenha("");
      if (arquivo.current) arquivo.current.value = "";
      setMsgCert({ tom: "ok", texto: `Certificado salvo: ${r.dados.titular}, vale até ${formatDiaBrasilia(r.dados.validade)}.` });
      router.refresh();
    });
  };

  const salvarAjustes = () => {
    setMsgAjustes(null);
    if (a.ambiente === "producao" && ajustes.ambiente !== "producao") {
      const ok = window.confirm("Trocar para Produção? A partir daí as notas valem de verdade e vão para a Receita com valor fiscal.");
      if (!ok) return;
    }
    iniciaAjustes(async () => {
      const r = await salvarAjustesNota(a);
      if (!r.ok) {
        setMsgAjustes({ tom: "erro", texto: r.erro });
        return;
      }
      setMsgAjustes({ tom: "ok", texto: "Salvo." });
      router.refresh();
    });
  };

  const set = (k: keyof AjustesNota, v: string) => setA((x) => ({ ...x, [k]: v }));

  return (
    <>
      <div className="card" style={{ display: "grid", gap: "1rem" }}>
        <h2 className="card-title">
          Certificado digital (A1)
          <span className="badge" data-tom={situacao === "ok" ? "ok" : situacao === "vencendo" ? "aviso" : "erro"}>
            {situacao === "ok" ? "Válido" : situacao === "vencendo" ? "Vence logo" : situacao === "vencido" ? "Vencido" : "Não enviado"}
          </span>
        </h2>

        {cert.validade && (
          <div className="note-box" data-tom={situacao === "ok" ? "ok" : "aviso"} style={{ display: "flex", gap: ".6rem", alignItems: "flex-start" }}>
            <ShieldCheck size={18} color="var(--positive)" style={{ flex: "none", marginTop: ".1rem" }} />
            <div style={{ fontSize: ".85rem" }}>
              <b>{cert.titular}</b>
              {cert.cnpj ? ` · CNPJ ${mascaraDoc(cert.cnpj)}` : ""}
              <br />
              Vale até {formatDiaBrasilia(cert.validade)}
              {cert.enviadoEm ? ` · enviado em ${formatDiaBrasilia(cert.enviadoEm)}` : ""}
            </div>
          </div>
        )}

        <div className="form-row" style={{ gridTemplateColumns: "1fr 1fr" }}>
          <label className="form-field">
            <span>{cert.validade ? "Trocar o arquivo (.pfx)" : "Arquivo do certificado (.pfx)"}</span>
            <input ref={arquivo} type="file" accept=".pfx,.p12,application/x-pkcs12" />
          </label>
          <label className="form-field">
            <span>Senha do certificado</span>
            <input type="password" autoComplete="off" value={senha} onChange={(e) => setSenha(e.target.value)} />
          </label>
        </div>
        <p style={{ margin: "-.4rem 0 0", fontSize: ".78rem", color: "var(--foreground-soft)" }}>
          O arquivo e a senha são guardados cifrados. Ninguém consegue ver ou baixar de volta, nem por aqui.
        </p>
        {msgCert && <p className="note-box" data-tom={msgCert.tom} style={{ margin: 0 }}>{msgCert.texto}</p>}
        <button type="button" className="btn-primary" onClick={enviarCertificado} disabled={enviandoCert}>
          <Upload size={15} /> {enviandoCert ? "Conferindo…" : "Salvar certificado"}
        </button>
      </div>

      <div className="card" style={{ display: "grid", gap: "1rem" }}>
        <h2 className="card-title">Ajustes</h2>
        <div className="form-field">
          <span>Ambiente</span>
          <div className="toggle-group" role="radiogroup" aria-label="Ambiente">
            <label>
              <input type="radio" name="ambiente" checked={a.ambiente === "homologacao"} onChange={() => set("ambiente", "homologacao")} />
              Teste
            </label>
            <label>
              <input type="radio" name="ambiente" checked={a.ambiente === "producao"} onChange={() => set("ambiente", "producao")} />
              Produção
            </label>
          </div>
          <span style={{ fontWeight: 400, fontSize: ".78rem" }}>
            {a.ambiente === "homologacao" ? "Teste: a nota vai para o ambiente de teste da Receita, sem valor fiscal." : "Produção: a nota vale de verdade."}
          </span>
        </div>

        <div className="form-row" style={{ gridTemplateColumns: "1fr 1fr" }}>
          <label className="form-field">
            <span>Telefone na nota</span>
            <input value={a.fone} onChange={(e) => set("fone", e.target.value)} placeholder="Opcional" />
          </label>
          <label className="form-field">
            <span>E-mail na nota</span>
            <input type="email" value={a.email} onChange={(e) => set("email", e.target.value)} placeholder="Opcional" />
          </label>
        </div>
        <div className="form-row" style={{ gridTemplateColumns: "1fr 1fr" }}>
          <label className="form-field">
            <span>Inscrição municipal</span>
            <input value={a.inscricao_municipal} onChange={(e) => set("inscricao_municipal", e.target.value)} placeholder="Opcional" />
          </label>
          <label className="form-field">
            <span>Alíquota do ISS (%)</span>
            <input inputMode="decimal" value={a.aliquota_iss} onChange={(e) => set("aliquota_iss", e.target.value)} placeholder="Só se o cliente reter" />
          </label>
        </div>
        <label className="form-field">
          <span>Descrição da mensalidade</span>
          <textarea rows={2} value={a.descricao_mensalidade} onChange={(e) => set("descricao_mensalidade", e.target.value)} />
          <span style={{ fontWeight: 400, fontSize: ".78rem" }}>{"{mes}"} vira o mês da competência (ex.: 12/2026). Outras entradas usam a descrição do lançamento.</span>
        </label>
        {msgAjustes && <p className="note-box" data-tom={msgAjustes.tom} style={{ margin: 0 }}>{msgAjustes.texto}</p>}
        <button type="button" className="btn-primary" onClick={salvarAjustes} disabled={salvando}>
          {salvando ? "Salvando…" : "Salvar ajustes"}
        </button>
      </div>
    </>
  );
}
