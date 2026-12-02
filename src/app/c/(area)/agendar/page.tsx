import { VisitaConvite } from "@/components/convites/VisitaConvite";
import { Suspense } from "react";
import { BotaoInstalarAppCliente } from "@/components/notificacoes/BotaoInstalarAppCliente";
import { AgendarTela } from "@/components/cliente/AgendarTela";

import { sessaoAtual } from "@/lib/auth/sessao";
import { db } from "@/lib/db";

export default async function Agendar({ searchParams }: PageProps<"/c/agendar">) {
  if ((await searchParams).roleta === "divulgacao") {
    const sessao = await sessaoAtual();
    if (sessao?.papel === "CLIENTE" && sessao.clienteId) {
      await db.divulgacaoRoleta.updateMany({
        where: { clienteId: sessao.clienteId, jogadaId: { not: null }, agendaAbertaEm: null },
        data: { agendaAbertaEm: new Date() },
      });
    }
  }
  return (
    <Suspense>
      <VisitaConvite etapa="agenda" />
      <div className="space-y-4">
        <BotaoInstalarAppCliente />
        <AgendarTela lembreteDisponivel={process.env.LEMBRETE_ABANDONO_PREVIA === "true"} />
      </div>
    </Suspense>
  );
}
