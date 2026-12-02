import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Papel } from "@prisma/client";
import { db } from "@/lib/db";
import type { Modelo } from "@/lib/bot/agente";
import { receberMensagem } from "@/lib/bot/processar";
import { dataLocal, dataParaColuna, instanteLocal, somarDias } from "@/lib/agenda/tempo";
import type { Sessao } from "@/lib/auth/token";
import { identidadeWhatsAppEquipe, salvarAcessoWhatsAppEquipe } from "@/lib/whatsapp/equipe/acessos";
import { expirarComandosEquipe } from "@/lib/whatsapp/equipe/avisos";

const { envio, transcrever } = vi.hoisted(() => ({
  envio: vi.fn<(tel: string, texto: string) => Promise<{ wamid: string }>>(async () => ({ wamid: `teste-equipe-${crypto.randomUUID()}` })),
  transcrever: vi.fn<(midia: unknown, numero: string) => Promise<{ texto: string }>>(async () => ({ texto: "" })),
}));
vi.mock("@/lib/whatsapp/canal", async real => ({ ...await real<typeof import("@/lib/whatsapp/canal")>(), enviarTexto: envio }));
vi.mock("@/lib/bot/multimodal", async real => ({ ...await real<typeof import("@/lib/bot/multimodal")>(), prepararMidia: transcrever }));

const habilitado = process.env.TESTE_WHATSAPP_EQUIPE_LOCAL === "1";
if (habilitado) {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (url.hostname !== "127.0.0.1" || !url.pathname.includes("teste")) throw new Error("Use um banco descartável de testes.");
}

const fuso = "America/Sao_Paulo";
const hoje = dataLocal(Date.now(), fuso);
const dia = somarDias(hoje, 2);
const proximo = somarDias(hoje, 3);
const dataHora = (d: string, h: number) => new Date(instanteLocal(d, h * 60, fuso));
let contador = 750;
const telefone = () => `554799177${String(++contador).padStart(4, "0")}`;
let dono: Sessao, recepcao: Sessao, barbeiro: Sessao, gerente: Sessao, lider: Sessao, limpar: string;
let perfilTel: Record<string, string>;
let profissional: string, servico: string;

const tg = (k: string) => perfilTel[k];
const origem = (n: string, texto: string | null, extra = {}) => ({ telefone: n, waId: n, texto, wamid: randomUUID(), whatsappAutenticado: true as const, ...extra });
async function falar(numero: string, texto: string, extra = {}) {
  const chamadas = envio.mock.calls.length;
  await receberMensagem(origem(numero, texto, extra));
  return envio.mock.calls.slice(chamadas).filter(x => x[0] === numero).at(-1)?.[1];
}
async function criarPapel(papel: Papel, nome: string) {
  const u = await db.usuario.create({ data: { nome, telefone: telefone(), papel, telefoneVerificadoEm: new Date() } });
  perfilTel[papel] = u.telefone;
  return { usuarioId: u.id, papel, nome, barbeiroId: null, clienteId: null };
}

async function atendimento(nome: string, opts: { aceita?: boolean; profissional?: string; hora?: number } = {}) {
  const c = await db.cliente.create({ data: { nome, telefone: telefone(), aceitaMensagens: opts.aceita ?? true } });
  const ag = await db.agendamento.create({ data: {
    clienteId: c.id, barbeiroId: opts.profissional ?? profissional, servicoId: servico,
    inicio: dataHora(dia, opts.hora ?? 10), fim: new Date(+dataHora(dia, opts.hora ?? 10) + 1_800_000), origem: "RECEPCAO", precoCentavos: 6000,
  } });
  return { c, ag };
}
async function comandoDeProposta(nome: string, hora = 15) {
  const previa = await falar(tg("RECEPCAO"), `Leonel, manda mensagem pra ${nome} remarcar o horário pra ${proximo} às ${hora}h`);
  const codigo = /CONFIRMAR ([0-9A-F]{8})/.exec(previa ?? "")?.[1];
  expect(codigo, previa).toBeTruthy();
  return { previa, codigo: codigo! };
}
const horarioDe = async (id: string) => (await db.agendamento.findUniqueOrThrow({ where: { id } })).inicio;
const auditarComando = async (codigo: string) => {
  const cmd = await db.comandoWhatsAppEquipe.findUniqueOrThrow({ where: { codigo } });
  return { cmd, logs: await db.auditoria.findMany({ where: { entidadeId: cmd.id }, orderBy: { criadoEm: "asc" } }) };
};

