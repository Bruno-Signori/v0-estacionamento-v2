"use client"

import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent } from "react"
import { AlertCircle, Camera, Check, ImagePlus, Loader2, RefreshCw, Upload, X } from "lucide-react"
import { Button } from "@/components/ui/button"

const TAMANHO_MAXIMO_BYTES = 10 * 1024 * 1024
const LARGURA_MAXIMA_CAPTURA = 1920

export interface FotoSelecionada {
  arquivo: File
  previewUrl: string
}

interface FotoEntradaProps {
  foto: FotoSelecionada | null
  onSelecionar: (arquivo: File) => void
  onRemover: () => void
  desabilitado?: boolean
  permitirTroca?: boolean
  fotoSalva?: boolean
}

function imagemPodeSerAberta(arquivo: File): Promise<boolean> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(arquivo)
    const imagem = new Image()
    imagem.onload = () => {
      URL.revokeObjectURL(url)
      resolve(true)
    }
    imagem.onerror = () => {
      URL.revokeObjectURL(url)
      resolve(false)
    }
    imagem.src = url
  })
}

export function FotoEntrada({
  foto,
  onSelecionar,
  onRemover,
  desabilitado = false,
  permitirTroca = true,
  fotoSalva = false,
}: FotoEntradaProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const sessaoCameraRef = useRef(0)

  const [cameraAberta, setCameraAberta] = useState(false)
  const [streamAtivo, setStreamAtivo] = useState<MediaStream | null>(null)
  const [preparandoCamera, setPreparandoCamera] = useState(false)
  const [capturando, setCapturando] = useState(false)
  const [arrastandoSobre, setArrastandoSobre] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  useEffect(() => {
    const video = videoRef.current
    if (!video || !streamAtivo) return
    video.srcObject = streamAtivo
    video.play().catch(() => {
      setErro("Não foi possível iniciar a pré-visualização da câmera.")
    })
  }, [streamAtivo, cameraAberta])

  useEffect(() => {
    return () => {
      sessaoCameraRef.current += 1
      streamRef.current?.getTracks().forEach((track) => track.stop())
    }
  }, [])

  const fecharCamera = useCallback(() => {
    sessaoCameraRef.current += 1
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    setStreamAtivo(null)
    setPreparandoCamera(false)
    setCameraAberta(false)
    setCapturando(false)
  }, [])

  const abrirCamera = async () => {
    setErro(null)
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setErro("Este dispositivo não permite abrir a câmera. Use a opção Anexar foto.")
      return
    }

    const sessao = ++sessaoCameraRef.current
    setPreparandoCamera(true)
    setCameraAberta(true)

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1280 },
          height: { ideal: 960 },
        },
        audio: false,
      })

      if (sessao !== sessaoCameraRef.current) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }

      streamRef.current = stream
      setStreamAtivo(stream)
      setPreparandoCamera(false)
    } catch (error) {
      console.error("Erro ao acessar a câmera:", error)
      if (sessao !== sessaoCameraRef.current) return
      setPreparandoCamera(false)
      setCameraAberta(false)
      setErro("Não foi possível acessar a câmera. Verifique a permissão do navegador ou use a opção Anexar foto.")
    }
  }

  const capturarFoto = async () => {
    const video = videoRef.current
    const canvas = canvasRef.current
    if (!video || !canvas || video.videoWidth === 0 || video.videoHeight === 0) {
      setErro("A câmera ainda está iniciando. Aguarde um instante e tente novamente.")
      return
    }

    setErro(null)
    setCapturando(true)

    try {
      const escala = Math.min(1, LARGURA_MAXIMA_CAPTURA / Math.max(video.videoWidth, video.videoHeight))
      canvas.width = Math.round(video.videoWidth * escala)
      canvas.height = Math.round(video.videoHeight * escala)
      const ctx = canvas.getContext("2d")
      if (!ctx) throw new Error("Contexto de canvas indisponível")
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height)

      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9))
      if (!blob) throw new Error("Falha ao gerar a imagem")

      const arquivo = new File([blob], `foto-veiculo-${Date.now()}.jpg`, { type: "image/jpeg" })
      fecharCamera()
      onSelecionar(arquivo)
    } catch (error) {
      console.error("Erro ao capturar foto:", error)
      setCapturando(false)
      setErro("Não foi possível capturar a foto. Tente novamente.")
    }
  }

  const receberArquivo = async (arquivo: File | null | undefined) => {
    if (!arquivo || desabilitado) return

    if (!arquivo.type.startsWith("image/")) {
      setErro("Selecione um arquivo de imagem (JPG, PNG ou WEBP).")
      return
    }
    if (arquivo.size > TAMANHO_MAXIMO_BYTES) {
      setErro("A imagem deve ter no máximo 10 MB.")
      return
    }
    if (!(await imagemPodeSerAberta(arquivo))) {
      setErro("Não foi possível abrir esta imagem. Escolha um arquivo JPG, PNG ou WEBP.")
      return
    }

    setErro(null)
    onSelecionar(arquivo)
  }

  const aoEscolherArquivo = (event: ChangeEvent<HTMLInputElement>) => {
    const arquivo = event.target.files?.[0]
    event.target.value = ""
    void receberArquivo(arquivo)
  }

  const aoArrastarSobre = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    if (!desabilitado) setArrastandoSobre(true)
  }

  const aoSairDoArraste = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setArrastandoSobre(false)
  }

  const aoSoltarArquivo = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setArrastandoSobre(false)
    void receberArquivo(event.dataTransfer.files?.[0])
  }

  return (
    <div>
      {foto ? (
        <div className="relative overflow-hidden rounded-2xl border border-gray-200 bg-black">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={foto.previewUrl}
            alt="Foto selecionada do veículo para a entrada"
            className="aspect-video w-full object-contain"
          />
          {fotoSalva && (
            <span className="absolute bottom-3 left-3 inline-flex items-center gap-1.5 rounded-full bg-green-600/95 px-3 py-1 text-xs font-semibold text-white shadow-sm">
              <Check className="h-3.5 w-3.5" />
              Foto salva
            </span>
          )}
          {permitirTroca && !desabilitado && (
            <Button
              type="button"
              size="sm"
              onClick={onRemover}
              className="absolute right-3 top-3 gap-2 bg-white/95 text-gray-900 shadow-sm hover:bg-white"
            >
              <RefreshCw className="h-4 w-4" />
              Trocar foto
            </Button>
          )}
        </div>
      ) : cameraAberta ? (
        <div className="overflow-hidden rounded-2xl bg-black">
          <div className="relative aspect-video">
            <video
              ref={videoRef}
              className="h-full w-full object-cover"
              aria-label="Pré-visualização da câmera"
              autoPlay
              playsInline
              muted
            />

            {streamAtivo && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="absolute inset-3 rounded-xl border-2 border-yellow-400 shadow-[0_0_0_9999px_rgba(0,0,0,0.25)]">
                  <div className="absolute left-1/2 top-3 -translate-x-1/2 whitespace-nowrap rounded bg-yellow-400 px-3 py-1 text-xs font-bold text-black">
                    ENQUADRE O VEÍCULO INTEIRO
                  </div>
                </div>
              </div>
            )}

            {preparandoCamera && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/70 text-sm text-white">
                <Loader2 className="h-6 w-6 animate-spin text-yellow-400" />
                Abrindo câmera...
              </div>
            )}
          </div>

          <div className="flex flex-col gap-3 bg-gray-100 p-4 sm:flex-row sm:items-center sm:justify-center">
            <Button
              type="button"
              onClick={capturarFoto}
              disabled={capturando || !streamAtivo}
              className="gap-2 bg-yellow-400 text-black hover:bg-yellow-300"
            >
              {capturando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
              {capturando ? "Capturando..." : "Capturar foto"}
            </Button>
            <Button type="button" variant="outline" onClick={fecharCamera} className="gap-2 border-gray-300 bg-white">
              <X className="h-4 w-4" />
              Fechar câmera
            </Button>
          </div>
        </div>
      ) : (
        <div
          onDragOver={aoArrastarSobre}
          onDragLeave={aoSairDoArraste}
          onDrop={aoSoltarArquivo}
          className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition-colors ${
            arrastandoSobre ? "border-yellow-500 bg-yellow-50" : "border-gray-300 bg-gray-50"
          }`}
        >
          <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-yellow-400 text-black">
            <ImagePlus className="h-7 w-7" />
          </div>
          <h3 className="text-lg font-semibold text-gray-900">Foto do veículo</h3>
          <p className="mt-1 max-w-md text-sm leading-relaxed text-gray-600">
            Tire uma foto do veículo inteiro ou anexe uma imagem. A IA identifica a placa a partir da foto.
          </p>
          <div className="mt-5 flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
            <Button
              type="button"
              onClick={abrirCamera}
              disabled={desabilitado}
              className="gap-2 bg-black text-white hover:bg-gray-800"
            >
              <Camera className="h-4 w-4" />
              Usar câmera
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => inputRef.current?.click()}
              disabled={desabilitado}
              className="gap-2 border-gray-300 bg-white"
            >
              <Upload className="h-4 w-4" />
              Anexar foto
            </Button>
          </div>
          <p className="mt-4 text-xs text-gray-500">
            JPG, PNG ou WEBP • até 10 MB • você também pode arrastar a foto até aqui
          </p>
          <input
            ref={inputRef}
            type="file"
            accept="image/*"
            className="sr-only"
            aria-label="Anexar foto do veículo"
            tabIndex={-1}
            onChange={aoEscolherArquivo}
            disabled={desabilitado}
          />
        </div>
      )}

      {erro && (
        <div
          role="alert"
          className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
          <span>{erro}</span>
        </div>
      )}

      <canvas ref={canvasRef} className="hidden" aria-hidden="true" />
    </div>
  )
}
