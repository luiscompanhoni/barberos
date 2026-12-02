# Campanhas do Leonel

Conferência em 2 de dezembro de 2026. Os roteiros usam exemplos sem dados de clientes. O código e os testes desta versão estão na [branch de campanhas do Leonel](https://github.com/luiscompanhoni/barberos/tree/codex/leonel-campanhas-testadas-20261202).

## Roteiros testados em balões

| Público | Primeiro balão | Segundo balão | Terceiro balão | Continuação |
|---|---|---|---|---|
| Quente | Fala, {nome}! Aqui é o Leonel da Black. | Tem uma novidade boa pra ti! A gente mudou de app e agora tu pode marcar e acompanhar teus horários pelo celular. | Posso te mandar o link por aqui? | Após a confirmação do cliente, envia o link sozinho e uma vez. |
| Morno | Fala, {nome}! Aqui é o Leonel da Black. | A Black mudou de app. Agora dá pra escolher teu barbeiro, ver os horários e marcar pelo celular. | Link individual do app. | O link segue na abertura. |
| Frio | Fala, {nome}, tudo bem? Aqui é o Leonel da Black. | Faz tempo que tu não passa por aqui! Tem um presente pra tua volta. Abre o link e gira a roleta da Black. 🎁 | Link individual da roleta. | Roteiro histórico da roleta com prêmios variáveis. |
| Muito frio | Fala, {nome}, tudo bem? Aqui é o Leonel da Black. | Já faz um bom tempo desde tua última visita e a gente quer te convidar pra voltar. Preparamos uma jogada de presente pra ti. Abre o link e gira a roleta da Black. Depois tu entra com teu número pra agendar e usar o que sair. | Link individual da roleta. | Roteiro histórico da roleta com prêmios variáveis. |

O teste usa seis segundos entre os balões de quente e morno e dois segundos para frio e muito frio. No quente, as ajudas são agendadas após 30 minutos e no dia seguinte a partir das 9h, no fuso da barbearia. Elas respeitam a janela do canal e encerram após duas tentativas, recusa ou acesso autenticado pelo convite. O link só volta a sair se houver novo pedido válido do cliente.

## Modelos da API oficial do WhatsApp

A situação abaixo foi conferida na Meta em 2 de dezembro de 2026. Cada modelo é uma mensagem, com as quebras de parágrafo e o botão indicados. As campanhas da roleta antiga seguem pausadas. Os modelos da roleta descrevem a ação anterior, que exige autorização aplicável e inclusão do número do certificado no material antes da divulgação.

### Aviso de migração usado para quente e morno

`black_app_quente_v1` · Aprovado · Botão **Abrir app da Black** · `/c/entrar?convite={{1}}`.

> Fala, {{1}}, tudo bem? Aqui é o Leonel da Black.
>
> Tem uma notícia boa pra ti! A Black tá mudando pro próprio app. Por lá tu marca e acompanha teus horários.
>
> Testa e me dá um feedback? Entra com teu número e confirma o código no app.

### Abertura quente com pedido de confirmação

`black_app_quente_confirmacao_v1` · Em análise · Resposta rápida **Pode mandar**.

> Fala, {{1}}, tudo bem? Aqui é o Leonel da Black.
>
> Tem uma novidade boa pra ti! A gente mudou de app e agora tu pode marcar e acompanhar teus horários pelo celular.
>
> Posso te mandar o link por aqui?

### Abertura morna com acesso direto

`black_app_morno_migracao_v1` · Em análise · Botão **Abrir app da Black** · `/c/entrar?convite={{1}}`.

> Fala, {{1}}! Aqui é o Leonel da Black.
>
> A Black mudou de app. Agora dá pra escolher teu barbeiro, ver os horários e marcar pelo celular.

### Abertura fria da roleta anterior

`black_roleta_frio_v1` · Aprovado na Meta · Botão **Girar a roleta** · `/c/r/{{1}}`.

> Fala, {{1}}, tudo bem? Aqui é o Leonel da Black.
>
> Faz um tempinho que tu não passa por aqui! Tem um presente pra tua volta. Gira a roleta da Black e vê o que saiu pra ti. 🎁

### Abertura muito fria da roleta anterior

`black_roleta_muito_frio_v1` · Aprovado na Meta · Botão **Girar a roleta** · `/c/r/{{1}}`.

> Fala, {{1}}, tudo bem? Aqui é o Leonel da Black.
>
> Faz tempo desde tua última visita! Quando quiser voltar à Black, tem uma jogada de presente pra ti. 🎁

### Alternativa de hidratação garantida

`black_hidratacao_retorno_v1` · Rascunho testado, ainda sem submissão à Meta · Botão **Agendar meu corte** · `/c/r/{{1}}`.

> Fala, {{1}}! Aqui é o Leonel da Black. Agendando um corte pelo app da Black, tu ganha uma hidratação de presente no mesmo atendimento. Toca no botão pra escolher teu horário. Se precisar de ajuda, me chama por aqui.

A hidratação é o mesmo benefício para todo cliente elegível que agendar um corte. A roda é uma animação opcional. O app contabiliza a duração extra e a hidratação entra na mesma comanda do corte, a R$ 0.

## Testes e envios

- Os [testes de campanha](../tests/campanhas.test.ts) cobrem segmentação, capacidade, personalização e funil. Os [testes de jornada](../tests/leonel-jornadas.test.ts) e da [roleta com banco](../tests/jornada-roleta-banco.test.ts) cobrem as mensagens, os links e a progressão até o horário.
- A branch de campanhas inclui o ensaio de 40 clientes sintéticos, com dez por público, o aceite do quente, os links e a hidratação do agendamento à comanda. O ensaio roda com PostgreSQL local e WhatsApp simulado.
- Em produção, o lote de 2 de dezembro teve 20 avisos de migração pelo 6457, dez quentes e dez mornos. A Meta confirmou 17 entregas e 3 falhas. A roleta e a hidratação garantida ficaram fora desse lote.
