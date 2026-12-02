import { enviarAvisoChecklistDezembro } from "@/lib/whatsapp/canal";
import { listasDezembroPendentes } from "./dezembro-envio";

export async function rodarChecklistDezembro(agora = new Date()) {
  for (const pessoaId of await listasDezembroPendentes(agora)) {
    await enviarAvisoChecklistDezembro(pessoaId, agora);
  }
}
