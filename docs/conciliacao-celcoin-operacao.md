# Conciliação Celcoin: revisão e publicação segura

## Escopo

A rotina nativa consulta contratos `celsub_` a cada 15 minutos, em vez de aumentar a frequência de todas as rotinas financeiras. A consulta canônica e a validação dos identificadores precedem a alteração; divergências são registradas para conferência. Parcelas já pagas não são rebaixadas automaticamente para pendentes/atrasadas/canceladas por uma leitura conflitante; estornos explícitos seguem o fluxo de conciliação. A tolerância continua a definida pela barbearia, contando os dias no fuso local.

A cobertura de uma reserva do dia ainda não iniciada é reavaliada antes do atendimento ou da abertura da comanda. Uma cobertura inválida não autoriza cobrança retroativa nem cancela horários. A equipe confirma um novo atendimento avulso ou regulariza a mensalidade antes de prosseguir.

**Importante:** as assinaturas importadas com `cashbarber:` não são contratos `celsub_`. A prévia abaixo propõe vínculos conservadores, não converte identificadores e não implementa uma sincronização de acesso automática para os contratos legados. Os registros de mensalidades históricas são preservados.

## Prévia da base real (somente leitura)

Com a revisão disponível no ambiente autorizado, dependências instaladas e credenciais da conta correta já configuradas no servidor, executar:

```sh
npx tsx --env-file=.env scripts/auditar-celcoin-viva.ts --saida=/tmp/celcoin-previa.json
```

O script exige `CELCASH_AMBIENTE=producao`, recusa homologação/quarentena, solicita token com escopo `subscriptions.read`, pagina a listagem de contratos e usa uma transação PostgreSQL somente leitura. Não tem opção de aplicar. O arquivo de saída deve ser novo e fica com permissões 0600. Não publicar o arquivo em GitHub ou em conversas; contém identificadores internos, embora não inclua CPF, nome, telefone ou segredos. Para o ambiente empacotado, usar o procedimento de scripts operacionais de [architecture.md](architecture.md).

A API de listagem é documentada em https://docs-celpayments.celcoin.com.br/subscriptions/list. Conferir o formato da resposta e os limites efetivos da conta em produção. A API não fornece um snapshot transacional conjunto com o banco, portanto reconsultar a evidência antes de aplicar mudanças. Resposta ausente, pagamento externo, titular ambíguo, divergência de valor, ciclo ausente, pausa, encerramento e outros gateways ficam preservados ou em revisão; não são inadimplência presumida. Contratos ativos sem proposta incluem assinantes que precisam ser conferidos individualmente.

A prévia apresenta contagens de webhooks por estado e datas mais recentes de entrada/atualização. Confirmar também no portal Celcoin a URL real, eventos configurados, entrega HTTP e autenticação; uma linha recebida pelo banco não prova que todos os eventos chegaram.

## Critérios de publicação e aceitação

1. Executar CI, incluindo tipos, lint, testes unitários, testes de fluxo e build. Em banco descartável, conferir pagamento vigente, atraso antes/depois da tolerância, regularização, falha da API, repetição e ordem dos eventos, agendamento existente, serviço adicional, comanda e aplicativo.
2. Identificar a revisão instalada na VPS e a configuração efetiva, conferir backup restaurável e procedimento de recuperação. Respeitar os bloqueios em [operacao-producao.md](operacao-producao.md).
3. Executar a prévia real e conferir os totais com a Celcoin e o painel. Resolver casos legados por identificadores de contrato e assinatura, titular único, plano e ciclo comprovados. Não trocar `cashbarber:` por `celsub_` sem projetar o vínculo separado e deduplicar pagamentos históricos.
4. Para contratos nativos, publicar somente após os checks e validar a primeira sincronização controlada. Conferir os logs `[rotina-celcash]`, a auditoria de status, e amostras reais no painel e no aplicativo. Falhas não significam que o cliente deixou de pagar.
5. Para contratos legados, concluir o vínculo explícito e a automação idempotente após confirmar a prévia; não aplicar propostas como se fossem mudanças já validadas. Relatar quantidades revisadas, adimplentes, inadimplentes, tolerância, divergências e alterações efetivas.
6. Não criar nova cobrança, enviar WhatsApp em massa, modificar valores, cancelar assinaturas no provedor ou reescrever histórico para corrigir acesso. Preservar dados financeiros e pagamentos manuais.

## Testes específicos

```sh
npx vitest run tests/celcash.test.ts tests/assinatura-sincronizacao-estado.test.ts tests/assinaturas.test.ts tests/rotina-celcash.test.ts tests/auditoria-celcoin-viva.test.ts tests/cobertura-inicio-atendimento.test.ts
npm run check
```

A prévia e os testes não substituem a validação de produção. Este guia não autoriza contornar os bloqueios de publicação.
