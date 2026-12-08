-- =====================================================================
-- NFS-e Nacional (Sefin) emitida pelo próprio sistema, a partir de uma
-- entrada (mensalidade, freela...).
--
-- * nfse_config: linha única com os dados do prestador, códigos do serviço,
--   ambiente (teste/produção) e o certificado A1 (.pfx + senha) CIFRADO com
--   AES-256-GCM. A chave fica só na Vercel (NFSE_CHAVE): o banco guarda texto
--   ilegível sem ela. O texto cifrado não sai por select comum, só pela função
--   nfse_certificado(), que o servidor chama na hora de emitir.
-- * notas_fiscais: uma por entrada e ambiente; escrita só pelas funções.
-- =====================================================================

create table if not exists nfse_config (
  id                  boolean primary key default true check (id),
  ambiente            text not null default 'homologacao' check (ambiente in ('homologacao', 'producao')),
  -- prestador
  cnpj                text not null,
  razao_social        text not null,
  inscricao_municipal text,
  fone                text,
  email               text,
  cep                 text,
  logradouro          text,
  numero              text,
  bairro              text,
  cidade              text,
  uf                  text,
  ibge                text not null,             -- município do prestador (cLocEmi e local do serviço)
  -- Simples Nacional
  op_simp_nac         smallint not null default 3 check (op_simp_nac in (1, 2, 3)),
  reg_ap_trib_sn      smallint not null default 1 check (reg_ap_trib_sn in (1, 2, 3)),
  reg_esp_trib        smallint not null default 0 check (reg_esp_trib in (0, 1, 2, 3, 4, 5, 6, 9)),
  p_tot_trib_sn       numeric(5,2) not null default 0,
  -- serviço
  ctribnac            text not null,
  cnbs                text,
  -- alíquota do ISS para quando a prefeitura mandar o cliente reter (Simples)
  aliquota_iss        numeric(5,2) check (aliquota_iss is null or aliquota_iss between 0 and 5),
  -- descrição sugerida para mensalidade; {mes} vira MM/AAAA da competência
  descricao_mensalidade text not null default 'Gerenciamento de campanha publicitária no período de {mes}.',
  -- série da DPS: 80000+ é do emissor web; aqui usamos outra
  serie               text not null default '1' check (serie ~ '^[0-9]{1,5}$'),
  -- certificado A1
  cert_cifrado        text,
  cert_titular        text,
  cert_cnpj           text,
  cert_validade       timestamptz,
  cert_enviado_em     timestamptz,
  cert_enviado_por    uuid,
  atualizado_em       timestamptz not null default now()
);

insert into nfse_config (cnpj, razao_social, cep, logradouro, numero, bairro, cidade, uf, ibge, reg_esp_trib, ctribnac, cnbs)
values ('55161845000150', 'CONNECT DIGITAL LTDA', '45345000', 'RUA PREFEITO JOAO ANDRADE', '500', 'CASCA', 'Jaguaquara', 'BA', '2917607', 3, '170601', '114061900')
on conflict (id) do nothing;

alter table nfse_config enable row level security;
drop policy if exists nfse_config_ler on nfse_config;
create policy nfse_config_ler on nfse_config for select to authenticated using (true);
drop policy if exists nfse_config_ajustar on nfse_config;
create policy nfse_config_ajustar on nfse_config for update to authenticated using (true) with check (true);

-- o texto cifrado não sai por select; o resto do cadastro só muda por aqui
revoke all on nfse_config from anon, authenticated;
grant select (id, ambiente, cnpj, razao_social, inscricao_municipal, fone, email, cep, logradouro, numero, bairro, cidade, uf,
  ibge, op_simp_nac, reg_ap_trib_sn, reg_esp_trib, p_tot_trib_sn, ctribnac, cnbs, aliquota_iss, descricao_mensalidade, serie,
  cert_titular, cert_cnpj, cert_validade, cert_enviado_em, atualizado_em) on nfse_config to authenticated;
grant update (ambiente, inscricao_municipal, fone, email, aliquota_iss, descricao_mensalidade, atualizado_em) on nfse_config to authenticated;

-- numeração das DPS (por ambiente e série)
create table if not exists nfse_sequencias (
  chave  text primary key,
  ultimo bigint not null default 0
);
alter table nfse_sequencias enable row level security;
revoke all on nfse_sequencias from anon, authenticated;

