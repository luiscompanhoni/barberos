# Plano de implementação do Campeonato Black Barber

O primeiro campeonato usa os cadastros de equipe do BarberOS, uma rodada com três duplas e leituras auditáveis do Instagram. Escopo aprovado no plano do Segundo Cérebro em 26/11/2026. A validação usa banco isolado. A publicação e os envios ficam condicionados ao aceite de Ygor.

- [ ] Placar e cortes em `src/lib/campeonato`. Testar Collab único e dividido, classificação parcial sem dados posteriores, fechamento sem transformar leitura ausente em zero, piso dos seis e desempate por compartilhamentos.
- [ ] Persistência e área `/campeonato`. Validar sessões reais de dono, participante e demais papéis. Equipe lê somente seus Reels e o boletim persistido. Alterações sensíveis auditadas. Inscrição única por shortcode e regras congeladas a partir da publicação.
- [ ] Instagram oficial em `src/lib/campeonato/instagram` com OAuth, leitura por conta publicadora, revogação local e armazenamento cifrado. Validar sessão, estado, falta de permissão e métricas indisponíveis. Rotina horária com registro da hora de leitura. Conferência manual com evidência no corte.
- [ ] Checklist e atribuição de planos em `src/lib/campeonato`. Revisão do checklist do dono por pessoa externa à rodada. Atribuição do vendedor antes do pagamento. Apuração sem lançamento de bônus de vendas.
- [ ] Avaliações de visita em `src/lib/avaliacoes`. Preservar convite e benefício de primeira visita, reconhecer novas visitas de recorrentes, agrupar serviços da mesma visita e testar privacidade e duplicidade.
- [ ] Rotina de boletim e WhatsApp. Segunda-feira em São Paulo, resultado congelado, mensagem por destinatário e período, opt-in e modelo aprovado quando exigido. Chaves desligadas por padrão e ensaio com fornecedores simulados.
- [ ] Verificar schema, migrações, lint, tipos, testes de unidade, fluxo com PostgreSQL e experiência de validação. Preparar as instruções de ativação e entregar a prévia para aceite.
