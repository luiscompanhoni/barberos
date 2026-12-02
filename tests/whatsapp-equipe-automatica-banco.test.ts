import { randomInt } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { salvarAcesso } from "@/lib/auth/equipe";
import { solicitarCodigo, verificarCodigo } from "@/lib/auth/otp";
import type { Sessao } from "@/lib/auth/token";
import { identidadeWhatsAppEquipe, reconhecerEquipeWhatsApp, salvarAcessoWhatsAppEquipe } from "@/lib/whatsapp/equipe/acessos";
import { identificarEntradaEquipe } from "@/lib/whatsapp/equipe/entrada";

const habilitado = process.env.TESTE_WHATSAPP_EQUIPE_LOCAL === "1";
if (habilitado) {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (url.hostname !== "127.0.0.1" || !url.pathname.includes("teste")) throw new Error("Use um banco descartável de testes.");
}

const telefone = () => "55479" + randomInt(10000000, 99999999);
let dono: Sessao;
async function provarCelular(numero: string) {
  const codigo = await solicitarCodigo(numero, "cliente");
  expect(codigo).toMatch(/^\d{6}$/);
  await verificarCodigo(numero, codigo!, "cliente");
}

describe.skipIf(!habilitado)("vínculo automático de WhatsApp com o cadastro da equipe", () => {
  beforeAll(async () => {
    vi.stubEnv("AMBIENTE", "homologacao");
    vi.stubEnv("OTP_PROVIDER", "console");
    vi.stubEnv("BARBEROS_QUARENTENA_RESTAURACAO", "false");
    const d = await db.usuario.create({ data: { nome: "Dona do teste automático", telefone: telefone(), papel: "DONO", telefoneVerificadoEm: new Date() } });
    dono = { usuarioId: d.id, nome: d.nome, papel: d.papel, barbeiroId: null, clienteId: null, sessaoVersao: 0 };
  });
  afterAll(async () => { vi.unstubAllEnvs(); await db.$disconnect(); });

  it("faz o novo barbeiro entrar automaticamente somente após o código", async () => {
    const numero = telefone();
    const { id } = await salvarAcesso(dono, null, { nome: "Barbeiro novo", telefone: numero, papel: "BARBEIRO", atende: true });
    expect(await reconhecerEquipeWhatsApp(numero)).toBeNull();
    expect(await db.acessoWhatsAppEquipe.findUnique({ where: { usuarioId: id } })).toBeNull();

    await provarCelular(numero);
    const acesso = await identidadeWhatsAppEquipe(numero);
    expect(acesso).toMatchObject({ perfil: "BARBEIRO", sessao: { usuarioId: id } });
    expect(acesso?.sessao?.barbeiroId).toBeTruthy();
    const auditados = await db.auditoria.findMany({ where: { usuarioId: id, acao: { in: ["equipe_confirmar_celular", "sincronizar_whatsapp_equipe"] } } });
    expect(auditados).toHaveLength(2);
  });

  it("reflete nome e função do cadastro e invalida a confirmação da função anterior", async () => {
    const numero = telefone();
    const u = await db.usuario.create({ data: { nome: "Gerente antigo", telefone: numero, papel: "GERENTE", telefoneVerificadoEm: new Date() } });
    const antes = await reconhecerEquipeWhatsApp(numero);
    expect(antes).toMatchObject({ perfil: "GERENTE" });
    await salvarAcesso(dono, u.id, { nome: "Líder atual", papel: "LIDER" });
    const depois = await identidadeWhatsAppEquipe(numero);
    expect(depois).toMatchObject({ nome: "Líder atual", perfil: "LIDER" });
    expect(depois?.revisao).toBeGreaterThan(antes!.revisao);
    await salvarAcesso(dono, u.id, { ativo: false });
    expect(await reconhecerEquipeWhatsApp(numero)).toBeNull();
  });

  it("bloqueia o número antigo e exige nova confirmação após trocar o telefone", async () => {
    const anterior = telefone();
    const novo = telefone();
    const u = await db.usuario.create({ data: { nome: "Recepção com celular novo", telefone: anterior, papel: "RECEPCAO", telefoneVerificadoEm: new Date() } });
    const a = await reconhecerEquipeWhatsApp(anterior);
    expect(a).toBeTruthy();
    await salvarAcesso(dono, u.id, { telefone: novo });
    expect(await reconhecerEquipeWhatsApp(anterior)).toBeNull();
    expect(await reconhecerEquipeWhatsApp(novo)).toBeNull();
    await provarCelular(novo);
    const depois = await identidadeWhatsAppEquipe(novo);
    expect(depois).toMatchObject({ acessoId: a!.acessoId, perfil: "RECEPCAO" });
    expect(depois?.revisao).toBeGreaterThan(a!.revisao);
    expect(await reconhecerEquipeWhatsApp(anterior)).toBeNull();
  });

  it("preserva desligamento manual mesmo após outro login com código", async () => {
    const numero = telefone();
    const u = await db.usuario.create({ data: { nome: "Acesso suspenso", telefone: numero, papel: "GERENTE", telefoneVerificadoEm: new Date() } });
    expect(await reconhecerEquipeWhatsApp(numero)).toBeTruthy();
    await salvarAcessoWhatsAppEquipe(dono, { tipo: "usuario", id: u.id }, false);
    await provarCelular(numero);
    expect(await reconhecerEquipeWhatsApp(numero)).toBeNull();
    const a = await db.acessoWhatsAppEquipe.findUniqueOrThrow({ where: { usuarioId: u.id } });
    expect(a.ativo).toBe(false);
  });

  it("nunca concede acesso a cliente, evento não autenticado ou telefone ambíguo", async () => {
    const cliente = telefone();
    await db.usuario.create({ data: { nome: "Cliente verificado", telefone: cliente, papel: "CLIENTE", telefoneVerificadoEm: new Date() } });
    expect(await reconhecerEquipeWhatsApp(cliente)).toBeNull();
    const numero = "554799" + randomInt(1000000, 9999999);
    await db.usuario.create({ data: { nome: "Equipe comprovada", telefone: numero, papel: "LIDER", telefoneVerificadoEm: new Date() } });
    expect(identificarEntradaEquipe({ telefone: numero, waId: numero, wamid: "simulado", texto: "agenda" }, false)).toBeNull();
    await db.usuario.create({ data: { nome: "Formato antigo conflita", telefone: numero.slice(0, 4) + numero.slice(5), papel: "RECEPCAO" } });
    expect(await reconhecerEquipeWhatsApp(numero)).toBeNull();
  });

  it("cria um único acesso e um evento de auditoria em mensagens concorrentes", async () => {
    const numero = telefone();
    const u = await db.usuario.create({ data: { nome: "Equipe concorrente", telefone: numero, papel: "RECEPCAO", telefoneVerificadoEm: new Date() } });
    const r = await Promise.all(Array.from({ length: 3 }, () => reconhecerEquipeWhatsApp(numero)));
    expect(r.every(a => a?.perfil === "RECEPCAO" && a.acessoId === r[0]?.acessoId)).toBe(true);
    expect(await db.auditoria.count({ where: { usuarioId: u.id, acao: "sincronizar_whatsapp_equipe" } })).toBe(1);
  });
});
