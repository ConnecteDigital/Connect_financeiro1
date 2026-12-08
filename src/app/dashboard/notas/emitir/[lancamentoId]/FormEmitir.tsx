"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Search } from "lucide-react";
import { formatCurrency } from "@/lib/format";
import { mascaraDoc, tipoDoc, valoresDaNota } from "@/lib/nfse/regras";
import type { Ambiente, FormNota, SituacaoCertificado, TomadorForm } from "@/lib/nfse/dados";
import { buscarCnpj, emitirNota } from "../../actions";

const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toUpperCase().trim();

const UFS = "AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(" ");

export function FormEmitir({
  lancamentoId,
  valor,
  pago,
  formInicial,
  ambiente,
  certificado,
  aliquota,
  localServico,
  erroAnterior,
}: {
  lancamentoId: string;
  valor: number;
  pago: boolean;
  formInicial: FormNota;
  ambiente: Ambiente;
  certificado: SituacaoCertificado;
  aliquota: number | null;
  localServico: string;
  erroAnterior: string | null;
}) {
  const router = useRouter();
  const [f, setF] = useState<FormNota>(formInicial);
  const [erro, setErro] = useState<string | null>(erroAnterior);
  const [aviso, setAviso] = useState<string | null>(null);
  const [enviando, iniciaEnvio] = useTransition();
  const [buscando, iniciaBusca] = useTransition();

  const t = f.tomador;
  const tipo = tipoDoc(t.doc);
  const setT = (k: keyof TomadorForm, v: string) => setF((x) => ({ ...x, tomador: { ...x.tomador, [k]: v } }));

  // palpite: empresa da mesma cidade da Connect retém (a emissão confere com a regra da prefeitura)
  const [cidadePrestador, ufPrestador] = localServico.split("/");
  const retido = tipo === "cnpj" && norm(t.cidade) === norm(cidadePrestador ?? "") && t.uf.toUpperCase() === (ufPrestador ?? "").toUpperCase();
  const { valorIss, liquido } = valoresDaNota(valor, retido, aliquota ?? 0);
  const semCert = certificado === "sem" || certificado === "vencido";
  const teste = ambiente === "homologacao";

  const buscar = () => {
    setAviso(null);
    iniciaBusca(async () => {
      const r = await buscarCnpj(t.doc);
      if (!r.ok) {
        setAviso(r.erro);
        return;
      }
      const d = r.dados;
      setF((x) => ({
        ...x,
        tomador: {
          ...x.tomador,
          nome: d.nome || x.tomador.nome,
          cep: d.cep || x.tomador.cep,
          logradouro: d.logradouro || x.tomador.logradouro,
          numero: d.numero || x.tomador.numero,
          complemento: d.complemento || x.tomador.complemento,
          bairro: d.bairro || x.tomador.bairro,
          cidade: d.cidade || x.tomador.cidade,
          uf: d.uf || x.tomador.uf,
          email: x.tomador.email || d.email,
        },
      }));
      setAviso("Dados puxados da Receita. Confira antes de emitir.");
    });
  };

  const emitir = () => {
    setErro(null);
    iniciaEnvio(async () => {
      const r = await emitirNota(lancamentoId, f);
      if (!r.ok) {
        setErro(r.erro);
        return;
      }
      router.push(`/dashboard/notas/${r.dados.id}?nova=1`);
    });
  };

  return (
    <div style={{ display: "grid", gap: "1rem", maxWidth: "40rem" }}>
      {semCert && (
        <p className="note-box" data-tom="erro">
          {certificado === "sem" ? "O certificado digital ainda não foi enviado." : "O certificado digital venceu."}{" "}
          <Link href="/dashboard/configuracoes/nota-fiscal">Configurações → Nota fiscal</Link>
        </p>
      )}

      <div className="card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "1rem", flexWrap: "wrap" }}>
        <div>
          <p style={{ margin: 0, fontSize: ".78rem", color: "var(--foreground-soft)" }}>Valor da nota</p>
          <p className="money-hero" style={{ margin: 0 }}>{formatCurrency(valor)}</p>
        </div>
        <div style={{ display: "flex", gap: ".4rem", flexWrap: "wrap" }}>
          {!pago && <span className="badge" data-tom="aviso">Entrada ainda pendente</span>}
          {teste && <span className="badge" data-tom="teste">Modo teste · sem valor fiscal</span>}
        </div>
      </div>

      <div className="card" style={{ display: "grid", gap: "1rem" }}>
        <p className="section-label">Cliente (tomador)</p>
        <div className="form-row" style={{ gridTemplateColumns: "1fr auto", alignItems: "end" }}>
          <label className="form-field">
            <span>CPF ou CNPJ</span>
            <input
              inputMode="numeric"
              value={t.doc}
              onChange={(e) => setT("doc", e.target.value)}
              onBlur={() => setT("doc", mascaraDoc(t.doc))}
              placeholder="Sem documento: a nota sai sem tomador"
            />
          </label>
          {tipo === "cnpj" && (
            <button type="button" className="btn-secondary" onClick={buscar} disabled={buscando}>
              <Search size={15} />
              {buscando ? "Buscando…" : "Buscar dados"}
            </button>
          )}
        </div>
        <p style={{ margin: "-.5rem 0 0", fontSize: ".78rem", color: tipo === "invalido" ? "var(--negative)" : "var(--foreground-soft)" }}>
          {tipo === "invalido"
            ? "CPF/CNPJ inválido."
            : tipo === "cnpj"
              ? "Empresa: precisa do endereço completo."
              : tipo === "cpf"
                ? "Pessoa física: só nome e CPF."
                : "Sem CPF/CNPJ a nota sai sem cliente identificado."}
        </p>
        {aviso && <p className="note-box" data-tom="aviso" style={{ margin: 0 }}>{aviso}</p>}

        <label className="form-field">
          <span>Nome / razão social</span>
          <input value={t.nome} onChange={(e) => setT("nome", e.target.value)} />
        </label>

        {tipo === "cnpj" && (
          <>
            <div className="form-row" style={{ gridTemplateColumns: "1fr 1fr" }}>
              <label className="form-field">
                <span>CEP</span>
                <input inputMode="numeric" value={t.cep} onChange={(e) => setT("cep", e.target.value)} />
              </label>
              <label className="form-field">
                <span>Número</span>
                <input value={t.numero} onChange={(e) => setT("numero", e.target.value)} />
              </label>
            </div>
            <label className="form-field">
              <span>Rua</span>
              <input value={t.logradouro} onChange={(e) => setT("logradouro", e.target.value)} />
            </label>
            <div className="form-row" style={{ gridTemplateColumns: "1fr 1fr" }}>
              <label className="form-field">
                <span>Complemento</span>
                <input value={t.complemento} onChange={(e) => setT("complemento", e.target.value)} />
              </label>
              <label className="form-field">
                <span>Bairro</span>
                <input value={t.bairro} onChange={(e) => setT("bairro", e.target.value)} />
              </label>
            </div>
            <div className="form-row" style={{ gridTemplateColumns: "1fr 7rem" }}>
              <label className="form-field">
                <span>Cidade</span>
                <input value={t.cidade} onChange={(e) => setT("cidade", e.target.value)} />
              </label>
              <label className="form-field">
                <span>UF</span>
                <select value={t.uf.toUpperCase()} onChange={(e) => setT("uf", e.target.value)}>
                  <option value="">—</option>
                  {UFS.map((u) => (
                    <option key={u} value={u}>{u}</option>
                  ))}
                </select>
              </label>
            </div>
            <label className="form-field">
              <span>E-mail (opcional)</span>
              <input type="email" value={t.email} onChange={(e) => setT("email", e.target.value)} />
            </label>
          </>
        )}
      </div>

      <div className="card" style={{ display: "grid", gap: "1rem" }}>
        <p className="section-label">Serviço</p>
        <label className="form-field">
          <span>Descrição que vai na nota</span>
          <textarea rows={4} value={f.descricao} onChange={(e) => setF((x) => ({ ...x, descricao: e.target.value }))} />
        </label>
        <p style={{ margin: "-.5rem 0 0", fontSize: ".78rem", color: "var(--foreground-soft)" }}>
          Local do serviço: {localServico}
        </p>
      </div>

      <div className="card" style={{ display: "grid", gap: ".5rem" }}>
        <p className="section-label">ISS</p>
        {retido ? (
          <p style={{ margin: 0, fontSize: ".9rem" }}>
            <b>Retido pelo cliente{aliquota != null ? ` · ${aliquota.toLocaleString("pt-BR")}%` : ""}</b>: empresa de {cidadePrestador}, o cliente
            desconta {formatCurrency(valorIss)} de ISS. Valor líquido <b>{formatCurrency(liquido)}</b>.
          </p>
        ) : (
          <p style={{ margin: 0, fontSize: ".9rem" }}>
            <b>Não retido</b>: o ISS vai no Simples. Valor líquido <b>{formatCurrency(liquido)}</b>.
          </p>
        )}
        <p style={{ margin: 0, fontSize: ".78rem", color: "var(--foreground-soft)" }}>
          Se a prefeitura tiver outra regra de retenção, a nota sai pela regra dela.
        </p>
      </div>

      {erro && (
        <p className="note-box" data-tom="erro" role="alert" style={{ margin: 0 }}>
          {erro}
        </p>
      )}

      <div style={{ display: "flex", gap: ".7rem", alignItems: "center", flexWrap: "wrap" }}>
        <button type="button" className="btn-primary" onClick={emitir} disabled={enviando || semCert || tipo === "invalido"}>
          {enviando ? "Enviando para a Receita…" : teste ? "Emitir nota de teste" : "Emitir nota fiscal"}
        </button>
        <span style={{ fontSize: ".78rem", color: "var(--foreground-soft)" }}>Confira os dados: depois de emitida, a nota só pode ser cancelada.</span>
      </div>
    </div>
  );
}