create table if not exists notas_fiscais (
  id             uuid primary key default gen_random_uuid(),
  lancamento_id  uuid references lancamentos (id) on delete set null,
  cliente_id     uuid references clientes (id) on delete set null,
  status         text not null check (status in ('processando', 'emitida', 'erro', 'cancelada')),
  ambiente       text not null check (ambiente in ('homologacao', 'producao')),
  serie          text not null,
  numero_dps     bigint not null,
  dps_id         text,
  numero         text,
  chave_acesso   text,
  competencia    date not null,
  valor          numeric(14, 2) not null check (valor > 0),
  descricao      text not null,
  tomador        jsonb,
  tomador_nome   text,
  tomador_doc    text,
  local_ibge     text,
  local_nome     text,
  iss_retido     boolean not null default false,
  aliquota       numeric(5, 2),
  valor_iss      numeric(14, 2) not null default 0,
  valor_liquido  numeric(14, 2),
  xml            text,
  mensagem       text,
  emitida_em     timestamptz,
  criado_em      timestamptz not null default now(),
  criado_por     uuid default auth.uid(),
  atualizada_em  timestamptz
);

-- uma nota valendo por entrada e ambiente (erro e cancelada não contam)
create unique index if not exists notas_fiscais_lancamento_valendo
  on notas_fiscais (lancamento_id, ambiente) where status in ('processando', 'emitida');
create unique index if not exists notas_fiscais_dps on notas_fiscais (ambiente, serie, numero_dps);
create index if not exists notas_fiscais_criado on notas_fiscais (criado_em desc);
create index if not exists notas_fiscais_cliente on notas_fiscais (cliente_id);

alter table notas_fiscais enable row level security;
drop policy if exists notas_fiscais_ler on notas_fiscais;
create policy notas_fiscais_ler on notas_fiscais for select to authenticated using (true);
revoke all on notas_fiscais from anon, authenticated;
grant select on notas_fiscais to authenticated;

-- Texto cifrado do certificado, para o servidor decifrar na hora de emitir.
create or replace function nfse_certificado()
returns text language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sem sessão'; end if;
  return (select cert_cifrado from nfse_config where id);
end $$;

-- Guarda o certificado (já cifrado pelo servidor) e o que se lê dele.
create or replace function nfse_salvar_certificado(p_cifrado text, p_titular text, p_cnpj text, p_validade timestamptz)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sem sessão'; end if;
  update nfse_config
     set cert_cifrado = p_cifrado, cert_titular = p_titular, cert_cnpj = p_cnpj, cert_validade = p_validade,
         cert_enviado_em = now(), cert_enviado_por = auth.uid(), atualizado_em = now()
   where id;
  if not found then raise exception 'Configuração da nota não encontrada'; end if;
end $$;

