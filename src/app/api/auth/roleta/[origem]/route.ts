import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { abrirSessao } from "@/lib/auth/abrir-sessao";
import { exigirOrigemCliente } from "@/lib/auth/http-cliente";
import { solicitarCodigo, verificarCodigo } from "@/lib/auth/otp";
import { zTelefoneCadastro } from "@/lib/clientes/perfil-cadastro";
import { db } from "@/lib/db";
import { cookieSeguro } from "@/lib/dominios";
import { corpo as validarCorpo } from "@/lib/validacao";
import { ErroNegocio, naoEncontrado, rota } from "@/lib/erros";
import { clienteVerificadoDaDivulgacao, donoDoGiroIndividual, girarDivulgacao, giroJaRetirado, registrarVisitaDivulgacao, retirarDivulgacao } from "@/lib/jogos/divulgacao";
import { divulgacaoIndisponivel, roletaDosFrios } from "@/lib/jogos/divulgacao-config";
import { assinarGiroDivulgacao, COOKIE_GIRO_DIVULGACAO, DURACAO_GIRO_DIVULGACAO, giroNecessario, lerGiroDivulgacao } from "@/lib/jogos/divulgacao-giro";
import { origemDaDivulgacao } from "@/lib/jogos/divulgacao-regras";
import { jogarPelaDivulgacao } from "@/lib/jogos/motor";

const visitante = "bb-roleta-divulgacao";
const corpo = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("visita") }).strict(),
  z.object({ acao: z.literal("girar"), extra: z.literal(true).optional() }).strict(),
  z.object({ acao: z.literal("girar_individual") }).strict(),
  z.object({ acao: z.literal("retirar"), permiteAjuda: z.boolean() }).strict(),
  z.object({ acao: z.literal("codigo"), telefone: zTelefoneCadastro }).strict(),
  z.object({ acao: z.literal("confirmar"), telefone: zTelefoneCadastro, codigo: z.string().regex(/^\d{6}$/),
    nome: z.string().trim().min(2).max(60), aceiteTermos: z.literal(true), permiteAjuda: z.boolean() }).strict(),
]);

const opcoesCookie = () => ({ httpOnly: true, secure: cookieSeguro(), sameSite: "lax" as const, path: "/" });

export const POST = rota(async (req: NextRequest, ctx: RouteContext<"/api/auth/roleta/[origem]">) => {
  const origem = origemDaDivulgacao((await ctx.params).origem);
  if (!origem) throw naoEncontrado("Link");
  exigirOrigemCliente(req);
  const dados = await validarCorpo(req, corpo, { maxBytes: 512, tipoJson: true });

  if (dados.acao === "girar_individual") {
    const clienteId = await donoDoGiroIndividual();
    if (!clienteId) throw new ErroNegocio("Entre no painel para usar teu giro individual.", 401);
    const jogo = await roletaDosFrios(db);
    if (!jogo) throw divulgacaoIndisponivel();
    return NextResponse.json(await jogarPelaDivulgacao(clienteId, { bonus: "individual", jogoId: jogo.id }));
  }

  if (dados.acao === "visita") {
    if (!await roletaDosFrios(db)) throw divulgacaoIndisponivel();
    const id = z.uuidv4().safeParse(req.cookies.get(visitante)?.value).data ?? randomUUID();
    await registrarVisitaDivulgacao(origem, id);
    const res = NextResponse.json({ ok: true });
    res.cookies.set(visitante, id, { ...opcoesCookie(), maxAge: 30 * 86_400 });
    return res;
  }

  const giro = await lerGiroDivulgacao(req.cookies.get(COOKIE_GIRO_DIVULGACAO)?.value);
  if (dados.acao === "girar") {
    const clienteId = await clienteVerificadoDaDivulgacao();
    if (dados.extra) {
      if (!clienteId) throw new ErroNegocio("Confirme seu WhatsApp para liberar o giro extra.", 401);
      const jogo = await roletaDosFrios(db);
      if (!jogo) throw divulgacaoIndisponivel();
      return NextResponse.json(await jogarPelaDivulgacao(clienteId, { bonus: "publico", jogoId: jogo.id }));
    }
    const anterior = await giroJaRetirado(clienteId);
    if (anterior) return NextResponse.json(anterior);
    const { giro: atual, previa } = await girarDivulgacao(origem, giro);
    const res = NextResponse.json(previa);
    if (!giro) res.cookies.set(COOKIE_GIRO_DIVULGACAO, await assinarGiroDivulgacao(atual), {
      ...opcoesCookie(), maxAge: DURACAO_GIRO_DIVULGACAO,
    });
    return res;
  }

  if (dados.acao === "retirar") {
    const clienteId = await clienteVerificadoDaDivulgacao();
    if (!clienteId) throw new ErroNegocio("Confirme seu WhatsApp para retirar o prêmio.", 401);
    return NextResponse.json(await retirarDivulgacao(clienteId, giro, dados.permiteAjuda));
  }

  if (!giro) throw giroNecessario();
  if ((await roletaDosFrios(db))?.id !== giro.jogoId) throw divulgacaoIndisponivel();
  if (dados.acao === "codigo") {
    const codigoTeste = await solicitarCodigo(dados.telefone, "cliente", "roleta");
    return NextResponse.json({ ok: true, ...(codigoTeste ? { codigoTeste } : {}) });
  }

  const u = await verificarCodigo(dados.telefone, dados.codigo, "cliente", "roleta", { cadastroRoleta: { nome: dados.nome, aceitaMensagens: dados.permiteAjuda } });
  if (!u.cliente || u.papel !== "CLIENTE") throw new ErroNegocio("Não foi possível confirmar este cadastro.", 403);
  await abrirSessao(u);
  return NextResponse.json(await retirarDivulgacao(u.cliente.id, giro, dados.permiteAjuda));
});
