import assert from "node:assert/strict";
import { createServer } from "node:http";
import { db } from "@/lib/db";
import { rodarChecklistDezembro } from "@/lib/checklist/dezembro-rotina";
import { registrarRetornoDezembro } from "@/lib/checklist/dezembro-retorno";
import { CAMPANHA_CHECKLIST_DEZEMBRO } from "@/lib/checklist/dezembro-regras";
import { listaPublica, marcarPublico } from "@/lib/checklist/servico";

const url = new URL(process.env.DATABASE_URL ?? "");
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.pathname, "/postgres");
assert.equal(process.env.EVOLUTION_URL, "http://127.0.0.1:3109");
assert.equal(process.env.BARBEROS_ENSAIO_DEZEMBRO, "1");
assert.equal(process.env.WHATSAPP_SOMENTE_ATENDIMENTO, "true");

const chamadas: { number: string; text: string }[] = [];
const servidor = createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/message/sendText/fixture") return res.writeHead(404).end();
  let corpo = "";
  for await (const bloco of req) corpo += bloco;
  chamadas.push(JSON.parse(corpo));
  return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ key: { id: "fixture-" + chamadas.length } }));
});

async function ensaiar() {
  await new Promise<void>(r => servidor.listen(3109, "127.0.0.1", r));
  const agora = new Date("2026-12-03T12:05:00.000Z");
  const data = new Date("2026-12-03T00:00:00.000Z");
  const tarefas = await db.checklistItem.findMany({
    where: { campanha: CAMPANHA_CHECKLIST_DEZEMBRO, data }, include: { pessoa: { include: { usuario: true } } },
    orderBy: { ordem: "asc" },
  });
  const todos = [...new Map(tarefas.map(t => [t.pessoaId, t.pessoa])).values()];
  assert.equal(todos.length, 6, "Seis pessoas com tarefas neste dia de escala");
  const verificados = todos.filter(p => p.usuario?.telefoneVerificadoEm);
  assert(verificados.length >= 5 && verificados.length <= 6);
  const [dono, outro] = verificados;
  const item = tarefas.find(t => t.pessoaId === dono.id)!;

  process.env.WHATSAPP_ENVIOS_BLOQUEADOS = "true";
  await rodarChecklistDezembro(agora);
  assert.equal(chamadas.length, 0);
  process.env.WHATSAPP_ENVIOS_BLOQUEADOS = "false";
  await rodarChecklistDezembro(new Date("2026-12-25T12:05:00.000Z"));
  assert.equal(chamadas.length, 0);

  await Promise.all([rodarChecklistDezembro(agora), rodarChecklistDezembro(agora)]);
  assert.equal(chamadas.length, verificados.length, "Uma mensagem por pessoa verificada");
  assert.deepEqual(chamadas.map(c => c.number).sort(), verificados.map(p => p.telefone).sort());
  assert(chamadas.every(c => c.text.includes("pedir ajuda") && c.text.includes("http://127.0.0.1:3000/t/")));
  await rodarChecklistDezembro(agora);
  assert.equal(chamadas.length, verificados.length);
  assert.equal(await db.checklistEnvio.count({ where: { chave: { startsWith: "dezembro-2026:", endsWith: "2026-12-03" }, ok: true } }), verificados.length);

  const relogio = Date.now;
  Date.now = () => +agora;
  try {
    const retorno = { situacao: "AJUDA", nota: "Preciso de apoio para o Reel." };
    await assert.rejects(registrarRetornoDezembro(outro.token, item.id, retorno), /Tarefa do dia/);
    assert.deepEqual(await registrarRetornoDezembro(dono.token, item.id, retorno), retorno);
    const lista = await listaPublica(dono.token);
    assert.deepEqual(lista?.itens.find(i => i.id === item.id)?.retorno, retorno);
    await marcarPublico(dono.token, item.id, true);
    assert.equal(await db.checklistItem.count({ where: { id: item.id, feito: true } }), 1);
    assert.equal(await db.checklistItem.count({ where: { id: item.id, retornoEquipe: { equals: retorno } } }), 0);
  } finally { Date.now = relogio; }
  console.log("CHECKLIST_DEZEMBRO_OK " + JSON.stringify({ destinatarios: chamadas.length, bloqueioRespeitado: true,
    natalsemenvio: true, semDuplicidade: true, notaSalva: true, acessoDeOutraPessoaRecusado: true }));
}

ensaiar().catch(e => { console.error(e.message); process.exitCode = 1; })
  .finally(async () => { await db.$disconnect(); servidor.close(); });