describe.skipIf(!habilitado)("Leonel interno em PostgreSQL isolado", () => {
  beforeAll(async () => {
    vi.stubEnv("AMBIENTE", "homologacao");
    vi.stubEnv("WHATSAPP_PROVIDER", "simulador");
    vi.stubEnv("WHATSAPP_ATENDIMENTO_IA_PAGA", "false");
    vi.stubEnv("WHATSAPP_ATENDIMENTO_APOS_PILOTO", "false");
    for (const f of ["WHATSAPP_ENVIOS_BLOQUEADOS", "WHATSAPP_ATENDIMENTO_TESTE_EQUIPE", "WHATSAPP_PILOTO_ENTREVISTAS_HABILITADO", "BARBEROS_QUARENTENA_RESTAURACAO"]) vi.stubEnv(f, "false");
    perfilTel = {};
    dono = await criarPapel("DONO", "Dono interno");
    recepcao = await criarPapel("RECEPCAO", "Recepção interna");
    gerente = await criarPapel("GERENTE", "Gerente interno");
    lider = await criarPapel("LIDER", "Liderança interna");
    barbeiro = await criarPapel("BARBEIRO", "Igor Teste");
    profissional = (await db.barbeiro.create({ data: { nome: "Igor Teste", usuarioId: barbeiro.usuarioId } })).id;
    servico = (await db.servico.create({ data: { nome: "Corte Teste", precoCentavos: 6000, duracaoMin: 30, minimoDuracaoMin: 15 } })).id;
    await db.barbeiroServico.create({ data: { barbeiroId: profissional, servicoId: servico } });
    await db.expedientePadrao.createMany({ data: Array.from({ length: 7 }, (_, diaSemana) => ({
      barbeiroId: profissional, diaSemana, inicioMin: 8 * 60, fimMin: 20 * 60,
    })) });
    const p = await db.checklistPessoa.create({ data: { nome: "Limpeza interna", telefone: telefone(), token: randomUUID(), funcao: "DIARISTA" } });
    limpar = p.telefone;
    await db.checklistItem.create({ data: { pessoaId: p.id, data: dataParaColuna(hoje), titulo: "Higienizar bancada" } });
    for (const s of [dono, gerente, lider, recepcao, barbeiro]) {
      await salvarAcessoWhatsAppEquipe(dono, { tipo: "usuario", id: s.usuarioId }, true);
    }
    await salvarAcessoWhatsAppEquipe(dono, { tipo: "limpeza", id: p.id }, true);
  });
  afterAll(async () => { vi.unstubAllEnvs(); await db.$disconnect(); });

  it("exige autoridade no painel, e um número desativado cai na conversa de cliente", async () => {
    const ref = { tipo: "usuario" as const, id: barbeiro.usuarioId };
    await expect(salvarAcessoWhatsAppEquipe(recepcao, ref, false)).rejects.toMatchObject({ status: 403 });
    await salvarAcessoWhatsAppEquipe(dono, ref, false);
    expect(await identidadeWhatsAppEquipe(tg("BARBEIRO"))).toBeNull();
    const e = origem(tg("BARBEIRO"), "oi");
    await receberMensagem(e);
    expect(await db.mensagem.findUnique({ where: { wamid: e.wamid } })).toMatchObject({ autor: "CLIENTE" });
    await salvarAcessoWhatsAppEquipe(dono, ref, true);
  });

  it("serve cada perfil sem gravar respostas internas no histórico de clientes", async () => {
    for (const papel of ["DONO", "GERENTE", "LIDER"]) {
      expect(await falar(tg(papel), "estoque")).toMatch(/produto|estoque/i);
      expect(await falar(tg(papel), "relatório do mês")).toMatch(/Receita registrada/);
    }
    expect(await falar(tg("RECEPCAO"), "estoque")).toMatch(/não tem acesso/);
    expect(await falar(tg("BARBEIRO"), `meus clientes de ${dia}`)).toMatch(/atendimentos|Agenda de/);
    expect(await falar(tg("BARBEIRO"), "minha comissão")).toMatch(/Tua comissão/);
    expect(await falar(tg("BARBEIRO"), "agenda de todos")).toMatch(/não tem acesso/);
    expect(await falar(limpar, "checklist")).toContain("Higienizar bancada");
    expect(await falar(limpar, "agenda de todos")).toMatch(/não tem acesso/);
    const id = origem(tg("RECEPCAO"), "agenda");
    await receberMensagem(id);
    await receberMensagem(id);
    expect(await db.entradaWhatsAppEquipe.count({ where: { wamid: id.wamid } })).toBe(1);
    expect(await db.mensagem.count({ where: { wamid: id.wamid } })).toBe(0);
    await receberMensagem({ ...id, wamid: randomUUID(), whatsappAutenticado: undefined });
    expect(await db.conversa.findUnique({ where: { telefone: tg("RECEPCAO") } })).toBeTruthy();
  });

  it("mantém texto e áudio comuns do dono no fluxo do cliente e transcreve uma vez", async () => {
    const voz = { tipo: "audio" as const, provedor: "evolution" as const, id: randomUUID() };
    const comum = origem(tg("DONO"), "Oi, tudo certo?");
    const audio = origem(tg("DONO"), null, { midia: voz });
    const fala = "[Áudio transcrito automaticamente; confirme nomes, datas e horários antes de agir.]\nPode marcar o meu corte, sim.";
    const criar = vi.fn<Modelo["criar"]>().mockResolvedValue({
      stop_reason: "end_turn", content: [{ type: "text", text: "Opa, tudo certo!" }],
    } as Awaited<ReturnType<Modelo["criar"]>>);
    const antes = transcrever.mock.calls.length;
    vi.stubEnv("WHATSAPP_ATENDIMENTO_IA_PAGA", "true");
    try {
      transcrever.mockResolvedValueOnce({ texto: fala });
      for (const e of [comum, audio]) await receberMensagem(e, { modelo: { criar } });
    } finally {
      vi.stubEnv("WHATSAPP_ATENDIMENTO_IA_PAGA", "false");
    }
    expect(transcrever.mock.calls.slice(antes)).toEqual([[voz, tg("DONO")]]);
    expect(criar).toHaveBeenCalledTimes(2);
    expect(criar.mock.calls.every(([p]) => p.tools?.some(t => "name" in t && t.name === "listar_servicos"))).toBe(true);
    expect(await db.mensagem.findUnique({ where: { wamid: comum.wamid } })).toMatchObject({ autor: "CLIENTE", texto: comum.texto });
    expect(await db.mensagem.findUnique({ where: { wamid: audio.wamid } })).toMatchObject({ autor: "CLIENTE", texto: fala });
  });

  it("pede desambiguação, confirma por texto, envia uma vez e só troca depois do aceite", async () => {
    const { c, ag } = await atendimento("Ana Sobrenome Interna", { hora: 9 });
    await db.cliente.create({ data: { nome: "Ana Sobrenome Interna Gêmea", telefone: telefone() } });
    const ambigua = await falar(tg("RECEPCAO"), `remarcar Ana Sobrenome Interna pra ${proximo} às 15h`);
    expect(ambigua).toMatch(/Qual cliente\?/);
    expect(ambigua).not.toContain(c.telefone);
    const { previa, codigo } = await comandoDeProposta(`Ana Sobrenome Interna final ${c.telefone.slice(-4)}`);
    expect(previa).toContain(c.telefone.slice(-4));
    expect(previa).toMatch(/09:00[\s\S]*15:00/);
    expect(envio.mock.calls.filter(x => x[0] === c.telefone)).toHaveLength(0);
    expect(await falar(tg("GERENTE"), `CONFIRMAR ${codigo}`)).toMatch(/não tem um pedido teu/);
    await falar(tg("RECEPCAO"), `CONFIRMAR ${codigo}`);
    await falar(tg("RECEPCAO"), `CONFIRMAR ${codigo}`);
    expect(envio.mock.calls.filter(x => x[0] === c.telefone)).toHaveLength(1);
    expect(await horarioDe(ag.id)).toEqual(ag.inicio);
    expect(await falar(c.telefone, "sim")).toMatch(/ACEITO/);
    expect(await horarioDe(ag.id)).toEqual(ag.inicio);
    await falar(c.telefone, `ACEITO ${codigo}`);
    expect(await horarioDe(ag.id)).toEqual(dataHora(proximo, 15));
    const { cmd, logs } = await auditarComando(codigo);
    expect(cmd.estado).toBe("CONCLUIDO");
    expect(logs.map(x => x.acao)).toEqual(["whatsapp_comando_solicitado", "whatsapp_comando_confirmado", "whatsapp_proposta_enviada", "whatsapp_proposta_respondida", "whatsapp_comando_concluido"]);
    expect(logs.every(x => x.usuarioId === recepcao.usuarioId)).toBe(true);
    expect(logs[2].dados).toMatchObject({ texto: expect.stringContaining(`ACEITO ${codigo}`) });
    expect(logs[3].dados).toMatchObject({ resposta: `ACEITO ${codigo}` });
  });

  it("respeita opt-out no envio e preserva o horário em recusa, silêncio e conflito", async () => {
    for (const [j, caso] of ["optout", "recusa", "silêncio", "conflito"].entries()) {
      const nome = `Cliente caso ${caso}`;
      const { c, ag } = await atendimento(nome, { hora: 11 + j });
      const { codigo } = await comandoDeProposta(nome, 16 + j);
      if (caso === "optout") await db.cliente.update({ where: { id: c.id }, data: { aceitaMensagens: false } });
      await falar(tg("RECEPCAO"), `CONFIRMAR ${codigo}`);
      if (caso === "optout") expect(envio.mock.calls.filter(x => x[0] === c.telefone)).toHaveLength(0);
      if (caso === "recusa") await falar(c.telefone, "Prefiro manter o horário.");
      if (caso === "silêncio") await expirarComandosEquipe(new Date(Date.now() + 25 * 3_600_000));
      if (caso === "conflito") {
        await db.bloqueio.create({ data: { barbeiroId: profissional, inicio: dataHora(proximo, 19), fim: new Date(+dataHora(proximo, 19) + 1_800_000) } });
        await falar(c.telefone, `ACEITO ${codigo}`);
      }
      expect(await horarioDe(ag.id)).toEqual(ag.inicio);
      expect((await auditarComando(codigo)).cmd.estado).toBe({ optout: "FALHOU", recusa: "RECUSADO", silêncio: "EXPIRADO", conflito: "FALHOU" }[caso]);
      expect(await db.notificacao.count({ where: { usuarioId: recepcao.usuarioId, titulo: `Remarcação ${codigo}` } })).toBe(1);
    }
  });

  it("interpreta áudio da recepção e exige confirmação escrita", async () => {
    const nome = "Cliente de voz";
    const { c } = await atendimento(nome, { hora: 16 });
    transcrever.mockResolvedValueOnce({ texto: `[Áudio transcrito]
Leonel, manda mensagem pro ${nome} remarcar o horário pra ${proximo} às 10h` });
    const audio = { tipo: "audio" as const, provedor: "evolution" as const, id: randomUUID() };
    const previa = await falar(tg("RECEPCAO"), "", { midia: audio });
    const codigo = /CONFIRMAR ([A-F0-9]{8})/.exec(previa ?? "")![1];
    transcrever.mockResolvedValueOnce({ texto: `CONFIRMAR ${codigo}` });
    expect(await falar(tg("RECEPCAO"), "", { midia: audio })).toMatch(/em texto/);
    expect(envio.mock.calls.filter(x => x[0] === c.telefone)).toHaveLength(0);
    const transcricoes = transcrever.mock.calls.length;
    transcrever.mockResolvedValueOnce({ texto: "Minha comissão" });
    expect(await falar(tg("BARBEIRO"), "", { midia: audio })).toMatch(/texto/);
    expect(transcrever.mock.calls.length).toBe(transcricoes + 1);
    await falar(tg("RECEPCAO"), `CONFIRMAR ${codigo}`);
    expect(envio.mock.calls.filter(x => x[0] === c.telefone)).toHaveLength(1);
  });

  it("prepara uma remarcação ditada em linguagem livre e só envia com o código em texto", async () => {
    const nome = "Cliente linguagem livre";
    const { c, ag } = await atendimento(nome, { hora: 15 });
    const audio = { tipo: "audio" as const, provedor: "evolution" as const, id: randomUUID() };
    const antes = envio.mock.calls.length;
    const criar = vi.fn<Modelo["criar"]>().mockResolvedValue({
      stop_reason: "tool_use", content: [
        { type: "tool_use", id: "tool_sintetica", name: "encaminhar_pedido",
          input: { tipo: "preparar", comando: `remarcar ${nome} de ${dia} às 15h para ${proximo} às 11h` } },
      ],
    } as Awaited<ReturnType<Modelo["criar"]>>);
    vi.stubEnv("WHATSAPP_ATENDIMENTO_IA_PAGA", "true");
    try {
      transcrever.mockResolvedValueOnce({ texto: `O ${nome} não consegue às três. Podemos oferecer onze horas no dia ${proximo} para ele?` });
      await receberMensagem(origem(tg("RECEPCAO"), null, { midia: audio }), { modelo: { criar } });
    } finally {
      vi.stubEnv("WHATSAPP_ATENDIMENTO_IA_PAGA", "false");
    }
    expect(criar).toHaveBeenCalledOnce();
    const previa = envio.mock.calls.slice(antes).find(x => x[0] === tg("RECEPCAO"))?.[1];
    expect(previa).toMatch(/15:00[\s\S]*11:00/);
    const codigo = /CONFIRMAR ([A-F0-9]{8})/.exec(previa ?? "")![1];
    expect(await horarioDe(ag.id)).toEqual(ag.inicio);
    expect(envio.mock.calls.filter(x => x[0] === c.telefone)).toHaveLength(0);
    await falar(tg("RECEPCAO"), `CONFIRMAR ${codigo}`);
    expect(envio.mock.calls.filter(x => x[0] === c.telefone)).toHaveLength(1);
    expect(await horarioDe(ag.id)).toEqual(ag.inicio);
  });

  it("marca e cancela para clientes depois de confirmação dos dados", async () => {
    const c = await db.cliente.create({ data: { nome: "Cliente da reserva nova", telefone: telefone() } });
    const previa = await falar(tg("RECEPCAO"), `marcar corte teste para Cliente da reserva nova com Igor Teste ${dia} às 17h`);
    expect(previa).toMatch(/17:00/);
    const codigo = /CONFIRMAR ([A-F0-9]{8})/.exec(previa ?? "")![1];
    expect(await db.agendamento.count({ where: { clienteId: c.id } })).toBe(0);
    expect(await falar(tg("RECEPCAO"), `CONFIRMAR ${codigo}`)).toMatch(/Marquei/);
    const a = await db.agendamento.findFirstOrThrow({ where: { clienteId: c.id } });
    const cancelar = await falar(tg("LIDER"), "cancelar o horário de Cliente da reserva nova");
    expect(cancelar).toMatch(/17:00/);
    expect(await falar(tg("LIDER"), /CONFIRMAR [A-F0-9]{8}/.exec(cancelar ?? "")![0])).toMatch(/Cancelei/);
    expect((await db.agendamento.findUniqueOrThrow({ where: { id: a.id } })).status).toBe("CANCELADO");
  });

  it("bloqueia e libera só o próprio intervalo após confirmação", async () => {
    const preview = await falar(tg("BARBEIRO"), `bloquear ${proximo} das 08h às 09h`);
    const codigo = /CONFIRMAR ([0-9A-F]{8})/.exec(preview ?? "")![1];
    expect(await db.bloqueio.count({ where: { inicio: dataHora(proximo, 8) } })).toBe(0);
    await falar(tg("BARBEIRO"), `CONFIRMAR ${codigo}`);
    expect(await db.bloqueio.count({ where: { barbeiroId: profissional, inicio: dataHora(proximo, 8), criadoPorId: barbeiro.usuarioId } })).toBe(1);
    const liberar = await falar(tg("BARBEIRO"), `liberar ${proximo} das 08h às 09h`);
    await falar(tg("BARBEIRO"), /CONFIRMAR [0-9A-F]{8}/.exec(liberar ?? "")![0]);
    expect(await db.bloqueio.count({ where: { inicio: dataHora(proximo, 8) } })).toBe(0);
  });
});
