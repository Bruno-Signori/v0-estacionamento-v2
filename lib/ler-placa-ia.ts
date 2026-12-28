import { generateText, Output } from "ai"
import { z } from "zod"
import { lerPlacaComOcrGratuito } from "@/lib/ler-placa-ocr"
import { extrairPlacas, normalizarPlaca, placaValida } from "@/lib/placa"

const MODELO_VISAO = "google/gemini-3-flash"
const TEMPO_LIMITE_MS = 25_000

export type ConfiancaLeitura = "alta" | "media" | "baixa"

export interface LeituraPlaca {
  placa: string | null
  confianca: ConfiancaLeitura | null
  iaDisponivel: boolean
}

const ESQUEMA_LEITURA = z.object({
  placa: z.string().nullable(),
  confianca: z.enum(["alta", "media", "baixa"]).nullable(),
})

const INSTRUCOES = `Você é um leitor de placas de veículos brasileiros.

A foto mostra o veículo inteiro (não apenas a placa). A placa pode estar pequena, inclinada, em perspectiva, com sombra, sujeira ou reflexo. Analise a imagem com atenção, use a posição e o formato do veículo para localizar a placa dianteira ou traseira e leia os caracteres com cuidado.

Regras:
- A placa brasileira tem sempre 7 caracteres: formato antigo ABC1234 (3 letras, 4 números) ou Mercosul ABC1D23 (3 letras, 1 número, 1 letra, 2 números).
- Responda a placa em letras maiúsculas, sem espaços, hífens ou pontuação.
- Não confunda caracteres parecidos: O/0, I/1, B/8, S/5, Z/2, G/6, Q/0, D/0.
- Se não existir placa legível na foto, retorne placa como null.
- confianca deve ser "alta" quando todos os caracteres estão nítidos, "media" quando há alguma dúvida em um caractere e "baixa" quando for apenas um palpite.`

function extrairPlacaValida(valor: string | null | undefined): string | null {
  if (!valor) return null

  const normalizada = normalizarPlaca(valor)
  if (placaValida(normalizada)) return normalizada

  return extrairPlacas(valor)[0] ?? null
}

export async function lerPlacaNaFoto(bytes: Uint8Array, mediaType: string): Promise<LeituraPlaca> {
  try {
    const { output } = await generateText({
      model: MODELO_VISAO,
      system: INSTRUCOES,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "Leia a placa do veículo nesta foto." },
            { type: "file", mediaType, data: bytes },
          ],
        },
      ],
      output: Output.object({ schema: ESQUEMA_LEITURA }),
      abortSignal: AbortSignal.timeout(TEMPO_LIMITE_MS),
    })

    const placa = extrairPlacaValida(output?.placa)
    return { placa, confianca: placa ? (output?.confianca ?? null) : null, iaDisponivel: true }
  } catch (error) {
    console.warn(
      "[ler-placa-ia] IA principal indisponível, tentando OCR gratuito:",
      error instanceof Error ? error.message : error,
    )
  }

  const leituraOcr = await lerPlacaComOcrGratuito(bytes, mediaType)
  if (!leituraOcr.disponivel) {
    return { placa: null, confianca: null, iaDisponivel: false }
  }

  return {
    placa: leituraOcr.placa,
    confianca: leituraOcr.placa ? "media" : null,
    iaDisponivel: true,
  }
}
