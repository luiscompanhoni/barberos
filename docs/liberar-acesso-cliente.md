# Liberar acesso total ao agendamento

Em **Clientes → abrir cadastro → Agendamento pelo cliente**, confira o nome e a restrição.
Clique em **Liberar acesso total**, informe o motivo se desejar (até 500 caracteres, sem dados sensíveis)
e escolha **Confirmar liberação**. O botão só aparece com bloqueio por faltas.
O total histórico da ficha permanece igual. Se houver limite de horários futuros, ele continua visível.

Dono, gerente e recepção (`BALCAO`) podem consultar e liberar via GET e POST em
`/api/clientes/gestao/[id]/restricoes`. O POST aceita `{}` ou `{"motivo":"Acordo com a equipe"}`.
Sob a trava do cadastro, a rota recusa uma liberação sem bloqueio ativo (409).
O registro imutável de `auditar` guarda cliente, autor, motivo e instante na mesma transação.
O último `auditoria.criadoEm` dessa ação é o marco individual. A migration adiciona um índice parcial.

## Regras preservadas

- **Nova reserva.** O POST de `/api/cliente/agendamentos` e o WhatsApp (`src/lib/bot/ferramentas.ts`)
  chamam `agendarPeloCliente` em `src/lib/agenda/cliente.ts`. A ficha e a reserva usam
  `restricoesDoCliente` em `src/lib/agenda/restricoes-cliente.ts` para os dois limites abaixo.
- **Faltas.** Em `agendamentos`, conte por `clienteId` apenas principais (`adicionalDeId IS NULL`)
  com `status = FALTOU` e `inicio` estritamente posterior tanto ao começo da janela
  (`configuracao.janelaFaltasDias` × 24 horas) quanto à última liberação, se houver.
  A liberação não expira. Cada falta nova conta e, ao atingir `limiteFaltas`, volta o bloqueio.
  Zero desliga a regra. Nenhum agendamento é alterado.
- **Cota.** Principais MARCADO ou CONFIRMADO com `fim` futuro contam para
  `configuracao.maxAgendamentosCliente`. `agenda/agendamentos.ts` revalida sob trava.
- **Cadastro e sessão.** `auth/sessao.ts`, a rota do app e `agenda/cliente-identidade.ts` verificam
  `clientes.excluidoEm`, nome no app, vínculo `usuarioId`, `usuarios.ativo`, papel e `sessaoVersao`.
  O bot resolve por telefone. Não há bloqueio manual individual de agenda identificado.
- **Horários.** `agenda/agendamentos.ts` e `agenda/cliente.ts` mantêm `antecedenciaMinimaMin`,
  `janelaAgendamentoDias`, expediente, bloqueios, cadeira e choques por início/fim.
  Remarcar ou cancelar exige titularidade, estado válido, `prazoCancelamentoMin` e ausência de comanda
  impeditiva. Não reaplica faltas nem cota. Remarcação também confere preço, antecipado e prêmio.
- **Agenda externa.** `agenda/transicao.ts` mantém a confirmação pela equipe com
  `configuracao.agendaExternaAtiva`, exceto no app autenticado revalidado. Em `agenda/pedidos.ts`,
  há até três `pedidos_agendamento` PENDENTE por cliente. A aprovação pela equipe verifica a cota.
- **Plano.** `assinaturas/servico.ts`, `regras.ts` e `agenda.ts` avaliam `assinaturas.status`, pausa,
  vigência, `cobrancas.status/vencimento` e `configuracao.toleranciaAtrasoDias`. Plano inválido
  permite avulso. Regras de cobertura e usos do plano (inclusive faltas) continuam independentes.

## Alternativa em SQL

No psql, substitua os IDs pelo cadastro e pelo usuário responsável. Use motivo vazio para omitir.
Execute em transação nova. Uma linha retornada confirma o registro após COMMIT.
Zero linhas indica cadastro ou operador inelegível, configuração ausente ou limite não atingido.

```sql
\set cliente_id 'ID_DO_CLIENTE'
\set operador_id 'ID_DO_OPERADOR'
\set motivo 'Acordo com a equipe'
BEGIN;
SELECT pg_advisory_xact_lock(hashtext('cliente-ciclo:' || :'cliente_id'));
INSERT INTO auditoria (id, "usuarioId", acao, entidade, "entidadeId", dados)
SELECT gen_random_uuid()::text, u.id, 'liberar_acesso_total', 'cliente', c.id,
       jsonb_build_object('motivo', NULLIF(btrim(:'motivo'), ''))
FROM clientes c
JOIN usuarios u ON u.id = :'operador_id' AND u.ativo
  AND u.papel IN ('DONO', 'GERENTE', 'RECEPCAO')
JOIN configuracao cfg ON cfg.id = 1
WHERE c.id = :'cliente_id' AND c."excluidoEm" IS NULL
  AND length(btrim(:'motivo')) <= 500 AND cfg."limiteFaltas" > 0
  AND (SELECT count(*) FROM agendamentos a
       WHERE a."clienteId" = c.id AND a."adicionalDeId" IS NULL AND a.status = 'FALTOU'
         AND a.inicio > now() - cfg."janelaFaltasDias" * interval '24 hours'
         AND a.inicio > COALESCE((
           SELECT max(l."criadoEm") FROM auditoria l
           WHERE l.entidade = 'cliente' AND l."entidadeId" = c.id
             AND l.acao = 'liberar_acesso_total'
         ), '-infinity'::timestamptz)) >= cfg."limiteFaltas"
RETURNING "entidadeId", "usuarioId", "criadoEm";
COMMIT;
```
