import { db } from "@/lib/db";
import { APRESENTACAO_REATIVACAO } from "@/lib/automacoes/regras";
import { AVISO_TROCA_APP } from "./convite-app-textos";
import { registroSeguroEntrevista } from "./entrevistas";

/** Mensagens automaticas (SISTEMA) desde a fala anterior do cliente: o lembrete que ele esta respondendo. */
export async function avisosRecentes(conversaId: string, agora: number) {
  const recentes = await db.mensagem.findMany({
    where: { conversaId, criadoEm: { gt: new Date(agora - 48 * 3_600_000) } },
    orderBy: { criadoEm: "desc" },
    take: 15,
    select: { autor: true, texto: true, erro: true },
  });
  const avisos: string[] = [];
  let passouAtual = false;
  for (const m of recentes) {
    if (!passouAtual) {
      passouAtual = m.autor === "CLIENTE"; // a primeira mensagem do cliente e a que chegou agora
      continue;
    }
    if (m.autor === "CLIENTE") break;
    if (!m.erro && (m.autor === "SISTEMA" || (m.autor === "BOT" && (m.texto.startsWith(APRESENTACAO_REATIVACAO) || m.texto === AVISO_TROCA_APP)))) {
      avisos.push(registroSeguroEntrevista(m.texto));
    }
  }
  return avisos.slice(0, 3).reverse();
}
