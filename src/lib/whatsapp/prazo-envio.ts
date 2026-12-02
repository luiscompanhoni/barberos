import { AsyncLocalStorage } from "node:async_hooks";

export const ERRO_PRAZO_ENVIO = "Prazo de envio encerrado.";
const prazoDeEnvio = new AsyncLocalStorage<number>();

export function comPrazoDeEnvio<T>(prazo: number, enviar: () => Promise<T>) {
  return prazoDeEnvio.run(prazo, enviar);
}

export function exigirPrazoDeEnvio() {
  const prazo = prazoDeEnvio.getStore();
  if (prazo !== undefined && Date.now() >= prazo) throw new Error(ERRO_PRAZO_ENVIO);
}
