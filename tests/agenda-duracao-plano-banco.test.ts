import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { auditarMudanca } from "@/lib/auditoria";
import { GET } from "@/app/api/cliente/disponibilidade/route";
import { criarAgendamento } from "@/lib/agenda/agendamentos";
import { horariosDisponiveis } from "@/lib/agenda/consultas";
import { agendarPeloCliente, remarcarPeloCliente } from "@/lib/agenda/cliente";
import { dataLocal, diaSemana, instanteLocal, somarDias } from "@/lib/agenda/tempo";

const sessaoCliente = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/sessao", async original => ({
  ...await original<typeof import("@/lib/auth/sessao")>(),
  exigirCliente: sessaoCliente,
}));
vi.mock("@/lib/notificacoes/novo-agendamento", () => ({ notificarNovoAgendamento: vi.fn() }));

const habilitado = process.env.TESTE_DURACAO_PLANO_LOCAL === "1";
if (habilitado) {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (url.hostname !== "127.0.0.1" || url.pathname !== "/barberos_teste_duracao") {
    throw new Error("Use o banco descartável desta prova.");
  }
}

describe.skipIf(!habilitado)("agenda com duração de corte por modalidade", () => {
  afterAll(() => db.$disconnect());

  it("oferece e grava 30 min pelo plano, 40 min no avulso e revalida ao remarcar", async () => {
    const tag = randomUUID();
    const fuso = "America/Sao_Paulo";
    const data = somarDias(dataLocal(Date.now(), fuso), 4);
    const hora = (min: number) => new Date(instanteLocal(data, min, fuso));
    const corte = await db.servico.create({ data: { nome: "Corte de cabelo", duracaoMin: 40, precoCentavos: 5000 } });
    const profissional = await db.barbeiro.create({ data: {
      nome: "Profissional teste",
      usuario: { create: { nome: "Profissional teste", telefone: `p-${tag}`, papel: "BARBEIRO" } },
      expediente: { create: { diaSemana: diaSemana(data), inicioMin: 540, fimMin: 710 } },
      servicos: { create: { servicoId: corte.id, duracaoMin: 40 } },
    } });
    const [{ existe }] = await db.$queryRaw<{ existe: boolean }[]>`
      SELECT EXISTS (SELECT FROM information_schema.columns WHERE table_name = 'barbeiro_servicos' AND column_name = 'duracaoPlanoMin') AS existe
    `;
    if (existe) await db.$executeRaw`UPDATE barbeiro_servicos SET "duracaoPlanoMin" = 30
      WHERE "barbeiroId" = ${profissional.id} AND "servicoId" = ${corte.id}`;
    const cliente = (nome: string) => db.cliente.create({ data: {
      nome, telefone: `${nome}-${tag}`,
      usuario: { create: { nome, telefone: `${nome}-${tag}`, papel: "CLIENTE" } },
    }, include: { usuario: true } });
    const assinante = await cliente("Assinante teste");
    const avulso = await cliente("Avulso teste");
    const plano = await db.plano.create({ data: { nome: "Plano teste", precoCentavos: 9900,
      maxAgendamentosAbertos: 2, servicos: { create: { servicoId: corte.id } } } });
    const assinatura = await db.assinatura.create({ data: {
      clienteId: assinante.id, planoId: plano.id, status: "ATIVA", origem: "SITE",
      formaPagamento: "PIX", precoCentavos: 9900, cicloInicio: new Date(),
    } });
    const consultar = (clienteId: string) => horariosDisponiveis({
      data, servicoId: corte.id, barbeiroId: profissional.id, paraCliente: false, clienteId,
    });
    const [peloPlano] = await consultar(assinante.id);
    const [foraDoPlano] = await consultar(avulso.id);
    expect(peloPlano.duracaoMin).toBe(30);
    expect(foraDoPlano.duracaoMin).toBe(40);
    expect(peloPlano.horarios).toContain(hora(675).toISOString());
    expect(foraDoPlano.horarios).not.toContain(hora(675).toISOString());

    const consultarApp = async (cliente: typeof assinante) => {
      sessaoCliente.mockResolvedValue({ clienteId: cliente.id, usuarioId: cliente.usuario!.id, sessaoVersao: cliente.usuario!.sessaoVersao });
      const q = new URLSearchParams({ data, servicoId: corte.id, barbeiroId: profissional.id });
      const r = await GET(new Request(`http://localhost/api/cliente/disponibilidade?${q}`));
      expect(r.status).toBe(200);
      const [disp] = await r.json();
      return disp;
    };
    const isos = (minutos: number[]) => minutos.map(minuto => hora(minuto).toISOString());
    expect(await consultarApp(assinante)).toMatchObject({ duracaoMin: 30, horarios: isos([540, 570, 600, 630, 660]) });
    expect(await consultarApp(avulso)).toMatchObject({ duracaoMin: 40, horarios: isos([540, 580, 620, 660]) });

    const gestor = await db.usuario.create({ data: { nome: "Gestão teste", telefone: `g-${tag}`, papel: "DONO" } });
    const sessao = { usuarioId: gestor.id, nome: gestor.nome, papel: "DONO" as const, barbeiroId: null, clienteId: null };
    const reservar = (clienteId: string, min: number, duracaoEsperadaMin: number) => criarAgendamento({
      cliente: { id: clienteId }, barbeiroId: profissional.id, servicoId: corte.id,
      inicio: hora(min), origem: "RECEPCAO", duracaoEsperadaMin,
    }, sessao);
    await expect(reservar(avulso.id, 540, 30)).rejects.toMatchObject({ codigo: "duracao_alterada" });
    expect(await reservar(avulso.id, 540, 40)).toMatchObject({ fim: hora(580), assinaturaId: null });
    const marcado = await reservar(assinante.id, 600, 30);
    expect(marcado).toMatchObject({ fim: hora(630), assinaturaId: assinatura.id });
    expect(await remarcarPeloCliente(assinante.id, marcado.id, hora(675), profissional.id, false, 0, undefined, 30))
      .toMatchObject({ fim: hora(705), assinaturaId: assinatura.id });
    expect(await agendarPeloCliente({
      clienteId: assinante.id, nome: assinante.nome, telefone: assinante.telefone, origem: "BOT",
      barbeiroId: profissional.id, servicoId: corte.id, inicio: hora(600), duracaoEsperadaMin: 30,
    })).toMatchObject({ fim: hora(630), assinaturaId: assinatura.id, origem: "BOT" });

    expect(await consultarApp(avulso)).toMatchObject({ duracaoMin: 40, horarios: isos([630]) });
    const reservarApp = (duracaoEsperadaMin: number) => agendarPeloCliente({
      clienteId: avulso.id, usuarioId: avulso.usuario!.id, sessaoVersao: avulso.usuario!.sessaoVersao, canalApp: true,
      nome: avulso.nome, telefone: avulso.telefone, origem: "SITE",
      barbeiroId: profissional.id, servicoId: corte.id, inicio: hora(630), duracaoEsperadaMin,
    });
    await expect(reservarApp(30)).rejects.toMatchObject({ codigo: "duracao_alterada" });
    expect(await reservarApp(40)).toMatchObject({ fim: hora(670), assinaturaId: null, origem: "SITE" });
  });

  it("confere a matriz dos cinco profissionais e preserva a agenda ao ajustar a duração", async () => {
    const tag = randomUUID();
    const fuso = "America/Sao_Paulo";
    const hoje = dataLocal(Date.now(), fuso);
    const data = somarDias(hoje, 4);
    const hora = (min: number, dia = data) => new Date(instanteLocal(dia, min, fuso));
    const corte = await db.servico.create({ data: { nome: "Corte de cabelo", duracaoMin: 40, precoCentavos: 5000 } });
    const matriz = [
      { nome: "Ygor", avulsoConfigurado: 40, planoConfigurado: 30, plano: 30, avulso: 40 },
      { nome: "Fauli", avulsoConfigurado: 30, planoConfigurado: null, plano: 30, avulso: 30 },
      { nome: "Jaison", avulsoConfigurado: 30, planoConfigurado: null, plano: 40, avulso: 40 },
      { nome: "Otávio", avulsoConfigurado: null, planoConfigurado: null, plano: 40, avulso: 40 },
      { nome: "Tainan", avulsoConfigurado: null, planoConfigurado: null, plano: 40, avulso: 40 },
    ];
    const profissionais = await Promise.all(matriz.map(async (caso) => ({ ...caso, ...await db.barbeiro.create({
      data: {
        nome: caso.nome,
        usuario: { create: { nome: caso.nome, telefone: caso.nome + tag, papel: "BARBEIRO" } },
        expediente: { create: { diaSemana: diaSemana(data), inicioMin: 540, fimMin: 720 } },
        servicos: { create: { servicoId: corte.id, duracaoMin: caso.avulsoConfigurado, duracaoPlanoMin: caso.planoConfigurado } },
      },
    }) })));
    const jaison = profissionais.find(p => p.nome === "Jaison")!;
    const novoCliente = (nome: string) => db.cliente.create({ data: {
      nome, telefone: nome + tag, usuario: { create: { nome, telefone: nome + tag, papel: "CLIENTE" } },
    }, include: { usuario: true } });
    const assinante = await novoCliente("Assinante matriz");
    const avulso = await novoCliente("Avulso matriz");
    const antigoCliente = await novoCliente("Cliente com agenda anterior");
    const dono = await db.usuario.create({ data: { nome: "Gestor matriz", telefone: "dono-" + tag, papel: "DONO" } });
    const plano = await db.plano.create({ data: { nome: "Plano matriz", precoCentavos: 9900,
      servicos: { create: { servicoId: corte.id } } } });
    await db.assinatura.create({ data: { clienteId: assinante.id, planoId: plano.id, status: "ATIVA", origem: "SITE",
      formaPagamento: "PIX", precoCentavos: 9900, cicloInicio: new Date() } });

    const baseHistorico = { barbeiroId: jaison.id, clienteId: antigoCliente.id, servicoId: corte.id,
      origem: "RECEPCAO" as const, precoCentavos: 5000 };
    const ontem = somarDias(hoje, -1);
    const passado = await db.agendamento.create({ data: { ...baseHistorico, status: "CONCLUIDO", inicio: hora(540, ontem), fim: hora(570, ontem) } });
    const futuro = await db.agendamento.create({ data: { ...baseHistorico, status: "MARCADO", inicio: hora(540), fim: hora(570) } });
    const where = { barbeiroId: jaison.id, servicoId: corte.id };
    const entidadeId = jaison.id + ":" + corte.id;
    await db.$transaction(async tx => {
      const anterior = await tx.barbeiroServico.findUniqueOrThrow({ where: { barbeiroId_servicoId: where } });
      const novos = { duracaoMin: 40 };
      const ajuste = await tx.barbeiroServico.updateMany({ where: { ...where, duracaoMin: 30, duracaoPlanoMin: null }, data: novos });
      expect(ajuste.count).toBe(1);
      await auditarMudanca(tx, dono.id, "alterar_duracao", "barbeiro_servico", entidadeId, anterior, novos);
    });
    const auditoria = await db.auditoria.findMany({ where: { usuarioId: dono.id, entidadeId } });
    expect(auditoria).toMatchObject([{ dados: { antes: { duracaoMin: 30 }, depois: { duracaoMin: 40 } } }]);
    expect(await db.agendamento.findUnique({ where: { id: passado.id } })).toEqual(passado);
    expect(await db.agendamento.findUnique({ where: { id: futuro.id } })).toEqual(futuro);

    const consultar = async (cliente: typeof assinante, modo: "plano" | "avulso") => {
      sessaoCliente.mockResolvedValue({ clienteId: cliente.id, usuarioId: cliente.usuario!.id, sessaoVersao: cliente.usuario!.sessaoVersao });
      const q = new URLSearchParams({ data, servicoId: corte.id });
      const r = await GET(new Request("http://localhost/api/cliente/disponibilidade?" + q));
      expect(r.status).toBe(200);
      const opcoes = await r.json();
      expect(opcoes).toHaveLength(5);
      for (const p of profissionais) {
        const duracao = p[modo];
        const minutos = p.id === jaison.id ? [570, 610, 650] : duracao === 30 ? [540, 570, 600, 630, 660, 690] : [540, 580, 620, 660];
        expect(opcoes.find((item: { barbeiroId: string }) => item.barbeiroId === p.id)).toMatchObject({
          duracaoMin: duracao, horarios: minutos.map(min => hora(min).toISOString()),
        });
      }
    };
    await consultar(assinante, "plano");
    await consultar(avulso, "avulso");

    const reservar = (cliente: typeof assinante, minuto: number) => agendarPeloCliente({
      clienteId: cliente.id, usuarioId: cliente.usuario!.id, sessaoVersao: cliente.usuario!.sessaoVersao,
      canalApp: true, nome: cliente.nome, telefone: cliente.telefone, origem: "SITE",
      barbeiroId: jaison.id, servicoId: corte.id, inicio: hora(minuto), duracaoEsperadaMin: 40,
    });
    await expect(reservar(avulso, 560)).rejects.toMatchObject({ codigo: "conflito_horario" });
    const simultaneas = await Promise.allSettled([reservar(assinante, 570), reservar(avulso, 570)]);
    expect(simultaneas).toContainEqual({ status: "fulfilled", value: expect.objectContaining({ fim: hora(610) }) });
    expect(simultaneas).toContainEqual({ status: "rejected", reason: expect.objectContaining({ codigo: "conflito_horario" }) });
    expect(await db.agendamento.count({ where: { ...where, inicio: hora(570) } })).toBe(1);
    expect(await db.agendamento.findUnique({ where: { id: futuro.id } })).toEqual(futuro);
  });
});
