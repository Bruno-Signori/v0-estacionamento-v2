import { NextResponse } from "next/server"
import { TAMANHO_MAXIMO_FOTO_BYTES, detectarMimeDaImagem, obterCaminhoDaFotoSalva } from "@/lib/fotos-ticket"
import { registrarEntrada } from "@/lib/entrada"

export async function POST(request: Request) {
  try {
    const contentType = request.headers.get("content-type") ?? ""
    let placa: unknown
    let tipoVeiculoId: unknown
    let marca: string | undefined
    let modelo: string | undefined
    let cor: string | undefined
    let fotoUrl: string | undefined
    let arquivoFoto: File | null = null

    if (contentType.includes("multipart/form-data")) {
      const formulario = await request.formData()
      placa = formulario.get("placa")
      tipoVeiculoId = formulario.get("tipoVeiculoId")
      marca = (formulario.get("marca") as string | null) ?? undefined
      modelo = (formulario.get("modelo") as string | null) ?? undefined
      cor = (formulario.get("cor") as string | null) ?? undefined

      const urlRecebida = formulario.get("fotoUrl")
      if (typeof urlRecebida === "string" && urlRecebida.trim()) fotoUrl = urlRecebida.trim()

      const fotoRecebida = formulario.get("foto")
      if (fotoRecebida instanceof File && fotoRecebida.size > 0) {
        arquivoFoto = fotoRecebida
      }
    } else {
      const body = await request.json()
      placa = body.placa
      tipoVeiculoId = body.tipoVeiculoId
      marca = body.marca
      modelo = body.modelo
      cor = body.cor
      if (typeof body.fotoUrl === "string" && body.fotoUrl.trim()) fotoUrl = body.fotoUrl.trim()
    }

    if (!placa || !tipoVeiculoId) {
      return NextResponse.json({ error: "Placa e tipo de veículo são obrigatórios" }, { status: 400 })
    }

    if (fotoUrl && !obterCaminhoDaFotoSalva(fotoUrl)) {
      return NextResponse.json({ error: "A foto informada não pertence ao armazenamento do sistema" }, { status: 400 })
    }

    let fotoArquivo: { bytes: Uint8Array; mime: string } | null = null

    if (arquivoFoto) {
      if (arquivoFoto.size > TAMANHO_MAXIMO_FOTO_BYTES) {
        return NextResponse.json({ error: "A foto deve ter no máximo 10 MB" }, { status: 413 })
      }

      const bytes = new Uint8Array(await arquivoFoto.arrayBuffer())
      const mimeDetectado = detectarMimeDaImagem(bytes)
      if (!mimeDetectado) {
        return NextResponse.json(
          { error: "Formato de foto não suportado. Envie uma imagem JPG, PNG ou WEBP" },
          { status: 400 },
        )
      }

      fotoArquivo = { bytes, mime: mimeDetectado }
    }

    const resultado = await registrarEntrada({
      placa: String(placa),
      tipoVeiculoId: Number(tipoVeiculoId),
      marca,
      modelo,
      cor,
      fotoArquivo,
      fotoUrl: fotoUrl ?? null,
    })

    if (!resultado.ok) {
      return NextResponse.json({ error: resultado.error, codigo: resultado.codigo }, { status: resultado.status })
    }

    return NextResponse.json({
      ticket: resultado.ticket,
      fotoSalva: resultado.fotoSalva,
      avisoFoto: resultado.avisoFoto,
    })
  } catch (error) {
    console.error("Erro na API de entrada:", error)
    return NextResponse.json({ error: "Erro interno do servidor" }, { status: 500 })
  }
}
