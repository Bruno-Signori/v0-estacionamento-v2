import { NextResponse } from "next/server"
import {
  TAMANHO_MAXIMO_FOTO_BYTES,
  detectarMimeDaImagem,
  salvarFotoDaEntrada,
} from "@/lib/fotos-ticket"
import { lerPlacaNaFoto } from "@/lib/ler-placa-ia"
import { registrarEntrada } from "@/lib/entrada"

export const maxDuration = 60

export async function POST(request: Request) {
  try {
    const contentType = request.headers.get("content-type") ?? ""
    if (!contentType.includes("multipart/form-data")) {
      return NextResponse.json({ error: "Envie a foto do veículo no campo 'foto'" }, { status: 400 })
    }

    const formulario = await request.formData()
    const fotoRecebida = formulario.get("foto")

    if (!(fotoRecebida instanceof File) || fotoRecebida.size === 0) {
      return NextResponse.json(
        { codigo: "FOTO_AUSENTE", error: "Envie a foto do veículo para continuar" },
        { status: 400 },
      )
    }

    if (fotoRecebida.size > TAMANHO_MAXIMO_FOTO_BYTES) {
      return NextResponse.json({ codigo: "FOTO_GRANDE", error: "A foto deve ter no máximo 10 MB" }, { status: 413 })
    }

    const bytes = new Uint8Array(await fotoRecebida.arrayBuffer())
    const mime = detectarMimeDaImagem(bytes)

    if (!mime) {
      return NextResponse.json(
        {
          codigo: "FORMATO_INVALIDO",
          error: "Formato de foto não suportado. Envie uma imagem JPG, PNG ou WEBP",
        },
        { status: 400 },
      )
    }

    // A foto é salva primeiro; a IA lê a placa a partir dela e a entrada é registrada em seguida.
    const fotoArmazenada = await salvarFotoDaEntrada(bytes, mime)
    const fotoUrl = fotoArmazenada?.url ?? null
    const fotoSalva = Boolean(fotoArmazenada)

    const leitura = await lerPlacaNaFoto(bytes, mime)

    if (!leitura.iaDisponivel) {
      return NextResponse.json(
        {
          codigo: "IA_INDISPONIVEL",
          error: "A leitura automática de placa está indisponível no momento. Digite a placa manualmente.",
          placaLida: null,
          confianca: null,
          fotoUrl,
          fotoSalva,
        },
        { status: 503 },
      )
    }

    if (!leitura.placa) {
      return NextResponse.json(
        {
          codigo: "PLACA_NAO_LIDA",
          error: "A IA não conseguiu ler a placa nesta foto. Confira a foto ou digite a placa manualmente.",
          placaLida: null,
          confianca: null,
          fotoUrl,
          fotoSalva,
        },
        { status: 422 },
      )
    }

    const resultado = await registrarEntrada({
      placa: leitura.placa,
      fotoUrl,
      modo: "automatico",
    })

    if (!resultado.ok) {
      return NextResponse.json(
        {
          codigo: resultado.codigo,
          error: resultado.error,
          placaLida: leitura.placa,
          confianca: leitura.confianca,
          fotoUrl,
          fotoSalva,
        },
        { status: resultado.status },
      )
    }

    return NextResponse.json({
      ticket: resultado.ticket,
      fotoSalva: resultado.fotoSalva,
      avisoFoto: resultado.avisoFoto,
      placaLida: leitura.placa,
      confianca: leitura.confianca,
      fotoUrl,
    })
  } catch (error) {
    console.error("Erro na API de entrada automática:", error)
    return NextResponse.json({ codigo: "ERRO_INTERNO", error: "Erro interno do servidor" }, { status: 500 })
  }
}
