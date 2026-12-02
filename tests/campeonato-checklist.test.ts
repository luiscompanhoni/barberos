import { describe, expect, it } from "vitest";
import { classificarChecklist } from "../src/lib/campeonato/checklist";

const dono = { id: "dono-participante", nome: "Ygor", usuarioId: "dono" };
const colega = { id: "colega-participante", nome: "Otávio", usuarioId: "colega" };
const terceira = { id: "terceira-participante", nome: "Tainan", usuarioId: "terceira" };

function tarefa(participanteId: string, autor: string | null, horario: string | null = "18:00", feitoEm = "2026-12-01T20:00:00Z") {
  const avaliadoEm = new Date("2026-12-02T13:00:00Z");
  return {
    participanteId,
    data: "2026-12-01",
    horario,
    feitoEm: new Date(feitoEm),
    avaliacao: "VALIDADO" as const,
    avaliadoEm,
    motivoExclusao: null as string | null,
    auditoria: autor ? [{ usuarioId: autor, acao: "checklist_validado", criadoEm: new Date("2026-12-02T12:59:59Z") }] : [],
  };
}

describe("apuração do checklist do campeonato", () => {
  it("exige revisor independente para o dono e o próprio dono para os demais", () => {
    const itens = [
      tarefa(dono.id, dono.usuarioId),
      tarefa(dono.id, "revisora"),
      tarefa(colega.id, "revisora"),
      tarefa(colega.id, dono.usuarioId),
      tarefa(colega.id, null),
    ];
    const resultado = classificarChecklist([dono, colega], itens, dono.usuarioId, "revisora");

    expect(resultado).toEqual([
      { id: dono.id, nome: "Ygor", atribuidas: 2, validadasNoPrazo: 1, devolucoes: 0, taxa: 0.5, posicao: 1 },
      { id: colega.id, nome: "Otávio", atribuidas: 3, validadasNoPrazo: 1, devolucoes: 0, taxa: 1 / 3, posicao: 2 },
    ]);
    expect(classificarChecklist([dono, colega], [tarefa(dono.id, colega.usuarioId)], dono.usuarioId, colega.usuarioId)[0].validadasNoPrazo).toBe(0);
  });

  it("atribui a validação ao carimbo gravado no item mesmo quando a auditoria ordena as transações de outro jeito", () => {
    const atual = tarefa(dono.id, "revisora");
    const itens = [{
      ...atual,
      auditoria: [
        { usuarioId: "revisora", acao: "checklist_validado", criadoEm: new Date("2026-12-02T12:57:00Z"), avaliadoEm: atual.avaliadoEm.toISOString() },
        { usuarioId: dono.usuarioId, acao: "checklist_validado", criadoEm: new Date("2026-12-02T12:58:00Z"), avaliadoEm: "2026-12-02T12:59:00.000Z" },
      ],
    }];
    expect(classificarChecklist([dono], itens, dono.usuarioId, "revisora")[0].validadasNoPrazo).toBe(1);
  });

  it("exclui tarefas inaplicáveis e valida a conclusão em função do horário local", () => {
    const itens = [
      tarefa(colega.id, dono.usuarioId, "18:00", "2026-12-01T21:00:00Z"),
      tarefa(colega.id, dono.usuarioId, "18:00", "2026-12-01T21:01:00Z"),
      tarefa(colega.id, dono.usuarioId, null, "2026-12-02T02:59:59Z"),
      tarefa(colega.id, dono.usuarioId, null, "2026-12-02T03:00:00Z"),
      { ...tarefa(colega.id, dono.usuarioId), motivoExclusao: "Folga autorizada" },
      { ...tarefa(terceira.id, dono.usuarioId), motivoExclusao: "Equipamento indisponível" },
    ];

    expect(classificarChecklist([colega, terceira], itens, dono.usuarioId, null)).toEqual([
      { id: colega.id, nome: "Otávio", atribuidas: 4, validadasNoPrazo: 2, devolucoes: 0, taxa: 0.5, posicao: 1 },
      { id: terceira.id, nome: "Tainan", atribuidas: 0, validadasNoPrazo: 0, devolucoes: 0, taxa: null, posicao: null },
    ]);
  });

  it("usa o histórico de devoluções válidas para desempatar", () => {
    const refeita = tarefa(colega.id, dono.usuarioId);
    refeita.auditoria.unshift({ usuarioId: dono.usuarioId, acao: "checklist_re", criadoEm: new Date("2026-12-01T18:00:00Z") });
    const itens = [refeita, tarefa(terceira.id, dono.usuarioId), tarefa(dono.id, "revisora")];

    const resultado = classificarChecklist([dono, colega, terceira], itens, dono.usuarioId, "revisora");
    expect(resultado.map(({ id, devolucoes, posicao }) => [id, devolucoes, posicao])).toEqual([
      [terceira.id, 0, 1], [dono.id, 0, 1], [colega.id, 1, 3],
    ]);
  });
});
