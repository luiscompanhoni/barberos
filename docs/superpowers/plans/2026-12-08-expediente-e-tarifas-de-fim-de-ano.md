# Expediente e tarifas de fim de ano

> Execução direta com testes de regressão e conferência em produção.

A reunião definiu horários de Natal, Virada, recessos e retornos. A aprovação de 08/12 confirmou a tarifa exclusiva para corte de cabelo, a cobrança integral em 30 e 31/12, o último dia do Fauli com agenda aberta e a reserva existente de Ygor em 28/12.

## Aplicação

- [ ] Em `src/lib/agenda/natal-2026.ts` e `src/lib/assinaturas/agenda.ts`, usar a configuração de serviço já existente para todos os profissionais. Cobrar R$ 80 no avulso, R$ 65 no corte de assinante e R$ 0 quando elegível pelo plano antes de 17h em 21 e 22/12 ou antes de 12h em 23/12. Cobrar o dia inteiro em 24, 30 e 31/12. Atualizar os testes de regressão das fronteiras e da reserva.
- [ ] Em `src/components/cliente/HorarioEspecial.tsx` e `AgendarTela.tsx`, mostrar selo de Natal ou Ano Novo com total antes da confirmação e texto explícito quando coberto. Usar dourado e branco na Virada e champanhe no Natal.
- [ ] Preparar e conferir as exceções, os retornos e os bloqueios no banco de produção. Aplicar sob as travas existentes, manter os almoços e os atendimentos gravados, revisar bloqueios sazonais substituídos e liberar os bloqueios de Fauli em 31/12. Dia 13 de Fauli encerra às 17h, dia 20 é folga. Manter só o atendimento de Ygor em 28/12 e abrir o domingo de retorno com o turno dele de sábado.
- [ ] Verificar build, preços por limite, grade efetiva e conexão do canal. Preparar o texto comercial na voz do Leonel e usar a ferramenta de consulta para preços e vagas. Conferir o fluxo de campanha antes de liberar qualquer envio.
- [ ] Registrar os marcos internos da reunião, mantendo o local da confraternização em aberto.