-- Começa a emissão de uma entrada: reserva o número da DPS e cria a nota em "processando".
-- p: {descricao, tomador{tipo,doc,nome,...}, local_ibge, local_nome, iss_retido, aliquota, valor_iss, valor_liquido}
create or replace function nfse_iniciar(p_lancamento uuid, p jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare
  v_cfg nfse_config;
  v_l lancamentos;
  v_chave text;
  v_num bigint;
  v_id uuid;
begin
  if auth.uid() is null then raise exception 'Sem sessão'; end if;
  select * into v_cfg from nfse_config where id;
  if not found then raise exception 'Nota fiscal não configurada'; end if;
  select * into v_l from lancamentos where id = p_lancamento for update;
  if not found then raise exception 'Lançamento não encontrado'; end if;
  if v_l.tipo <> 'entrada' then raise exception 'Nota só sai de entrada'; end if;
  if exists (select 1 from notas_fiscais where lancamento_id = p_lancamento and ambiente = v_cfg.ambiente and status = 'emitida') then
    raise exception 'Essa entrada já tem nota emitida';
  end if;
  if exists (select 1 from notas_fiscais where lancamento_id = p_lancamento and ambiente = v_cfg.ambiente and status = 'processando') then
    raise exception 'Já tem uma emissão em andamento para essa entrada';
  end if;

  v_chave := 'dps_' || v_cfg.ambiente || '_' || v_cfg.serie;
  insert into nfse_sequencias (chave, ultimo) values (v_chave, 1)
  on conflict (chave) do update set ultimo = nfse_sequencias.ultimo + 1
  returning ultimo into v_num;

  insert into notas_fiscais (
    lancamento_id, cliente_id, status, ambiente, serie, numero_dps, competencia, valor, descricao,
    tomador, tomador_nome, tomador_doc, local_ibge, local_nome, iss_retido, aliquota, valor_iss, valor_liquido, atualizada_em
  ) values (
    p_lancamento, v_l.cliente_id, 'processando', v_cfg.ambiente, v_cfg.serie, v_num,
    (now() at time zone 'America/Sao_Paulo')::date, v_l.valor, p->>'descricao',
    p->'tomador', p->'tomador'->>'nome', nullif(p->'tomador'->>'doc', ''), p->>'local_ibge', p->>'local_nome',
    coalesce((p->>'iss_retido')::boolean, false), nullif(p->>'aliquota', '')::numeric,
    coalesce(nullif(p->>'valor_iss', '')::numeric, 0), coalesce(nullif(p->>'valor_liquido', '')::numeric, v_l.valor), now()
  ) returning id into v_id;

  return json_build_object('id', v_id, 'serie', v_cfg.serie, 'numero_dps', v_num, 'ambiente', v_cfg.ambiente, 'valor', v_l.valor);
end $$;

-- Registra o resultado do envio.
-- p: {status: emitida|erro|processando, dps_id, numero, chave_acesso, xml, mensagem, emitida_em,
--     iss_retido, aliquota, valor_iss, valor_liquido}
create or replace function nfse_resultado(p_nota uuid, p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_status text := p->>'status';
  v_n notas_fiscais;
begin
  if auth.uid() is null then raise exception 'Sem sessão'; end if;
  if v_status not in ('emitida', 'erro', 'processando') then raise exception 'Status inválido'; end if;
  update notas_fiscais n
     set status = v_status,
         dps_id = coalesce(p->>'dps_id', n.dps_id),
         numero = coalesce(p->>'numero', n.numero),
         chave_acesso = coalesce(p->>'chave_acesso', n.chave_acesso),
         xml = coalesce(p->>'xml', n.xml),
         mensagem = p->>'mensagem',
         emitida_em = case when v_status = 'emitida' then coalesce((p->>'emitida_em')::timestamptz, now()) else n.emitida_em end,
         iss_retido = coalesce((p->>'iss_retido')::boolean, n.iss_retido),
         aliquota = case when p ? 'iss_retido' then nullif(p->>'aliquota', '')::numeric else n.aliquota end,
         valor_iss = coalesce(nullif(p->>'valor_iss', '')::numeric, n.valor_iss),
         valor_liquido = coalesce(nullif(p->>'valor_liquido', '')::numeric, n.valor_liquido),
         atualizada_em = now()
   where n.id = p_nota
     -- nota emitida não volta atrás por aqui
     and n.status <> 'emitida'
  returning * into v_n;
  if not found then raise exception 'Nota não encontrada ou já emitida'; end if;

  -- completa o cadastro do cliente com o que foi para a nota, se ainda não tinha
  if v_status = 'emitida' and v_n.cliente_id is not null then
    update clientes c
       set cpf_cnpj = coalesce(nullif(c.cpf_cnpj, ''), v_n.tomador_doc),
           tipo_pessoa = coalesce(c.tipo_pessoa, case length(coalesce(v_n.tomador_doc, ''))
                                                   when 14 then 'juridica'::tipo_pessoa when 11 then 'fisica'::tipo_pessoa end),
           endereco = case when c.endereco is null and coalesce(v_n.tomador->>'logradouro', '') <> ''
                           then jsonb_strip_nulls(jsonb_build_object(
                                  'cep', v_n.tomador->>'cep', 'logradouro', v_n.tomador->>'logradouro', 'numero', v_n.tomador->>'numero',
                                  'complemento', nullif(v_n.tomador->>'complemento', ''), 'bairro', v_n.tomador->>'bairro',
                                  'cidade', v_n.tomador->>'cidade', 'uf', v_n.tomador->>'uf'))
                           else c.endereco end
     where c.id = v_n.cliente_id;
  end if;
end $$;

revoke all on function nfse_certificado() from public, anon;
revoke all on function nfse_salvar_certificado(text, text, text, timestamptz) from public, anon;
revoke all on function nfse_iniciar(uuid, jsonb) from public, anon;
revoke all on function nfse_resultado(uuid, jsonb) from public, anon;
grant execute on function nfse_certificado() to authenticated;
grant execute on function nfse_salvar_certificado(text, text, text, timestamptz) to authenticated;
grant execute on function nfse_iniciar(uuid, jsonb) to authenticated;
grant execute on function nfse_resultado(uuid, jsonb) to authenticated;
