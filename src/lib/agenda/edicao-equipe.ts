import type { Agendamento } from "@prisma/client";
import { db } from "@/lib/db";
import { auditar } from "@/lib/auditoria";
import { ErroNegocio, naoEncontrado } from "@/lib/erros";
import { publicar } from "@/lib/eventos";
import { exigirPermissao } from "@/lib/auth/permissoes";
import { exigirGestaoBarbeiro, type Sessao } from "@/lib/auth/sessao";
import { avisarMudanca } from "@/lib/whatsapp/avisos";
import { carregarContextoPreco, precificar, precoNoHorario, type Precificacao } from "@/lib/assinaturas/agenda";
import type { UsoDoPlano } from "@/lib/assinaturas/regras";
import { descricaoServico } from "@/lib/comandas/regras";
import { validarCadeira } from "./cadeiras";
import { conferirSemReservaAdicional } from "./reservas-adicionais";
import { conferirAntecipadoParaRemarcar } from "./antecipado-grupo";
import { validarHorarioCliente } from "./cliente-conflitos";
import { erroDuracao } from "./encaixes-regras";
import { travarClienteAgenda } from "./cliente-identidade";
import { configuracao, servicoDoBarbeiro } from "./carregar";
import { duracaoDoServico } from "./cotacao";
import { carregarAgendaNatal } from "./natal-2026";
import { dataLocal } from "./tempo";
import { travarBarbeiro, validarEncaixe } from "./agendamentos";
import { revalidarCoberturaEquipe } from "./cobertura-equipe";
import { corrigirClienteNoCaixa } from "./corrigir-cliente-caixa";
import { comandaParaEditarAgenda, conferirTrocaDeCliente } from "./edicao-equipe-comanda";
import type { AlteracaoAgendamento } from "./agendamentos-tipos";
import { conferirHorarioEsperado, conflitoHorario, ehConflitoNoBanco, type OpcoesAlteracaoAgenda } from "./conflitos-agendamento";

const MIN = 60_000;

function dadosDoPreco(preco: Precificacao) {
  return { precoCentavos: preco.precoCentavos, assinaturaId: preco.assinaturaId, agendaEspecial: preco.agendaEspecial ?? false };
}

function resumo(ag: Agendamento) {
  const { inicio, fim, barbeiroId, cadeiraId, servicoId, clienteId, precoCentavos } = ag;
  return { inicio: inicio.toISOString(), fim: fim.toISOString(), barbeiroId, cadeiraId, servicoId, clienteId, precoCentavos };
}

