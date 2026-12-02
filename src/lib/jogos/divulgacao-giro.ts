import { createHmac } from "node:crypto";
import { jwtVerify, SignJWT } from "jose";
import { z } from "zod";
import { ErroNegocio } from "@/lib/erros";

export const COOKIE_GIRO_DIVULGACAO = "bb-giro-divulgacao";
export const DURACAO_GIRO_DIVULGACAO = 24 * 60 * 60;

const dadosGiro = z.object({
  id: z.uuidv4(),
  origem: z.enum(["RADIO", "BLACK"]),
  jogoId: z.string().min(1),
  premioId: z.string().min(1),
  criadoEm: z.iso.datetime(),
});

export type GiroDivulgacao = z.infer<typeof dadosGiro>;
export type ResgateDivulgacao = GiroDivulgacao & { permiteAjuda: boolean };

const chave = () => {
  const segredo = process.env.SESSION_SECRET;
  if (!segredo || segredo.length < 32) throw new Error("SESSION_SECRET indisponível.");
  return createHmac("sha256", segredo).update("barberos:roleta-divulgacao").digest();
};

export function assinarGiroDivulgacao(giro: GiroDivulgacao) {
  return new SignJWT(giro).setProtectedHeader({ alg: "HS256" })
    .setAudience("barberos:roleta-divulgacao")
    .setExpirationTime(Math.floor(Date.parse(giro.criadoEm) / 1000) + DURACAO_GIRO_DIVULGACAO)
    .sign(chave());
}

export async function lerGiroDivulgacao(token: string | undefined) {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, chave(), { algorithms: ["HS256"], audience: "barberos:roleta-divulgacao" });
    return dadosGiro.parse(payload);
  } catch {
    return null;
  }
}

export const giroNecessario = () => new ErroNegocio("Gire a roleta para retirar seu prêmio.", 409, "girar_roleta");
