import { Prisma } from "@prisma/client";
import { auditar } from "@/lib/auditoria";
import type { Sessao } from "@/lib/auth/sessao";
import { ErroNegocio, proibido } from "@/lib/erros";
import { acessoCampeonato, CONTA_BLACK, exigirAberto, exigirCampeonatoHabilitado, obterCampeonato, transacaoCampeonato } from "./campanha";

export type Destino = "PESSOAL" | "BLACK";
type Dados = { destino: Destino; igId: string; username: string; tokenCifrado: string; expiraEm: Date };

function chaveDaConta(s: Sessao, c: Awaited<ReturnType<typeof obterCampeonato>>, destino: Destino) {
  const acesso = acessoCampeonato(s, c);
  if (destino === "BLACK" && acesso.dono) return CONTA_BLACK;
  if (destino === "PESSOAL" && acesso.participante) return acesso.participante.id;
  throw proibido();
}

export async function exigirDestinoInstagram(s: Sessao, destino: Destino) {
  exigirCampeonatoHabilitado();
  const c = await obterCampeonato();
  exigirAberto(c);
  chaveDaConta(s, c, destino);
}

export async function vincularContaInstagram(s: Sessao, dados: Dados) {
  await alterarConta(s, dados.destino, dados.username, dados);
}

export async function salvarArroba(s: Sessao, destino: Destino, arroba: string) {
  await alterarConta(s, destino, arroba);
}

async function alterarConta(s: Sessao, destino: Destino, arroba: string, dados?: Dados) {
  exigirCampeonatoHabilitado();
  const username = arroba.trim().replace(/^@/, "").toLowerCase();
  if (!/^[a-z0-9._]{1,30}$/.test(username)) throw new ErroNegocio("Informe um @ do Instagram válido.", 400);
  try {
    await transacaoCampeonato(async tx => {
      const c = await obterCampeonato(tx);
      exigirAberto(c);
      const chave = chaveDaConta(s, c, destino);
      const where = { campeonatoId_chave: { campeonatoId: c.id, chave } };
      const atual = await tx.campeonatoConta.findUnique({ where });
      if (atual?.username !== username && atual && c.publicadoEm) {
        throw new ErroNegocio("O @ cadastrado fica fixo durante o campeonato.", 409);
      }
      if (dados && atual?.instagramId && atual.instagramId !== dados.igId && c.publicadoEm) {
        throw new ErroNegocio("Reconecte a mesma conta que já foi autorizada.", 409);
      }
      const credenciais = dados ? { instagramId: dados.igId, tokenCifrado: dados.tokenCifrado, expiraEm: dados.expiraEm, falha: null }
        : atual?.username === username ? {} : { instagramId: null, tokenCifrado: null, expiraEm: null, falha: null };
      await tx.campeonatoConta.upsert({ where, create: { campeonatoId: c.id, chave, username, ...credenciais }, update: { username, ...credenciais } });
      await auditar(tx, s.usuarioId, dados ? "campeonato_instagram_vincular" : "campeonato_instagram_cadastrar", "campeonato", c.id, { destino, username });
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new ErroNegocio("Este Instagram já foi cadastrado no campeonato.", 409);
    throw e;
  }
}

export async function desconectarInstagram(s: Sessao, destino: Destino) {
  exigirCampeonatoHabilitado();
  await transacaoCampeonato(async tx => {
    const c = await obterCampeonato(tx);
    const chave = chaveDaConta(s, c, destino);
    await tx.campeonatoConta.updateMany({ where: { campeonatoId: c.id, chave }, data: { tokenCifrado: null, expiraEm: null, falha: null } });
    await auditar(tx, s.usuarioId, "campeonato_instagram_desconectar", "campeonato", c.id, { destino });
  });
}