export async function alterarAgendamento(id: string, mud: AlteracaoAgendamento, ator: Sessao, opcoes: OpcoesAlteracaoAgenda = {}) {
  const cfg = await configuracao();
  const atual = await db.agendamento.findUnique({ where: { id } });
  if (!atual) throw naoEncontrado("Agendamento");
  conferirHorarioEsperado(atual, opcoes.esperado);
  exigirGestaoBarbeiro(ator, atual.barbeiroId);
  if (atual.adicionalDeId && atual.origem === "SITE") throw new ErroNegocio("Altere os serviços agendados juntos pelo horário principal.", 422, "alteracao_multiplos");

  const barbeiroId = mud.barbeiroId ?? atual.barbeiroId;
  if (barbeiroId !== atual.barbeiroId) exigirGestaoBarbeiro(ator, barbeiroId);
  const clienteId = mud.clienteId ?? atual.clienteId;
  const clientes = [...new Set([atual.clienteId, clienteId])].sort();
  const trocaCliente = clienteId !== atual.clienteId;
  const servicoId = mud.servicoId ?? atual.servicoId;
  const trocaServico = servicoId !== atual.servicoId;
  const trocaBarbeiro = barbeiroId !== atual.barbeiroId;
  const inicio = +(mud.inicio ?? atual.inicio);
  const outrosAjustes = trocaServico || trocaBarbeiro || inicio !== +atual.inicio ||
    (mud.fim !== undefined && +mud.fim !== +atual.fim) ||
    (mud.cadeiraId !== undefined && mud.cadeiraId !== atual.cadeiraId);
  if (atual.status !== "CANCELADO" && mud.clienteId === atual.clienteId && !outrosAjustes) return atual;
  if (atual.status === "CANCELADO" || (atual.status === "CONCLUIDO" && (!trocaCliente || outrosAjustes))) {
    throw new ErroNegocio("Atendimento concluído ou cancelado não pode ter horário alterado.");
  }

  try {
    const { ag, comandaId, barbeiroIds } = await db.$transaction(async tx => {
      for (const id of clientes) await travarClienteAgenda(tx, id);
      for (const b of [...new Set([atual.barbeiroId, barbeiroId])].sort()) await travarBarbeiro(tx, b);
      for (const id of clientes) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`cliente:${id}`}))`;
      const vigente = await tx.agendamento.findUniqueOrThrow({ where: { id } });
      if (+vigente.atualizadoEm !== +atual.atualizadoEm || vigente.clienteId !== atual.clienteId ||
          vigente.barbeiroId !== atual.barbeiroId || vigente.status !== atual.status ||
          +vigente.inicio !== +atual.inicio || +vigente.fim !== +atual.fim) throw conflitoHorario();
      conferirHorarioEsperado(vigente, opcoes.esperado);
      if (trocaCliente && !vigente.adicionalDeId) {
        const corrigido = await corrigirClienteNoCaixa(tx, vigente, { cfg, ator, clienteId, motivo: mud.motivo, outrosAjustes });
        if (corrigido) return corrigido;
      }
      if (vigente.status === "CONCLUIDO") throw new ErroNegocio("Horário concluído sem lançamento de caixa vinculado.", 409, "sem_comanda");
      await conferirSemReservaAdicional(tx, id, vigente.ocupaAgenda);

      const filhos = await tx.agendamento.findMany({
        where: { adicionalDeId: id, status: { not: "CANCELADO" } }, orderBy: [{ inicio: "asc" }, { id: "asc" }],
      });
      const juntos = filhos.filter(a => a.origem === "SITE");
      if (juntos.length && (opcoes.esperado || trocaServico || juntos.some(a => a.clienteId !== atual.clienteId || a.barbeiroId !== atual.barbeiroId))) {
        throw new ErroNegocio("Confira os serviços desse grupo antes de editar o serviço principal.", 409, "alteracao_multiplos");
      }
      if (trocaCliente && (vigente.adicionalDeId || filhos.length !== juntos.length)) {
        throw new ErroNegocio("Revise os serviços lançados na comanda antes de trocar o cliente do atendimento.", 409, "adicional_na_comanda");
      }
      const ids = [id, ...juntos.map(a => a.id)];
      if (trocaCliente) await conferirTrocaDeCliente(tx, ids);
      if (trocaServico || opcoes.esperado) await conferirAntecipadoParaRemarcar(tx, vigente.adicionalDeId ?? id);

      const destino = await tx.barbeiro.findUniqueOrThrow({ where: { id: barbeiroId } });
      if (!destino.ativo) throw new ErroNegocio("O barbeiro está inativo.");
      const cadeiraId = mud.cadeiraId !== undefined ? mud.cadeiraId : trocaBarbeiro ? destino.cadeiraId : atual.cadeiraId;
      const sb = await servicoDoBarbeiro(barbeiroId, servicoId, tx);
      if (!sb) throw new ErroNegocio("O barbeiro escolhido não faz esse serviço.");
      const precoServico = trocaServico && !trocaCliente ? await precificar({
        clienteId, servicoId, barbeiroId, inicio, precoBase: sb.precoCentavos,
        fuso: cfg.fuso, forcarAvulso: true, ignorarAgendamentoId: id, c: tx,
      }) : null;
      const anterior = +vigente.fim - +vigente.inicio;
      const duracao = precoServico ? duracaoDoServico(sb, precoServico.assinaturaId) * MIN
        : trocaServico ? sb.duracaoMin * MIN : anterior;
      const fim = mud.fim ? +mud.fim : inicio + duracao;
      if (fim <= inicio) throw new ErroNegocio("O fim precisa ser depois do início.");
      const erro = erroDuracao((fim - inicio) / MIN, sb.minimoDuracaoMin);
      if (erro) throw new ErroNegocio(erro);
      if (fim - inicio !== anterior) await exigirPermissao(ator, "duracao");
      const deslocamento = inicio - +vigente.inicio;
      if (juntos.some(a => +a.inicio + deslocamento < inicio || +a.fim + deslocamento > fim)) {
        throw new ErroNegocio("A duração precisa comportar todos os serviços agendados juntos.");
      }
      await validarHorarioCliente(tx, clienteId, { inicio, fim }, ids);
      await validarEncaixe(tx, barbeiroId, { inicio, fim }, {
        fuso: cfg.fuso, intervaloEntreClientes: cfg.intervaloEntreClientes, ignorarAgendamentoIds: ids,
      });
      await validarCadeira(tx, cadeiraId, { inicio, fim }, id, cfg.intervaloEntreClientes);
      if (opcoes.esperado && (deslocamento || trocaBarbeiro) && !trocaServico) {
        await revalidarCoberturaEquipe(tx, vigente, { barbeiroId, inicio, fuso: cfg.fuso });
      }

      const comandaId = trocaCliente || trocaServico || trocaBarbeiro
        ? await comandaParaEditarAgenda(tx, ids, atual.clienteId) : null;
      // Reprecifica somente as condições ligadas ao novo titular. Para o mesmo cliente, o combinado acompanha a reserva.
      const contexto = trocaCliente ? await carregarContextoPreco(clienteId, ids, tx) : null;
      const natal = trocaCliente ? await carregarAgendaNatal(cfg, barbeiroId, dataLocal(inicio, cfg.fuso), cfg.fuso, ids, tx) : null;
      const usosExtras: UsoDoPlano[] = [];
      let ag = vigente;
      for (const item of [vigente, ...juntos]) {
        const principal = item.id === id;
        const servico = principal ? sb : trocaCliente || trocaBarbeiro ? await servicoDoBarbeiro(barbeiroId, item.servicoId, tx) : null;
        if (!principal && (trocaCliente || trocaBarbeiro) && !servico) throw new ErroNegocio("O barbeiro escolhido não faz todos os serviços.");
        const inicioItem = +item.inicio + deslocamento;
        let preco = principal ? precoServico : null;
        if (trocaCliente && servico) {
          try {
            preco = precoNoHorario(contexto, {
              servicoId: servico.servico.id, barbeiroId, inicio: inicioItem, precoBase: servico.precoCentavos,
              fuso: cfg.fuso, natal, usosExtras,
            });
          } catch (e) {
            if (!(e instanceof ErroNegocio) || e.codigo !== "regra_plano") throw e;
            preco = precoNoHorario(contexto, {
              servicoId: servico.servico.id, barbeiroId, inicio: inicioItem, precoBase: servico.precoCentavos,
              fuso: cfg.fuso, natal, usosExtras, forcarAvulso: true,
            });
          }
          if (preco.assinaturaId) usosExtras.push({ id: item.id, inicio: inicioItem, servicoId: servico.servico.id, futuro: inicioItem > Date.now() });
        }
        const novo = await tx.agendamento.update({ where: { id: item.id }, data: {
          clienteId, barbeiroId, inicio: new Date(inicioItem), fim: new Date(principal ? fim : +item.fim + deslocamento),
          ...(principal ? { cadeiraId, servicoId } : {}),
          ...(preco ? dadosDoPreco(preco) : {}),
        } });
        if (principal) ag = novo;
        if (comandaId && servico) {
          await tx.itemComanda.updateMany({ where: { comandaId, agendamentoId: item.id }, data: {
            barbeiroId, precoUnitCentavos: novo.precoCentavos, descricao: descricaoServico(servico.servico.nome, destino.nome, !!novo.assinaturaId),
          } });
        }
      }
      if (comandaId && trocaCliente) await tx.comanda.update({ where: { id: comandaId }, data: { clienteId } });
      await auditar(tx, ator.usuarioId, "alterar", "agendamento", id, { de: resumo(vigente), para: resumo(ag), motivo: mud.motivo ?? null });
      await opcoes.aoSalvar?.(tx, ag);
      return { ag, comandaId, barbeiroIds: [...new Set([atual.barbeiroId, ag.barbeiroId])] };
    });
    publicar({
      tipo: "agenda", barbeiroIds,
      datas: [...new Set([dataLocal(atual.inicio, cfg.fuso), dataLocal(ag.inicio, cfg.fuso)])],
    });
    if (comandaId) publicar({ tipo: "comanda", comandaId });
    if (!opcoes.semAviso && !trocaCliente) {
      if (+ag.inicio !== +atual.inicio) void avisarMudanca(ag.id, "remarcado", ag.clienteId);
      else if (trocaBarbeiro) void avisarMudanca(ag.id, "transferido", ag.clienteId);
    }
    return ag;
  } catch (e) {
    if (ehConflitoNoBanco(e) || (e instanceof Error && e.message.includes("agendamentos_cadeira_sem_sobreposicao"))) throw conflitoHorario();
    throw e;
  }
}
