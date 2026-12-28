import { extrairPlacas } from "@/lib/placa"

const URL_OCR_SPACE = "https://api.ocr.space/parse/image"
// Chave pública de demonstração do OCR.space; para uso intenso, defina OCR_SPACE_API_KEY com a chave pessoal gratuita.
const CHAVE_DEMONSTRACAO = "helloworld"
const TEMPO_LIMITE_MS = 20_000

const EXTENSOES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
}

interface RespostaOcrSpace {
  ParsedResults?: { ParsedText?: string }[]
  IsErroredOnProcessing?: boolean
  ErrorMessage?: string | string[] | null
}

export interface LeituraOcr {
  placa: string | null
  disponivel: boolean
}

export async function lerPlacaComOcrGratuito(bytes: Uint8Array, mediaType: string): Promise<LeituraOcr> {
  const formulario = new FormData()
  formulario.append("apikey", process.env.OCR_SPACE_API_KEY?.trim() || CHAVE_DEMONSTRACAO)
  formulario.append("language", "eng")
  formulario.append("OCREngine", "2")
  formulario.append("scale", "true")
  formulario.append("file", new Blob([new Uint8Array(bytes)], { type: mediaType }), `foto.${EXTENSOES[mediaType] ?? "jpg"}`)

  try {
    const resposta = await fetch(URL_OCR_SPACE, {
      method: "POST",
      body: formulario,
      signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
      cache: "no-store",
    })

    if (!resposta.ok) {
      console.error("[ler-placa-ocr] OCR gratuito respondeu com status", resposta.status)
      return { placa: null, disponivel: false }
    }

    const dados = (await resposta.json()) as RespostaOcrSpace
    if (dados.IsErroredOnProcessing || !dados.ParsedResults?.length) {
      console.error("[ler-placa-ocr] OCR gratuito não processou a foto:", dados.ErrorMessage)
      return { placa: null, disponivel: false }
    }

    const texto = dados.ParsedResults.map((resultado) => resultado.ParsedText ?? "").join("\n")
    return { placa: extrairPlacas(texto)[0] ?? null, disponivel: true }
  } catch (error) {
    console.error("[ler-placa-ocr] Falha ao chamar o OCR gratuito:", error)
    return { placa: null, disponivel: false }
  }
}
