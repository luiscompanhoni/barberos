# Código e arquitetura

## Stack efetiva

Preparado localmente em 09/11: [acesso único, agenda e ajustes das anotações](ajustes-anotacoes-2026-11-09.md).
Sessão nova `barberos_acesso` compartilha apenas o domínio HTTPS explicitamente configurado;
`barberos_sessao` tem leitura de compatibilidade. Logout grava tombstone para impedir fallback legado.
Acesso único exige o mesmo host/protocolo ou site e seu subdomínio HTTPS; configuração incompatível
é recusada antes de gravar o cookie. Localmente, os dois endereços usam `http://localhost:3000`.
A autorização continua revalidando papel, atividade e versão da sessão no banco.
Quando um link da área do cliente encontra uma sessão de equipe, o login explica qual conta usar e preserva o destino. Após o acesso de cliente por senha ou código, a agenda é carregada com a nova sessão.
Antecipação de grupo reserva claim durável antes do gateway; [migração e recuperação](ajustes-anotacoes-2026-11-09.md#recuperação).

- Next.js 16.3.7 (App Router, saída `standalone`), React 19.2.8, TypeScript 5.
- Prisma 6.19 (`@prisma/client` + CLI) com PostgreSQL 16 (`postgres:16-alpine`). **Exceção ao padrão Drizzle do
  toolkit:** o projeto nasceu em Prisma e continua em Prisma (ver [PRODUCT.md](../PRODUCT.md#exceções-de-stack)).
- Tailwind CSS 4 (`@tailwindcss/postcss`), lucide-react, Zod 4, jose (JWT da sessão), date-fns + `@date-fns/tz`,
  `@anthropic-ai/sdk` (bot).
- Testes: Vitest 5 (`tests/**/*.test.ts`) e scripts de fluxo com `tsx`.
- Runtime: Node 24 (Dockerfile `node:24-alpine` e CI `node-version: 24`); npm com `package-lock.json`.
- Precisa de **um servidor Node sempre ligado + Postgres**: o tempo real (SSE em memória) e as rotinas rodam no
  processo. Não usar hospedagem serverless.

## Mapa do código

```
src/app/(app)/       painel da equipe (agenda, recepcao, comandas, financeiro, jogos, rh, campanhas, auditoria...)
src/app/c/           área do cliente: (area)/ com login; assinar, pagar, link, r, pagamento-simulado públicos
src/app/assine/      página de venda dos planos (a "/" do site)
src/app/entrar/      acesso único por perfil; i/ (indicação), t/ (checklist sem login)
src/app/api/         route handlers das telas, do cliente (/api/cliente), webhooks e /api/saude
src/proxy.ts         separa site × painel e faz a checagem otimista de login
src/instrumentation.ts  log de erros com código; agenda as rotinas; confere o .env e cria o dono em produção
src/lib/db.ts        cliente Prisma único (`db`)
src/lib/erros.ts     ErroNegocio e o wrapper `rota()` dos route handlers
src/lib/auditoria*.ts  registro e consulta da auditoria (antes → depois)
src/lib/eventos.ts   barramento em memória para SSE (agenda, conversa, comanda)
src/lib/limite.ts    limite de requisições em memória (429)
src/lib/dominios.ts, ambiente.ts  site/painel e trava da homologação
src/lib/<domínio>/   regras e serviços por área (ver abaixo)
src/components/<domínio>/  telas client-side por área; componentes comuns na raiz (Modal, Navegacao, AbasPainel...)
prisma/              schema.prisma, migrations/, seed.ts e scripts de dados de exemplo
scripts/             testes de fluxo (teste-*.ts), importadores, relatorio-migracao.ts, deploy.sh
deploy/              compose de produção e homologação, Caddyfile, backup, anonimizar.sql, .env de exemplo
tests/               testes unitários (Vitest, sem banco)
```

Domínios em `src/lib/`: `agenda` (disponibilidade, expediente, horário pago antes), `bot` (prompt, ferramentas,
loop com o Claude), `whatsapp` (canal: Cloud API, Evolution ou simulador; webhook; status; avisos), `auth` (senha,
OTP, sessão, permissões), `assinaturas` (planos, cobranças, retenção, rotina), `pagamentos` (Pagar.me, Celcash,
Asaas, simulado, checkout), `comandas` (estoque, comanda, serviço adicional, maquininha), `financeiro` (caixa,
despesas, extrato, conciliação, resumo), `conciliacao` (extratos Celcash e Stone, regras, resultado do mês),
`estornos`, `crescimento` (espera, indicação, saldo, cashback), `campanhas`, `clientes` (segmentos), `jogos` (motor
de recompensas), `links` (links de pagamento), `checklist`, `rh`, `indicadores`, `automacoes` (mensagens e `.ics`).

Crescimento preparado em 08/11: `migracao-assinaturas` mantém conferência gerencial versionada; `/crescimento` calcula projeções sem aprovar orçamento; `/calendario-conteudo` usa JSON editorial estático, com sincronização manual. Indicação `ASSINATURA_V2` preserva V1 e reserva crédito de mensalidade sob trava de cliente/ciclo, sem marcar pagamento pela emissão. Flags desligadas por padrão; [ativação, evidências e rollback](implantacao-crescimento-2026-11-08.md).
Arquivos `regras.ts` guardam lógica pura (testada em `tests/`); `servico.ts`/demais fazem I/O.

## Fronteiras e fluxo

```
página (server component) ──┐
tela client (src/components) ─ fetch → src/app/api/**/route.ts (rota(), Zod) ─┤→ src/lib/<domínio> → db (@/lib/db)
webhooks / rotinas ─────────┘
```

- **Validação:** Zod nos schemas de cada domínio; `ZodError` vira 400 em `rota()`.
- **Erros:** regras de negócio lançam `ErroNegocio(mensagem, status, codigo)` (`naoAutorizado` 401, `proibido`
  403, `naoEncontrado` 404, padrão 422). `rota()` traduz para `{ erro, codigo, detalhes }`; o resto vira 500
  "Erro interno". Erros não tratados em páginas mostram "Algo deu errado" com um código (`error.tsx` e
  `global-error.tsx`); `onRequestError` em `instrumentation.ts` grava `[erro] codigo=<digest> MÉTODO caminho`
  (sem query string, que pode ter token).
- **Sessão:** JWT HS256 (jose) no cookie `barberos_sessao`, httpOnly, `sameSite=lax`, 30 dias, `secure` quando
  site e painel são https. `SESSION_SECRET` com 32+ caracteres. `src/proxy.ts` só faz a checagem otimista; a
  autorização real é em cada rota (`exigirSessao`/`exigirCliente`), e `sessaoAtual()` revalida o usuário no banco
  (desativado perde acesso na hora). Desativar tira o acesso todo: login, agenda e lista do checklist, e é recusado
  enquanto houver atendimentos marcados; reativar devolve o login e o checklist (e a agenda de quem é barbeiro). Senhas com scrypt; código de login (OTP) por WhatsApp ou console.
- **Permissões:** papéis + matriz `PermissaoPapel` (`src/lib/auth/permissoes*.ts`, função `pode()`).
- **Auditoria:** `auditar(tx, ...)`/`auditarMudanca(...)` gravam na mesma transação da mudança, com IP
  (`x-forwarded-for` posto pelo Caddy) e aparelho; `auditarMudanca` guarda só os campos que mudaram. Migração
  `auditoria_imutavel` impede alterar, apagar ou truncar a tabela.
- **Tempo real:** `publicar()`/`assinar()` em `src/lib/eventos.ts` alimentam SSE. Vale para uma instância; com mais,
  trocar por Postgres LISTEN/NOTIFY ou Redis mantendo a interface.
- **Rotinas** (agendadas em `register()` de `instrumentation.ts`, também em desenvolvimento):
  - `assinaturas/rotina.ts` — de hora em hora: Pix do mês 3 dias antes do vencimento, cobranças vencidas, status
    das assinaturas Celcash, horários pagos antes e links pendentes, fim de cancelamentos e de pausas.
  - `automacoes/rotina.ts` — a cada 5 min: lembretes, pós-falta, pós-atendimento, reativação, aniversário, lista de
    espera, retorno, indicação, campanhas, sincronização recente do extrato Celcash e atualização dos prêmios.
    Cada envio grava antes uma linha única (tipo + chave): nada sai duas vezes.
- **Produção (startup):** exige `DATABASE_URL` e `SESSION_SECRET`; avisa se `SITE_URL`/`PAINEL_URL` sem https,
  `MAQUININHA=simulada`, sem `ANTHROPIC_API_KEY` ou `OTP_PROVIDER=console`; `MAQUININHA=stone` exige
  `STONE_POS_SERIAL`, `PAGARME_SECRET_KEY` e `PAGARME_WEBHOOK_TOKEN`. Com `DONO_TELEFONE` e nenhum dono, cria o dono.

## Dados e migrations

- Schema em `prisma/schema.prisma`; migrações SQL em `prisma/migrations/<timestamp>_<nome>/` (incluem SQL manual,
  como a restrição `EXCLUDE` de agendamentos e o bloqueio da auditoria).
- Desenvolvimento: `npm run db:migrate` (`prisma migrate dev`). Produção: a imagem roda `prisma migrate deploy`
  ao subir. O CI aplica num banco limpo e falha se o schema mudou sem migração (`prisma migrate diff --exit-code`).
- Transações com `db.$transaction` e travas onde há concorrência: `SELECT ... FOR UPDATE` (comanda) e
  `pg_advisory_xact_lock` (jogada por cliente e sorteio por jogo).

## Solicitações de horário e serviços em grupo

- O cadastro do serviço por profissional pode guardar uma duração avulsa e outra pelo plano. A duração
  pelo plano só vale quando o serviço está coberto naquele horário. A consulta de vagas e a confirmação
  usam a mesma regra. Horários reservados guardam o início e o fim decididos na marcação.
  No app do cliente, para um corte individual cotado em 30 ou 40 minutos, cada janela livre ganha sua própria
  sequência. Os horários avançam pela duração cotada e pelo intervalo entre clientes, respeitando reservas,
  bloqueios e antecedência. A grade geral continua aplicável a outros serviços e aos combos.
- O barbeiro solicita alteração de semana padrão, folga integral ou bloqueio de parte do dia. Existe no máximo
  uma solicitação pendente por profissional; a aprovação ou recusa cabe a dono/gerente com a permissão
  `bloquear_agenda`. A decisão e a proposta ficam auditadas. A semana proposta é comparada com o estado
  original antes da aplicação; se mudou, a gestão recusa o pedido e o profissional solicita novamente.
- A prévia de conflitos considera atendimentos futuros e exceções no calendário. Uma aprovação com conflito é
  recusada até a equipe resolvê-lo: a operação não cancela ou transfere clientes automaticamente. Os pedidos
  pontuais aprovados se tornam bloqueios de agenda. A edição direta do expediente, exceção ou bloqueio pelo
  barbeiro é recusada pelo servidor mesmo que a permissão antiga estivesse concedida.
- Confirmação/cancelamento de atendimento pelo cliente, abertura de comanda, status e solicitação de horário
  compartilham a trava de agenda do barbeiro. Cancelamento de cliente é recusado quando algum serviço do grupo
  já consta em comanda. A equipe também não cancela um grupo com item de comanda vinculado; é necessário
  resolver a comanda antes. Novos serviços adicionais da comanda reservam sua duração após o grupo vigente,
  verificando profissional, cadeira, cliente e bloqueios sob as mesmas travas; `ocupaAgenda` preserva a distinção
  dos adicionais legados que não reservavam tempo. Remover o adicional ou cancelar a comanda libera somente a
  reserva elegível, sem apagar atendimento já concluído nem estornar valores automaticamente.
  Serviços SITE ligados ao principal não podem ser remarcados nem ter o status alterado isoladamente; mudanças
  do principal não reativam filhos cancelados. A confirmação de fechamento de agenda com serviços em grupo
  fica bloqueada até existir resolução integral do grupo.
- Campanhas da equipe preservam a apuração histórica de produtos; campanhas de serviços selecionam os
  serviços e contam atendimentos concluídos, inclusive cobertos por plano, excluindo comandas canceladas e
  estornos registrados. Os IDs elegíveis ficam na auditoria do giro. **O giro de campanhas de serviços está
  bloqueado preventivamente** enquanto a concorrência e a revisão de estornos não forem resolvidas; a
  apuração não cancela bônus já sorteado nem altera a folha automaticamente.

### Avisos de vaga e etiquetas de serviços

`crescimento/espera.ts` reutiliza `EsperaHorario`, agora com `servicosAdicionais` (vazio nos registros antigos).
A preferência guarda um conjunto de até dez serviços, profissional e período; a ordem dos cliques não cria outro pedido.
Travas por cliente serializam inscrição, limite de três pedidos e cancelamento. A rota do app injeta a identidade
autenticada, valida a origem e limita o corpo JSON; criação/cancelamento são auditados na mesma transação.
A vaga precisa acomodar a duração conjunta. Se ela surgir durante o pedido de aviso, a interface permite
reconsultar os horários sem trocar a data. O texto das etiquetas também integra o nome acessível do serviço.
A rotina considera atendimento apenas quando um mesmo grupo contém todos os serviços e o profissional pedido,
e o início do atendimento principal satisfaz o período escolhido no fuso da barbearia.

A consulta interna de espera SITE exige um pedido persistido ativo e parâmetros idênticos; ela apenas consulta
a agenda local, mantendo antecedência, cadeira, bloqueios e compatibilidade. Não autoriza reserva nem altera a
fonte de agenda do bot. Quarentena, piloto, teste de equipe ou bloqueio geral interrompem a rotina antes do claim.
Falha do canal não significa aviso entregue; resultado ambíguo não é reenviado automaticamente.
Antes do claim e da entrega, a rotina trava ciclo do cliente, preferência de mensagens e espera, nessa ordem,
e relê telefone, exclusão e consentimento. Mudanças concorrentes confirmam antes dessa releitura ou aguardam
a conclusão da entrega iniciada; um cliente já excluído é ignorado sem interromper os demais pedidos.

`servicos/etiquetas.ts` valida os objetos visuais; `etiquetas-servico.ts` persiste JSON e versão com comparação
condicional e auditoria transacional. A rota `/api/servicos/[id]/etiquetas` exige gestão e origem válida para gravar.
O catálogo do app projeta somente etiquetas válidas. A migração `20261110120000_avisos_etiquetas_servicos`
apenas adiciona colunas com defaults, sem reclassificar ou apagar dados anteriores. Após iniciar a migração,
o runbook exige recuperação manual, com escritores parados e bloqueios mantidos; não há retorno automático do app.
Uma versão anterior só pode ser usada após comprovar compatibilidade de leitura e escrita na cópia isolada,
conservando as colunas novas. Removê-las perderia etiquetas e preferências. Antes de qualquer publicação,
validar novamente backup/restauração de produção e revisão instalada; o ensaio local usa somente dados fictícios.

## Integrações

- **WhatsApp** (`WHATSAPP_PROVIDER`): `simulador` (nada sai), `cloud` (oficial da Meta; webhook assinado) ou
  `evolution` (não oficial, QR code; serviço `evolution` do compose, sem porta aberta, dados no mesmo Postgres em
  schema próprio). Envio separado em `src/lib/whatsapp/canal.ts`. Status entregue/lida gravado pelos dois.
- **Instagram Direct** (`src/lib/instagram/`): webhook, resposta em texto e recuperação de entradas para a caixa
  de Conversas. O canal compartilha o agente de atendimento e tem chave própria de bloqueio.
  [Configuração e App Review](instagram-direct-leonel.md).
- **Claude** (bot): `ANTHROPIC_API_KEY`, `BOT_MODELO`.
- **Pagar.me (grupo Stone)**: meio escolhido. A API "Stone Online" só aceita cartão, não tem página de pagamento
  nem webhooks e exigiria PCI DSS. Cartão: tokenizado no navegador, cobrança mensal pela Pagar.me, recusado → link
  para trocar o cartão. Boleto: assinatura na Pagar.me, boleto em `/c/pagar/<código>`. Pix: a Pagar.me não faz Pix
  recorrente; o BarberOS gera o Pix 3 dias antes e manda no WhatsApp (QR + copia e cola, atualiza sozinho).
- **Dezembro Grátis** (`src/lib/oferta-dezembro/`): oferta em homologação com adesão auditada e cronograma de
  recorrência simulado. As assinaturas de teste ficam fora dos cálculos financeiros de produção.
  [Regras e próximos passos](oferta-dezembro-gratis.md).
- **Stone Connect 2.0** (via API da Pagar.me): `MAQUININHA` = `manual` (padrão em produção:
  digita na maquininha e registra a forma), `simulada` (padrão no computador: botão simula a aprovação) ou `stone`
  (pedido vai direto para a maquininha; o webhook confirma com NSU e bandeira; botão "Conferir" consulta na hora;
  estorno pela API ou na maquininha/portal da Stone).
  O barbeiro pode iniciar e conferir débito ou crédito na maquininha padrão para comanda de atendimento próprio,
  no modo `stone`. Comandas compartilhadas são cobradas no balcão. A ativação depende de confirmar o modelo do
  terminal, credenciar a Black no Pedido Direto e homologar o identificador de integração e a regra de split com
  a Stone. A sandbox da Pagar.me valida a API, sem encaminhar pedidos ao equipamento.
  A solicitação identificada não é reenviada mesmo após o pagamento. Quando a resposta do provedor é incerta,
  a comanda preserva o valor reservado até obter confirmação.
- **Celcash** (cel_payments, antiga Galax Pay): assinaturas e cobranças criadas por ela (Pix/boleto gerados pela
  Celcash, cartão no link dela). A rotina consulta o status pela API porque a conta só tem uma URL de webhook.
  Extrato do saldo para a conciliação via API v2 com token só de leitura (`src/lib/conciliacao/celcash.ts`).
- **Stone (extrato bancário)**: sem API aberta; o dono sobe o CSV do extrato (`src/lib/conciliacao/stone.ts`).
- **Asaas**: alternativa de cobrança (`PAGAMENTOS_PROVIDER="asaas"`).
- **Plano pago fora do BarberOS:** em Assinaturas, o balcão registra a data e a forma de um pagamento existente.
  A transação grava o período, o responsável e a origem manual. A mensalidade de catálogo é referência do plano.
  O registro não cria fatura, comprovante de recebimento ou recorrência. Se o próximo vencimento original for
  informado, ele prevalece. A cobertura termina após o vencimento local. Uma assinatura em andamento de outra
  origem precisa ser conciliada antes de qualquer ativação. A migration só acrescenta uma coluna opcional.
  Após começar a registrar ciclos manuais, uma reversão para código anterior exige preservar a regra de
  expiração desses registros antes de reabrir a agenda do cliente.
- **Recepção de eventos de assinatura**: `assinaturas/eventos.ts` reserva uma tentativa durável antes da consulta canônica, com token de finalização, lease de dois minutos e limite de cinco tentativas. Conclusão exige sincronização local comprovada. Eventos antigos permanecem `LEGADO`, deduplicados sem homologação retroativa. Falha tipada de reconciliação exclusiva de assinatura pode retornar à fila; pedidos, cancelamento externo e falhas ambíguas permanecem em revisão. Retomada reconsulta assinatura/cobrança e pode concluir a conversão idempotente da agenda, sem nova cobrança, transferência ou repetição do aviso de ativação. Registros que atingem o limite exigem conferência humana; não apagar o evento para liberar nova ação.

## Decisões

- **Valores em centavos inteiros** (`Int`, campos `*Centavos`); formatação em reais só na borda.
- **Idempotência:** jogada com `chave` única enviada pela tela (repetir devolve a mesma jogada); automações com linha
  única por tipo + chave; movimentos externos únicos por `(fonte, idExterno)`; importadores rodam de novo sem
  duplicar; maquininha só marca pago se ainda aguardava (webhook repetido).
- **Prêmio decidido no servidor:** o motor (`src/lib/jogos/motor.ts`) trava o cliente, gasta a ficha, sorteia com
  `node:crypto` respeitando estoque e limite do mês e grava jogada + prêmios antes de responder; a tela só anima.
  Chances em centésimos de % (`chanceBps`, 10 000 = 100%).
  A roleta dos convites frios e o teste individual usam a mesma regra da divulgação quando apontam para o mesmo jogo.
  A vitrine e o sorteio incluem o vale de um mês de assinatura com 0,01% se o plano estiver disponível.
  O resgate desse vale exige atendimento vinculado e comparecimento. A divulgação pública tem liberação própria.
- As campanhas de hidratação garantida usam cadastro próprio no BarberOS. A roda é visual, o cliente pode ir direto
  ao agendamento e o servidor reserva uma única hidratação por cliente para o mesmo horário do corte. A disponibilidade
  inclui o tempo da hidratação e o beneficiário vê a cotação do corte sem o preço do presente. Na comanda vinculada,
  a hidratação entra a R$ 0 e o resgate segue o atendimento. O cadastro original de prêmios continua no painel.
  A preparação com `scripts/preparar-hidratacao-garantida.ts` cria as duas campanhas pausadas e não inicia envios.
- **Ids do CSV da Stone por hash:** a Stone não manda id; `idStone` é SHA-1 de data, horário, valor, saldos e tipo
  (24 hex). A tarifa da linha vira uma TAXA à parte.
- **Regras de conciliação por nome** (`RegraConciliacao.padrao`, sem acento, caixa alta) valem para Celcash e Stone;
  classificação manual não é sobrescrita pela sincronização.
- **Estoque e saldo por movimento**, nunca alterados direto.
- **Histórico financeiro conferido** (`src/lib/conciliacao/historico`): a API exclusiva do dono consulta a
  transação Celcash com `transactions.read`, compara o crédito importado e produz uma revisão SHA-256.
  Aplicar exige a mesma revisão e o último `BackupRegistro` restaurado, sem erro e criado há até duas horas.
  `VinculoCobrancaExterna` associa origem/transação, cobrança e movimento, com restrições únicas e exclusão
  restrita. A origem anterior da cobrança é preservada. Identidade exige CPF igual ou nome e telefone iguais;
  divergências precisam de confirmação expressa do dono e motivo. Contrato e titular da assinatura devem vir
  da fonte; cobrança avulsa e contratos conflitantes são recusados. CPF repetido entre cadastros bloqueia a
  correção. Cash Barber exige um único candidato com valor, vencimento e dia do crédito iguais.
  Travas por transação, cliente, assinaturas, cobranças e movimentos serializam correções; a trava de estorno
  é compartilhada com o fluxo normal; a importação do extrato usa a trava da transação. Leituras após a espera
  usam ReadCommitted para enxergar novos pedidos, inclusive falhos ainda passíveis de nova tentativa.
  A sincronização não recria nem sobrescreve uma transação que já recebeu vínculo histórico; mudanças futuras
  de status/valor na fonte ficam auditadas e geram alerta em Resultado, a resolver com nova conferência pelo
  editor. A classificação não altera o tipo de um movimento vinculado.
  Estorno histórico integral cria apenas o pedido local EXECUTADO na data comprovada; não chama a devolução
  nem muda benefícios ou estado da assinatura. Cobranças conciliadas ficam fora da dívida e do cálculo de
  ciclos atuais e não permitem iniciar uma nova devolução pelo fluxo normal. O financeiro continua contando
  o recebimento e a devolução nas respectivas datas. Estornos parciais, cobranças já estornadas sem vínculo
  com a devolução e divergências sem prova ficam pendentes. A migração é aditiva e atômica.
- **Auditoria imutável no banco**, não só na aplicação.

## Operação

### Deploy (VPS com Docker Compose)

`deploy/docker-compose.yml` sobe `app` (Dockerfile; aplica migrações e expõe `/api/saude` no healthcheck), `db`
(Postgres sem porta publicada), `caddy` (https automático via Let's Encrypt, portas 80/443), `backup` e, com
`COMPOSE_PROFILES="evolution"`, `evolution`.

Antes de uma atualização, siga [continuidade e publicação](operacao-producao.md): confirme a instalação real,
preserve trabalho local e a imagem anterior, e verifique as condições de backup e recuperação do script existente.
O [fluxo de preparação pelo GitHub](publicacao-sem-terminal.md) testa e empacota commits limpos e permite consulta
somente de leitura à VPS, quando o acesso estiver configurado. Ele ainda não executa publicação.

O script legado **recusa produção antes de empacotar ou conectar**. O caminho de atualização e recuperação
precisa ser adaptado à instalação inspecionada; não retirar esse bloqueio para publicar a candidata.
Para referência, a entrada legada de homologação permanece disponível (Git Bash):

```bash
bash scripts/deploy.sh <usuario>@<ip-do-vps> homolog    # homologação
```

- Empacota os arquivos do git (sem `.env` local, `node_modules`, `.next`), envia por scp e sobe por ssh.
- O procedimento antigo de produção podia pular o backup, remover a árvore anterior e limpar imagens.
  A entrada está bloqueada; não há instalador ou deploy automático de produção habilitado nesta candidata.
- Erro "Algo deu errado" com código: `cd /opt/barberos && docker compose logs app | grep "codigo=<código>"`.
- Enquanto `OTP_PROVIDER="console"`, o código de login aparece só em `docker compose logs app`.

Variáveis de produção (lista comentada em `deploy/env.producao.exemplo`): `SITE_URL`, `PAINEL_URL`, `APP_URL`,
`CADDY_ENDERECOS` (`:80` para testar só pelo IP), `CADDY_PAINEL_ANTIGO`, `CADDY_IP`, `DONO_TELEFONE`, `DONO_NOME`,
`NOME_BARBEARIA` (criam o dono no 1º deploy), `ANTHROPIC_API_KEY`, `WHATSAPP_*`, `OTP_PROVIDER`, `COMPOSE_PROFILES`,
`PAGAMENTOS_PROVIDER`, `PAGARME_*`, `COBRANCA_*`, `NOME_FATURA`, `CELCASH_*`, `MAQUININHA`, `STONE_POS_*`,
`EMAIL_BALCAO`, `BACKUP_*`, `BACKUP_S3_*`, `TZ_BARBEARIA`, `WHATSAPP_NUMERO_PUBLICO`, `BOT_NOME_ATENDENTE`.

**Railway (alternativa):** New Project → Deploy from GitHub repo (detecta o Dockerfile) → Add PostgreSQL →
variáveis (`DATABASE_URL` e `SESSION_SECRET` com 64 caracteres aleatórios) → Settings → Networking → Generate Domain.
Lá não há Evolution nem o backup do compose.

### Site, painel e domínio

- O mesmo serviço atende `SITE_URL` e `PAINEL_URL`; sem `PAINEL_URL`, tudo num endereço só. No computador:
  `http://localhost:3000` e `http://painel.localhost:3000`.
- DNS: `painel` é CNAME ou A comum; o domínio sem "www" precisa de registro A para o IP do VPS (no Registro.br
  CNAME no topo não funciona). Webhooks podem usar qualquer um dos dois; use o do painel.
- Trocar de domínio: ajuste `SITE_URL`, `PAINEL_URL` e `CADDY_ENDERECOS` e rode o deploy. `CADDY_PAINEL_ANTIGO`
  redireciona o painel antigo (a `/api/*` continua atendendo nele para webhooks antigos); `CADDY_IP` manda quem
  digita só o IP para o painel. Atualize as URLs de webhook na Meta, Pagar.me e Celcash.

### Backups e restauração

Homologação nominal de novas adesões: `ASSINATURA_TESTE_CLIENTE_ID`, `ASSINATURA_TESTE_PLANO_ID` e
`ASSINATURA_TESTE_ATE` reservam um plano oculto de R$ 1 para o titular indicado, exclusivamente pelo bot.
O prazo fecha novas ofertas. Mantenha os identificadores enquanto houver contrato de teste: o checkout
limita o item do cartão a um ciclo e a conciliação encerra o ciclo local, inclusive para Pix.
O catálogo público e os preços normais permanecem independentes dessa configuração.

- Container `backup` (`deploy/backup.sh`): todo dia às 03h (`BACKUP_HORA`; e ao subir, se passou da hora) copia o
  banco e manifesto do mesmo snapshot, **restaura num banco separado** e compara SHA-256/contagens de todas as tabelas,
  estrutura, constraints, triggers, funções e privilégios. Prova imutabilidade da auditoria apenas no restaurado. Falha aparece como erro.
  Cópias ficam 14 dias (`BACKUP_DIAS_LOCAL`) em `/opt/barberos/backups`.
- Com Studio, o override monta as mídias no backup somente para leitura. O dump restaurado determina os
  arquivos que entram no conjunto `.sql.gz` + `.manifesto.json` + `.studio.tar.gz`, vinculado por SHA-256. Guardar os três.
  Referência sem arquivo, tamanho/hash divergente ou espaço insuficiente impede marcar sucesso e impede
  remover backups antigos. Sem o volume configurado, banco com referências de mídia também é recusado.
  Os nomes UUID são imutáveis; exclusão concorrente pode fazer a cópia falhar, nunca ser declarada íntegra.
  A restauração materializa as mídias em diretório novo e confere seus hashes, sem alterar o volume vivo.
- Painel: Configurações → Backups; atraso de mais de 26 h ou falha aparece em "Precisa de ação" para o dono.
- **Cópia fora do servidor** (recomendada; sem ela, perder o VPS é perder os backups): bucket S3 privado
  (Backblaze B2 ou Cloudflare R2) com chave só dele; preencha `BACKUP_S3_BUCKET`, `BACKUP_S3_ENDPOINT`,
  `BACKUP_S3_CHAVE`, `BACKUP_S3_SEGREDO` e `BACKUP_SENHA` (guarde fora do servidor: sem ela a cópia não abre) e rode
  o deploy. Cada backup sobe criptografado (AES-256) e fica 30 dias (`BACKUP_DIAS_FORA`).
- Comandos no servidor, em `/opt/barberos`, com o prefixo `dc = docker compose --env-file .env -f deploy/docker-compose.yml`:
  - backup agora: `dc exec backup backup.sh agora`
  - testar um arquivo: `dc exec backup backup.sh verificar /backups/barberos-AAAAMMDD-HHMM.sql.gz`
- **Recuperação:** seguir [o runbook vigente](recuperacao-segura.md). Isolar todos os escritores, preservar o banco pós-falha,
  restaurar banco/manifesto/mídias em destinos novos, validar escrita funcional sem efeitos externos e reconciliar antes de liberação humana.
  Não há troca automática de banco nem retorno de imagem após iniciar migração. O marcador `recuperacao-pendente.json` bloqueia repetição.
  O publicador impõe todos os bloqueios no retorno sem migração. Os comandos antigos de trocar só o banco foram retirados.
- Na publicação, o daemon de backup permanece parado até o backup posterior à migração passar pela restauração e pelos controles finais; ambos compartilham a mesma trava. A primeira subida procura um backup recente com `find -print -quit`, evitando que um pipe interrompido inicie uma cópia indevida. O HTTPS aguarda até 60 segundos somente para falhas transitórias de conexão e respostas 502/503/504; certificado, revisão e acesso às rotas privadas continuam obrigatórios.

### Homologação

Mesmo VPS, banco e sistema próprios (`deploy/docker-compose.homolog.yml`, serviço `app-homolog`), atrás do Caddy da
produção pela rede `barberos-proxy`, com usuário/senha (basic auth) e `X-Robots-Tag: noindex`. `AMBIENTE=homologacao`
força WhatsApp, pagamentos e maquininha simulados e mostra a faixa "HOMOLOGAÇÃO"; o código de login aparece na tela.

1. Crie no DNS o registro A do endereço da homologação (`HOMOLOG_DOMINIO`) para o IP do VPS.
2. Confirme `caddy-sites/` na instalação inspecionada. Não use o script bloqueado de produção para criá-la.
3. `bash scripts/deploy.sh <usuario>@<ip> homolog`: cria `/opt/barberos-homolog/.env`, sobe e mostra a senha
   (usuário `homolog`, guardada em `/opt/barberos-homolog/.senha-homolog`).
4. Banco vazio: preencha `DONO_TELEFONE` e rode de novo, ou copie a produção:
   `bash scripts/homolog-copiar-producao.sh <usuario>@<ip>` troca o banco por uma cópia **anonimizada**
   (`deploy/anonimizar.sql`: clientes viram "Cliente 123" com telefone fictício, sem CPF/e-mail; conversas,
   auditoria e códigos de login somem; sem sessão do WhatsApp). A produção só é lida; a equipe entra com o mesmo
   acesso da produção.

Rotina: atualização nova vai primeiro para a homologação (de preferência com cópia recente da produção) e só
depois para a produção.

### Configurar integrações

- **Stories:** `/c/stories` mede aberturas visíveis. Quando o cliente escolhe o acompanhamento, a jornada vincula
  as telas permitidas à conta autenticada. A primeira abertura em modo instalado tem horário próprio e não cria
  prêmios. O painel **Campanhas → Acompanhar link do Story** é restrito à gestão. Os registros expiram em até 30 dias.

- **WhatsApp oficial:** app Business em developers.facebook.com com o produto WhatsApp e número exclusivo;
  `WHATSAPP_PROVIDER="cloud"`, `WHATSAPP_TOKEN` (token permanente de usuário do sistema), `WHATSAPP_PHONE_NUMBER_ID`,
  `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`; webhook `<PAINEL_URL>/api/whatsapp/webhook` com o campo `messages`.
  Templates: Autenticação com botão "copiar código" → `WHATSAPP_TEMPLATE_CODIGO` (depois `OTP_PROVIDER="whatsapp"`);
  Utilidade com corpo `Olá {{1}}! {{2}}` → `WHATSAPP_TEMPLATE_AVISO` (avisos fora da janela de 24 h).
  Campanhas fora da janela usam `WHATSAPP_TEMPLATE_CAMPANHA_SAUDACAO` e `WHATSAPP_TEMPLATE_CAMPANHA_APRESENTACAO`
  aprovados para as duas mensagens de abertura. A oferta aguarda resposta e sai em texto livre dentro da janela.
  Veja a [operação do Leonel](../RELATORIO-LEONEL.md).
  A tela WhatsApp (dono) lista, cria e apaga modelos na WABA (`/api/whatsapp/modelos`, auditado); com token no `.env`
  ela precisa de `WHATSAPP_WABA_ID`, e com a conexão pelo painel usa a WABA gravada.
  A linha Direct de atendimento do Leonel aparece em um cartão próprio com o status consultado na Meta. Seu webhook
  e suas credenciais são independentes do cadastro incorporado e do provedor principal.
- **Financeiro → Mensagens e APIs:** a gestão com acesso a lucro consulta o consumo mensal do WhatsApp oficial
  pelas credenciais das contas vinculadas. O relatório de tokens e custos da organização Anthropic requer
  `ANTHROPIC_ADMIN_KEY`. Sem ele, o painel mostra as contagens que o BarberOS registrou nas respostas da API,
  a partir do início da coleta. O relatório usa a moeda do provedor. Faturas lançadas em Despesas aparecem
  em reais pelo mês de vencimento.
- **WhatsApp oficial com o número no celular (coexistência):** o app da Meta precisa ser Provedor de Tecnologia
  (verificação da empresa + análise do app). Com `WHATSAPP_APP_ID`, `WHATSAPP_ES_CONFIG_ID` (configuração
  "Cadastro incorporado do WhatsApp" do Login do Facebook para Empresas, domínio do painel nos domínios permitidos) e
  `WHATSAPP_APP_SECRET`, a tela WhatsApp (dono) mostra "Conectar com o Facebook". O servidor troca o código pelo token
  comercial, assina a WABA, grava em `whatsapp_oficial` (token cifrado com chave derivada do `SESSION_SECRET`) e pede
  a cópia de contatos e histórico (a Meta só aceita uma vez, em até 24 h). O painel prepara o SDK antes do clique
  e só confirma o cadastro quando a Meta entrega o código e a identificação da conta, em qualquer ordem.
  `WHATSAPP_TOKEN`/`WHATSAPP_PHONE_NUMBER_ID`
  no `.env` têm prioridade sobre essa linha. Assine no webhook também `smb_message_echoes` (o que a equipe manda pelo
  celular entra na conversa e passa ela para a equipe), `history` e `account_update` (desconexão). Conectar derruba os
  aparelhos vinculados, inclusive a Evolution: troque `WHATSAPP_PROVIDER` para `cloud` logo depois.
- **Evolution:** sem custo por mensagem nem templates, mas sem garantia da Meta (envio em massa pode bloquear o
  número). `WHATSAPP_PROVIDER="evolution"` e `COMPOSE_PROFILES="evolution"`, deploy, e na tela WhatsApp (dono) leia o
  QR code (Aparelhos conectados). Depois `OTP_PROVIDER="whatsapp"`. Quem conectou antes do status de entrega toca em
  **Conectar** de novo (refaz o webhook, sem QR).
- **Pagar.me:** chaves de teste (`sk_test_`/`pk_test_`) pelo comercial da Stone; `PAGAMENTOS_PROVIDER="pagarme"`,
  `PAGARME_SECRET_KEY`, `PAGARME_PUBLIC_KEY`, `PAGARME_WEBHOOK_TOKEN`, `SITE_URL`, `NOME_FATURA` e `COBRANCA_ENDERECO`,
  `COBRANCA_CEP`, `COBRANCA_CIDADE`, `COBRANCA_UF` (exigidos no cartão). Na dashboard: cadastre o domínio e o webhook
  `<PAINEL_URL>/api/pagamentos/pagarme/webhook?token=<PAGARME_WEBHOOK_TOKEN>` com `charge.*`, `invoice.*`, `order.*` e
  `subscription.canceled`. Teste real no ambiente de teste antes das chaves de produção.
- **Maquininha `stone`:** peça ao comercial a ativação do Connect 2.0 na mesma conta Pagar.me; `MAQUININHA="stone"`,
  `STONE_POS_SERIAL` (etiqueta de trás; várias separadas por vírgula), `STONE_POS_NOMES` (opcional),
  `PAGARME_SECRET_KEY` e `EMAIL_BALCAO` (pedidos de cliente sem cadastro). Webhook é o mesmo da Pagar.me.
  Antes de habilitar, configure `STONE_POS_SERVICE_REFERER_NAME` com o identificador homologado no Partner Hub e
  `STONE_POS_SPLIT_JSON` com as regras de divisão na autorização, ou `"nenhum"` se a conta não usa Connect Split
  (o pedido vai sem divisão; vazio continua bloqueando). Com split, o fluxo aceita percentuais com recebedores
  distintos, total de 100% e as responsabilidades homologadas de taxa e chargeback em cada regra. A requisição
  é recusada antes de reservar saldo se essa configuração faltar. [Pedido direto](https://connect-stone.stone.com.br/reference/criar-pedido)
  · [Split na autorização](https://connect-stone.stone.com.br/reference/split-no-pedido).
- **Celcash:** variáveis `CELCASH_*` em `deploy/env.producao.exemplo`; webhook
  `<PAINEL_URL>/api/pagamentos/celcash/webhook?token=<CELCASH_WEBHOOK_TOKEN>` (`CELCASH_WEBHOOK_HASH` = confirmHash).
- **Asaas:** chave em Integrações → Chave de API; `PAGAMENTOS_PROVIDER="asaas"`, `ASAAS_API_KEY`, `ASAAS_AMBIENTE`
  (`sandbox` ou `producao`), `SITE_URL`; webhook `<PAINEL_URL>/api/pagamentos/webhook` com token em
  `ASAAS_WEBHOOK_TOKEN`, eventos de cobrança.
- **Google Agenda:** botão por barbeiro em Horários; o Google só lê o link com `PAINEL_URL` em https.

### Importação do CashBarber

Convivência sem API de agenda: o dono pode ativar **confirmação pela equipe** em
Agenda → configurações. `Configuracao.agendaExternaAtiva` começa desligada. Ligada,
as consultas de disponibilidade do bot/cliente não oferecem horários locais como livres;
criação, remarcação e cancelamento do autoatendimento são recusados no servidor. O bot
registra uma nota e encaminha à equipe. Uma trava compartilhada da fonte, relida dentro
da transação, serializa as confirmações em andamento com a ativação pelo dono.
A equipe confirma no Cash Barber; isto não é um webhook nem sincronização. Só encerrar
esse modo depois da conferência dos horários futuros e da definição de uma única agenda.
O Google Agenda ficou como última alternativa, por orientação do usuário em 03/11/2026;
não há coletor ou credencial Google ativo nesta implementação.

O CSV `relatorio03` não informa serviço, duração nem ID externo do agendamento. O
importador legado estima a duração e não deve servir como prova de disponibilidade
real em uma operação simultânea. A migração integral exige conciliar origem/destino,
preservar arquivos originais fora do repositório e explicitar os campos ausentes.

Scripts em `scripts/`, rodados com `DATABASE_URL=... npx tsx scripts/<script>.ts`. Os CSVs têm dados pessoais: não
copie para dentro do projeto. Todos rodam de novo sem duplicar; os que aceitam `--aplicar` só mostram o que fariam.

1. `importar-cashbarber.ts`: serviços, barbeiros, planos e produtos de `scripts/dados/cashbarber.json`.
2. `importar-clientes-cashbarber.ts <Clientes.csv>`: telefone repetido vira um cadastro; existente só ganha CPF,
   e-mail e nascimento que faltavam.
3. `importar-assinantes-cashbarber.ts <Relatorio19.csv> [--aplicar]`: liga assinantes aos clientes pelo nome; a
   cobrança continua no CashBarber (o BarberOS não cobra nem avisa).
4. `importar-historico-cashbarber.ts <pasta> [--ate=AAAA-MM-DD|agora] [--futuros] [--aplicar]`: agendamentos e
   comandas com pagamentos, sem mensagens; na virada, `--ate=agora --futuros` traz os horários marcados.
5. `importar-mensalidades-cashbarber.ts <pasta> [--ate=...] [--aplicar]`: mensalidades pagas; quem saiu ganha
   assinatura cancelada de histórico.
6. `importar-mensalidades-celcash.ts [--aplicar]`: mensalidades pagas a partir do extrato Celcash já guardado.

Conferência: `relatorio-migracao.ts [--clientes=Clientes.csv] [--assinantes=Relatorio19.csv] [--saida=pasta]` só lê
o banco e mostra clientes e dados completos, histórico e frequência, assinaturas, possíveis duplicados e
incompletos; com os CSVs, quem ficou de fora; com `--saida`, grava CSVs (fora da pasta do projeto).

## Reuniões e evolução da equipe

- `src/lib/reunioes/`: agrega vendas, produção e comissões, salva snapshots imutáveis e protege a apresentação por permissão. Edição de conteúdo/ações usa controle de versão.
- `src/lib/desempenho/`: adesão, marcações imutáveis, ajustes revisados, notas e regras por competência. Bônus compartilha a trava de `checklist_pessoas` com a folha, grava prêmio/pontos atomicamente e conserva a memória de cálculo.
- `src/lib/avaliacoes/`: primeiro atendimento elegível, convite único, resposta e ficha transacionais. Resumos públicos só avançam em lotes de cinco; identidade é exclusiva do dono, auditada. Respostas ainda privadas acumulam entre meses e o lote entra na competência da quinta resposta (America/Sao_Paulo), sem recálculo de períodos já publicados, bônus, folha ou pontos congelados. O legado já publicado sem competência mantém essa lacuna, exigindo conferência separada em vez de redistribuição retroativa.
- `src/lib/recompras/`: histórico realizado/pago, recomendações, aceite com reserva real, desconto limitado e fila de avisos. Reserva por cliente e índice parcial impedem envios concorrentes; resultado incerto não recebe retry automático.
- `src/lib/auth/equipe*` e `PermissaoUsuario`: edição atômica preserva identidade e vínculos. O papel LIDER não concede folha ou configurações gerais. Consultas usam permissões da pessoa, lidas por requisição.
- RH permite ficha sem login ou tarefas: o dono cria em Funcionários, sem gerar usuário, cadeira ou pagamento. `ChecklistPessoa.funcao = null` representa ausência de checklist; fichas existentes mantêm sua função. A remuneração recebe baseline zero e vigência explícita, sem antecipar salário futuro. O salvamento integral do checklist preserva essas fichas. Migração e recuperação: [RH sem checklist](rh-sem-checklist.md).
- `Cadeira` e exclusão SQL em `Agendamento`: a cadeira física também impede sobreposição. As novas colunas opcionais preservam registros antigos. `ChecklistPessoa.usuarioId` recebe vínculo demonstrável pelo barbeiro; os demais são confirmados pelo dono.
- Migrações de 28/10: `reunioes_evolucao_equipe`, `presenca_batida_ausente` e `recompra_reserva_cliente`. Não apagar tabelas nem reaplicar migrations manualmente em produção; o deploy aplica a sequência normal.

Uso e ativação: [guia da equipe](evolucao-equipe.md). As regras de recompra, mensagens de avaliação, prêmios e bônus exigem configuração.

## Remoção de bloqueios na agenda

A grade permite abrir um bloqueio e confirmar “Remover bloqueio”. Dono, gerente e recepção podem reabrir as agendas que administram; barbeiro somente a própria. A ação usa `bloquear_agenda` (liberada por padrão também para a recepção), preservando revogações explícitas por papel ou usuário. A remoção compartilha a trava da agenda, registra auditoria e publica atualização SSE. A interface recarrega a grade e mostra falhas sem indicar sucesso falso. Entrevistas exibidas como indisponibilidade não oferecem essa ação; não são bloqueios removíveis por esta rota. A regra de aprovação de novos bloqueios do barbeiro permanece inalterada.

## Aplicativo instalável e notificações

- Manifestos públicos em `/manifest-cliente.webmanifest` e `/manifest-equipe.webmanifest`, com identidade e início próprios (`/c` e `/painel`). `public/sw.js` usa escopo `/`, sem cache de API, RSC ou HTML privado. Guarda apenas `/offline.html`. Ícones próprios em `public/pwa/`.
- `src/lib/pwa/` trata instalação e inscrição por gesto, permissões do navegador e destinos internos permitidos. `src/components/notificacoes/` oferece central, sino, preferências e aparelhos. `ConviteNotificacoes` aparece nas áreas autenticadas, verifica suporte, identidade, preferência e inscrição. No iOS exige instalação. O adiamento por sete dias é local, separado por usuário, e a permissão nativa só é solicitada no clique.
- `src/lib/notificacoes/` separa geração, caixa, inscrições, configuração e envio por `web-push`. Rotas `/api/notificacoes/**` exigem sessão ativa; mutações também conferem origem. A caixa usa `private, no-store`. Respostas nunca incluem endpoints, chaves de inscrição ou VAPID privado.
- Migração `20261028160000_app_notificacoes`: `NotificacaoPreferencia`, `Notificacao`, `PushInscricao`, `PushEntrega`. Evento único por usuário/chave; fila única por aviso/aparelho, criada na mesma transação. Recompra é opt-in independente de WhatsApp. Conta e categoria são revalidadas na leitura e no envio.
- A rotina de automações gera até 50 usuários por rodada, ordenados pelo último processamento, e processa até 20 entregas. Geração e envio automático respeitam 8h–21h no fuso configurado, exceto lembretes próximos do atendimento (`LEMBRETE_PROXIMO`): estes seguem a antecedência configurada (90 minutos na Black) também antes das 8h. Avisos de véspera, avaliações, recompras e resumos continuam na janela comercial. A checagem a cada 5 minutos pode acrescentar até uma rodada de espera. Novos agendamentos da equipe têm tentativa imediata após o commit, via `after` nas rotas e chamada explícita no bot, sem restrição de horário comercial. Incluem o profissional e usuários ativos DONO/GERENTE, deduplicados. A leitura/envio revalida o papel ou vínculo com a agenda. O cron push roda antes das saídas por bloqueio/piloto do WhatsApp; quarentena bloqueia ambos. Fila persistente sobrevive ao reinício; uma reserva abandonada vira `INCERTO`. Atrasos por lote precisam ser acompanhados em bases grandes.
- O push detalha somente lembretes e novas reservas, com serviço, data, horário e profissional; a equipe recebe também o nome do cliente. `texto-atual.ts` recarrega os dados antes do envio e não usa contatos, observações ou valores. Outros assuntos conservam payload genérico. O service worker valida tipo e limites do texto e mantém o destino interno permitido.
- O envio reserva atomicamente cada entrega e revalida dispositivo, preferência e evento. HTTP 404/410 desativa inscrição; 429 permite espera e no máximo três tentativas. Timeout ou resposta ambígua não provocam reenvio automático. `ENVIADO` significa aceitação pelo provedor, sem comprovante de exibição/leitura. TTL máximo de 24 horas, limitado também pela validade do aviso.
- Token aleatório de dispositivo fica em cookie HttpOnly; o banco guarda seu hash. Sair ou trocar de conta revoga somente aquele aparelho. VAPID diferente exige nova inscrição. A revogação não recupera um envio já aceito pelo provedor.
- `PUSH_PROVIDER=desativado` é o padrão. `simulado` não usa transporte externo; homologação sempre força esse modo. `webpush` exige par VAPID válido e `VAPID_SUBJECT` de contato. `npm run push:chaves` gera `.env.push` privado, sem imprimir nem sobrescrever credenciais. Não há serviço pago adicional configurado.

Ativação, instalação e teste em aparelho: [app-notificacoes.md](app-notificacoes.md). A implementação local não publica a versão nem ativa envio em produção.

Nos convites individuais, clientes quentes e mornos recebem os balões com pausas de seis segundos. Os outros segmentos mantêm pausas de dois segundos, e o simulador envia sem pausa. O convite morno envia a saudação, o aviso da mudança e o link individual em três balões, sem aguardar resposta. O convite quente abre com três balões. A última pergunta é vinculada à jornada em `AGUARDANDO`. Um aceite ligado à pergunta libera o endereço individual uma vez. Se houver silêncio, as retomadas oferecem ajuda após 30 minutos e no dia seguinte a partir das 9h, no fuso da barbearia. Elas respeitam a janela do canal e encerram após duas tentativas, recusa ou acesso autenticado pelo convite.

## Central de agentes da barbearia

`src/lib/agentes/` contém catálogo, contexto agregado, executor, fila, rotinas e adaptador Meta de leitura.
`/api/agentes/**` exige dono ativo e valida origem nas mutações. `AgenteConfiguracao`, `AgenteExecucao` e `AgenteRotina`
guardam revisão, idempotência, reserva temporária, origem e resultado. O temporizador apenas acorda o executor; o banco guarda o estado.
Chamadas ao modelo ficam fora das transações. Encaminhamentos automáticos são limitados a Dados → Estratégia → Conteúdo;
as demais etapas dependem de revisão. Nenhuma ferramenta externa é exposta ao modelo.
Reutiliza o cliente Anthropic existente, com timeout e retries desativados somente nas chamadas da central.
Repetições preservam origem e rotina; consumo conhecido também é auditado quando o resultado é rejeitado.
Fila cheia não interrompe o trabalhador. Aprovações liberam a vaga do pai e criam os filhos atomicamente.
O painel lê trabalhos abertos e histórico com isolamento RepeatableRead para evitar duplicatas durante mudanças de estado.
Migração aditiva `20261102030000_central_agentes`. Ativação, limites e recuperação: [agentes-black.md](agentes-black.md).

## Manutenção

Atualize este mapa ao alterar diretórios, dependências relevantes, contratos, rotinas ou o processo de deploy.

## Templates e roteiros do Black Estúdio

A ponte em src/lib/estudio/roteiros.ts copia somente resultados aprovados de Conteúdo, com permissão, revisão, hash e auditoria na transação. O catálogo fechado é compartilhado entre aplicação e worker. Migração aditiva, compatibilidade de workers e recuperação estão em [estudio-black.md](estudio-black.md).


### Recrutamento: definições versionadas e rubricas privadas
`recrutamento_formularios` guarda definições e aprovação; versões aprovadas são copiadas para evolução, sem editar conteúdo. Vagas podem fixar uma versão aprovada. Candidaturas guardam snapshot e respostas; legado usa colunas opcionais nulas. `recrutamento_avaliacoes` guarda avaliações humanas por etapa e evidência, com controle otimista pela versão da candidatura e auditoria na mesma transação. A projeção pública é uma lista explícita de campos, sem critérios ou pesos. Ver `docs/recrutamento.md`.


### Agenda de entrevistas (local)

`src/lib/recrutamento/entrevistas*` centraliza convites, disponibilidade e confirmação. Portal e adaptador `src/lib/bot/entrevistas.ts` reutilizam a mesma transação e auditoria. A reserva permanece em `recrutamento_entrevistas`, mas participa da disponibilidade profissional: quando o dono também atende, a confirmação compartilha a trava de sua agenda e considera atendimentos, novos adicionais que ocupam tempo, bloqueios e folgas. O caminho inverso também recusa reservas e bloqueios sobre uma entrevista confirmada. A trava por dono e o índice parcial de início continuam protegendo confirmações entre entrevistas. Escolher ainda não reserva; é necessária a confirmação do candidato. O transporte WhatsApp fica desativado por padrão. Regras operacionais e recuperação de convites: `docs/recrutamento.md`.


### Reserva de cache na publicação

Quando falta a reserva de disco exigida para o pacote, a manutenção automática usa Buildx com alvo de 8 GB livres e máximo de 6 GB de cache. Considera somente registros de cache privados, do tipo regular, fora de uso há mais de 48 horas. Confere antes/depois as imagens, containers, volumes, configuração e backups. Não usa image/system/volume prune e não reduz a reserva livre exigida pela publicação.



### Piloto privado de entrevistas no WhatsApp

Implementação local, sem publicação ou teste no WhatsApp real. O recurso `WHATSAPP_PILOTO_ENTREVISTAS_HABILITADO` começa desligado. Liberar a interface não inicia o piloto: DONO cadastra um único telefone por até 60 minutos; 40 tentativas de transporte, inclusive falhas, contadas em transação com trava e auditoria. O bot geral é pausado ao iniciar e não é religado ao encerrar. Restaura-se o estado anterior da conversa somente se continuar em BOT. Nenhum telefone pessoal está no código.

O convite inicial exige entrevista vigente do mesmo dono e candidato com telefone idêntico ao autorizado. Uma chave por entrevista/geração impede repetição automática, inclusive após resultado incerto do provedor. O candidato responde INICIAR ENTREVISTA, sem token em texto. O fluxo é determinístico, sem modelo ou ferramentas gerais. Escolher não reserva: continua exigida confirmação explícita. Templates, mensagens comuns e outros destinatários são recusados antes do provedor; rotinas e campanhas retornam sem processamento durante o piloto ativo. Grupos, LID, dispositivos e domínios desconhecidos são recusados.

Expiração ou esgotamento bloqueiam novos envios do piloto, mantendo a proteção até o dono encerrar. Envios já iniciados podem concluir. Encerrar restaura a conversa alvo e mantém o bot geral pausado; o modo piloto conserva o bloqueio de mensagens comuns, templates genéricos, rotinas e chamadas ao modelo mesmo sem cadastro inicial ou após encerramento. A liberação geral exige outra alteração explicitamente autorizada; não existe retomada automática. O piloto não contrata serviços pagos.

Exceção de autenticação autorizada em 02/11/2026: qualquer cliente pode solicitar seu código de login mesmo com o piloto restrito. `enviarCodigoAcesso` aceita apenas telefone individual e seis dígitos, monta texto fixo na Evolution ou o template de autenticação configurado na Cloud. Não aceita texto livre ou nome de template do solicitante. O caminho comum continua passando pela trava do piloto; inventar origem `AUTENTICACAO` ou preencher `botaoCodigo` em template genérico não libera envios. Os limites de `auth/otp.ts` permanecem: um minuto entre pedidos, cinco códigos por hora, validade de cinco minutos e cinco tentativas de verificação; usuário inativo e equipe não cadastrada não recebem código. A exceção não altera configurações, não inicia campanhas e não reabre o piloto. Testes em `tests/otp-piloto.test.ts`, com provedores simulados.

A migração aditiva `20261102220000_entrevistas_piloto_whatsapp` não cria registro ativo. Antes de publicar: revisão, integração isolada, autorização explícita de publicação, conferência da versão instalada e backup restaurado em banco separado. O publicador admite somente as duas migrações aditivas deste piloto e as migrações previamente revisadas; a execução continua exigindo autorização explícita. O override disponibiliza a interface do piloto, mas não cria configuração ativa ou telefone. Após o teste real, cancelar a entrevista fictícia e encerrar o piloto, preservando auditoria.


O inventário de capacidade também coleta tamanhos agregados de caches do sistema, temporários, journal e diretórios Docker, além do resumo de uso do builder. Não lista arquivos internos nem lê conteúdo de logs ou credenciais; o relatório detalhado continua cifrado. Essa inspeção não faz limpeza.

### Manutenção manual de cache antes da publicação

`manter-cache-vps.yml` é exclusivamente manual e não publica a aplicação. Em caso de falta de espaço, confere a imagem saudável esperada e usa a mesma trava da publicação para remover somente cache Buildx privado regular, fora de uso há pelo menos uma hora, com alvo de 8 GB livres e teto de 1 GB de cache. Confere a preservação das imagens, containers, volumes, configurações e backups. Nunca executa prune de imagens ou volumes. A reserva livre obrigatória do publicador permanece inalterada. Depois da manutenção, repetir o workflow original publica exatamente o commit aprovado; este workflow de manutenção não instala outro commit.

`limpar-imagens-vps.yml` (manual) resolve o espaço que o cache não cobre: cada publicação deixa ~2 GB de imagens app/backup/worker. Por padrão só lista; com `remover` marcado, apaga por tag, sem forçar, as imagens `barberos-app`, `barberos-backup` e `barberos-video-worker` sem container (rodando ou parado). Mantém a versão no ar, as 2 publicações mais recentes além dela e as cópias `antes-<commit>` desses mesmos commits (escolhidas pelo commit, não pela data de build). Usa a mesma trava da publicação, confere a imagem saudável esperada e compara containers, volumes, imagens mantidas, `.env` e backups antes e depois. Outros serviços (atendimento, Evolution, Caddy, banco) nunca entram.

### Arquivo reversível de workers históricos

Quando não há cache descartável suficiente, `arquivar-workers-vps.yml` pode conservar em `worker-archives/*.tar.gz` três imagens antigas específicas do worker (55ee09e, 44ef999 e df76e4f), sem containers associados. O procedimento trava a publicação e exige a imagem atual saudável. Exporta com Docker Save, confere SHA-256 do transporte, restaura com Docker Load em executor isolado e confirma IDs e inicialização de Node sem rede antes de descarregar somente essas tags do Docker da VPS, sem force. O arquivo permanece no servidor, com acesso restrito, para recuperar as mesmas imagens. Conserva todas as outras imagens, containers, volumes, configurações e backups de banco/mídia e verifica a preservação. Não usa system/image/volume prune, não muda a reserva do publicador e não publica a aplicação. O relatório pequeno comprova a restauração; o arquivo grande não é enviado como artifact do GitHub.

Para sete imagens de app legadas autorizadas por identidade, o wrapper separado
`scripts/publicacao/arquivar_apps_legados.py` usa o mesmo canônico fixado, com catálogo
fechado em `apps-legados-autorizados.json`. Preserva app 582, versões de retorno, ASR,
três configurações privadas e controles gerais/teste interno. Exporta todos os aliases
nominais de uma imagem; só conclui depois de prova Linux vinculada ao arquivo, load e
sintaxe/pacotes isolados, sem executar o app ou conectar banco. Não é migração nem
retorno desse binário ao schema atual. Regras e limites em [recuperação segura](recuperacao-segura.md).
## Recepção multimodal — preparação local

Os ajustes de atendimento, consulta de cobrança e presentes, transferência e planos de 08/11 estão em [implantacao-atendimento-2026-11-08.md](implantacao-atendimento-2026-11-08.md). A contratação exclusiva da recepção usa `Plano.vendaSomenteEquipe`, independente da visibilidade, com migração expansiva e ativação individual após publicar todos os processos. Cadência de migração e piloto estão descritos separadamente; não são rotinas já ativadas.

Entrada de mídia autenticada por ID, transcrição local opcional e visão no cliente Anthropic existente estão descritas em [atendimento-black.md](atendimento-black.md). `WHATSAPP_MIDIA_ATIVA` começa desligada e não altera os bloqueios de envio/IA/piloto. Nenhuma publicação foi feita. O manual de 18 procedimentos entra no prompt; cancelamento no CashBarber exige confirmação da equipe e não promete encerramento da cobrança. A revisão direta do WhatsApp ampliou exemplos de conciliação, acesso e remarcação, com cobertura parcial registrada no guia.

Ritmo de resposta (09/11): cada bolha de resposta usa pausa de 750 ms por palavra,
limitada a 2–25 segundos; 30 palavras correspondem a 22,5 segundos. A espera ocorre no
processo antes de entregar ao provedor, que recebe atraso zero. Entradas e turnos têm
filas separadas por telefone, inclusive nos lotes dos dois webhooks: nova mensagem
válida cancela a resposta pendente; duplicatas WAMID não a cancelam. O envio revalida
estado, entrada atual e bloqueios. O histórico preserva ferramentas executadas e
somente as bolhas aceitas pelo provedor, sem presumir entrega ou leitura. A fila é local ao processo; uma ação ou
entrega já iniciada não é desfeita pela pausa. Simulador e confirmações determinísticas
urgentes continuam imediatos. O assistente mantém sua identificação. A correção não
ativa envios, IA paga ou teste interno; esses controles têm aprovação separada.

### Triagem e retomada do atendimento

O primeiro pedido genérico de atendente abre espaço para entender o assunto. Pedidos diretos ou repetidos seguem para a recepção. O backend confirma o turno vigente antes de mudar o estado da conversa. Uma consulta que encontra vaga, preço ou informação de plano continua no atendimento. A transferência depende de pedido direto ou de um impedimento que exija a equipe. Operações com efeito incerto entram em conferência. O Claude Opus começa cada conversa comum com o esforço e a cadência do atendimento original. Quando várias rodadas de consulta ainda deixam o pedido em aberto, o modelo recebe esforço adicional e pode usar o máximo em uma rodada. A fala transcrita do cliente confirma uma reserva apenas quando escolhe uma vaga já consultada e oferecida. Pedidos de serviço que chegam como resposta a uma campanha seguem pelo atendimento. Após devolução manual ou balões em sequência, o Leonel recebe trechos recentes limitados e sem dados de acesso. As mensagens anteriores informam o contexto. As confirmações continuam vinculadas às regras da operação atual.

## Comandos internos do Leonel pelo WhatsApp

O dono ativa o número cadastrado em **Configurações → Leonel para a equipe**. Para quem usa o painel, o vínculo requer a verificação do celular já oferecida pelo login por código. Para limpeza, usa a ficha ativa da diarista, ligada ao checklist. Os webhooks verificados identificam o remetente. O simulador fica no fluxo de cliente. A matriz fixa de permissões fica no backend de `src/lib/whatsapp/equipe/`. O mesmo número desativado volta ao fluxo de atendimento ao cliente. Para contas internas, a confirmação por código e a edição do cadastro passam a sincronizar o acesso; o webhook também reconhece cadastros legados verificados no primeiro contato. O desligamento manual tem precedência e a troca de número exige a confirmação do novo celular. Alterações de perfil ou de vínculo invalidam os comandos pendentes.

Os comandos internos usam dados selecionados no backend e ficam fora do histórico geral de clientes. O assistente entende pedidos informais, inclusive indicadores do período e faturamento de um mês escrito pelo nome. O modelo de atendimento interpreta pedidos internos imprecisos usando uma lista fechada de consultas e formatos de preparação. A IA pode sugerir uma prévia de agenda, inclusive a partir de áudio autorizado. Só o backend valida permissões, seleciona dados e prepara ações. Pedidos de cliente, como saudações, agendamento pessoal e link do app, passam pelo atendimento habitual mesmo quando o remetente tem acesso de equipe. Somente pedidos internos seguem as permissões da equipe. O áudio é transcrito uma vez para identificar o pedido e seguir no fluxo correspondente. Se faltar uma informação, o Leonel guarda em memória apenas as mensagens necessárias para completar o pedido por até dez minutos. O contexto interno pertence ao acesso, perfil e sessão vigentes e não inclui respostas de consultas privadas. A equipe recebe a mesma pausa inicial de leitura do restante do atendimento. A recepção e a liderança podem pedir propostas de remarcação por voz ou texto. A transcrição usa o worker existente. Confirmações são sempre escritas e vinculadas ao número, à permissão ativa e a um código com prazo de dez minutos.

A proposta sai uma vez, após conferir a vaga, a preferência do cliente e a janela do canal. O horário atual fica reservado. O aceite explícito tem até 24 horas, limitado aos horários envolvidos. O backend confere a vaga de novo e grava a mudança e a conclusão na mesma transação. Recusa, vencimento e falha geram aviso para quem pediu. A auditoria registra as etapas, a mensagem enviada e a resposta.
