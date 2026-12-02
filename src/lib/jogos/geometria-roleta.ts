import type { FatiaRoleta } from "./tipos";

export function setoresDaRoda(fatias: FatiaRoleta[], largurasIguais = false) {
  const pesos = fatias.map(f => largurasIguais ? 1 : (f.peso ?? 1));
  const total = pesos.reduce((soma, peso) => soma + peso, 0);
  let acumulado = 0;
  return pesos.map(peso => {
    const inicio = acumulado / total * 360;
    acumulado += peso;
    return { inicio, fim: acumulado / total * 360 };
  });
}

// As bordas passam pelo ponteiro em ordem inversa à da roda.
export function divisaoDaRoda(limites: number[], angulo: number) {
  const volta = Math.floor(angulo / 360);
  const posicao = angulo - volta * 360;
  const proxima = limites.findIndex(limite => posicao < limite);
  return volta * (limites.length + 1) + (proxima < 0 ? limites.length : proxima);
}
