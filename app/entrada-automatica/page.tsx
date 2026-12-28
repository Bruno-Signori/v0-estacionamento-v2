"use client"

import { useEffect, useRef, useState, type FormEvent } from "react"
import { createWorker, PSM, type Worker } from "tesseract.js"
import { AlertCircle, Check, Info, Loader2, Printer } from "lucide-react"
import { AppHeader } from "@/components/app-header"
import { FotoEntrada, type FotoSelecionada } from "@/components/foto-entrada"
import { QuickNav } from "@/components/quick-nav"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { usePrint } from "@/hooks/use-print"
import { extrairPlacas, normalizarPlaca, placaValida } from "@/lib/placa"

interface TipoVeiculo {
  id: number
  nm_tipo: string
}

type Etapa = "selecao" | "processando" | "confirmacao" | "registrando" | "imprimindo" | "concluido"

type ResultadoOcr = "encontrada" | "nao-encontrada" | "indisponivel" | null

const LARGURA_MAXIMA_ANALISE = 1600

function carregarImagem(arquivo: File): Promise<{ imagem: HTMLImageElement; url: string }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(arquivo)
    const imagem = new Image()
    imagem.onload = () => resolve({ imagem, url })
    imagem.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error("Formato de imagem não suportado pelo navegador"))
    }
    imagem.src = url
  })
}

async function criarCanvasDaFoto(arquivo: File): Promise<HTMLCanvasElement> {
  let fonte: ImageBitmap | HTMLImageElement
  let urlParaLiberar: string | null = null

  if (typeof createImageBitmap === "function") {
    try {
      fonte = await createImageBitmap(arquivo, { imageOrientation: "from-image" })
    } catch {
      const { imagem, url } = await carregarImagem(arquivo)
      fonte = imagem
      urlParaLiberar = url
    }
  } else {
    const { imagem, url } = await carregarImagem(arquivo)
    fonte = imagem
    urlParaLiberar = url
  }

  try {
    const largura = fonte instanceof HTMLImageElement ? fonte.naturalWidth : fonte.width
    const altura = fonte instanceof HTMLImageElement ? fonte.naturalHeight : fonte.height
    if (!largura || !altura) throw new Error("Imagem sem dimensões válidas")

    const escala = Math.min(1, LARGURA_MAXIMA_ANALISE / Math.max(largura, altura))
    const canvas = document.createElement("canvas")
    canvas.width = Math.max(1, Math.round(largura * escala))
    canvas.height = Math.max(1, Math.round(altura * escala))
    const ctx = canvas.getContext("2d")
    if (!ctx) throw new Error("Não foi possível preparar a imagem para leitura")
    ctx.drawImage(fonte, 0, 0, canvas.width, canvas.height)
    return canvas
  } finally {
    if (!(fonte instanceof HTMLImageElement)) fonte.close()
    if (urlParaLiberar) URL.revokeObjectURL(urlParaLiberar)
  }
}

async function prepararFotoParaEnvio(arquivo: File): Promise<Blob> {
  try {
    const canvas = await criarCanvasDaFoto(arquivo)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85))
    if (blob) return blob
  } catch (error) {
    console.error("Erro ao reduzir a foto para envio:", error)
  }
  return arquivo
}

function criarRecorteCentral(canvas: HTMLCanvasElement): HTMLCanvasElement | null {
  const largura = Math.round(canvas.width * 0.7)
  const altura = Math.round(canvas.height * 0.3)
  if (largura < 40 || altura < 20) return null

  const recorte = document.createElement("canvas")
  recorte.width = largura
  recorte.height = altura
  const ctx = recorte.getContext("2d")
  if (!ctx) return null

  const x = Math.round((canvas.width - largura) / 2)
  const y = Math.round((canvas.height - altura) / 2)
  ctx.drawImage(canvas, x, y, largura, altura, 0, 0, largura, altura)

  const imagem = ctx.getImageData(0, 0, largura, altura)
  const dados = imagem.data
  for (let i = 0; i < dados.length; i += 4) {
    const cinza = dados[i] * 0.299 + dados[i + 1] * 0.587 + dados[i + 2] * 0.114
    const contraste = Math.min(255, Math.max(0, (cinza - 128) * 1.5 + 128))
    dados[i] = contraste
    dados[i + 1] = contraste
    dados[i + 2] = contraste
  }
  ctx.putImageData(imagem, 0, 0)

  return recorte
}

async function reconhecerPlacaNaFoto(worker: Worker, arquivo: File): Promise<string | null> {
  const canvas = await criarCanvasDaFoto(arquivo)

  await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT })
  const leituraGeral = await worker.recognize(canvas)
  const placasGerais = extrairPlacas(leituraGeral.data.text)
  if (placasGerais.length > 0) return placasGerais[0]

  const recorte = criarRecorteCentral(canvas)
  if (!recorte) return null

  await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE })
  const leituraRecorte = await worker.recognize(recorte)
  const placasRecorte = extrairPlacas(leituraRecorte.data.text)
  return placasRecorte[0] ?? null
}

export default function EntradaAutomaticaPage() {
  const [foto, setFoto] = useState<FotoSelecionada | null>(null)
  const [etapa, setEtapa] = useState<Etapa>("selecao")
  const [placa, setPlaca] = useState("")
  const [tipoVeiculoId, setTipoVeiculoId] = useState("")
  const [tiposVeiculo, setTiposVeiculo] = useState<TipoVeiculo[]>([])
  const [resultadoOcr, setResultadoOcr] = useState<ResultadoOcr>(null)
  const [fotoSalva, setFotoSalva] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [mensagemStatus, setMensagemStatus] = useState("")

  const workerRef = useRef<Worker | null>(null)
  const workerPromiseRef = useRef<Promise<Worker | null> | null>(null)
  const analiseIdRef = useRef(0)
  const timerResetRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const placaInputRef = useRef<HTMLInputElement>(null)

  const { printTicketAuto } = usePrint()

  useEffect(() => {
    let ativo = true

    const iniciarOcr = async (): Promise<Worker | null> => {
      try {
        const worker = await createWorker("por", 1)
        await worker.setParameters({
          tessedit_char_whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789",
          tessedit_pageseg_mode: PSM.SPARSE_TEXT,
        })
        if (!ativo) {
          await worker.terminate()
          return null
        }
        workerRef.current = worker
        return worker
      } catch (error) {
        console.error("Erro ao inicializar o OCR:", error)
        return null
      }
    }

    workerPromiseRef.current = iniciarOcr()

    return () => {
      ativo = false
      if (timerResetRef.current) clearTimeout(timerResetRef.current)
      const promessa = workerPromiseRef.current
      promessa?.then((worker) => worker?.terminate()).catch(() => {})
      workerRef.current = null
    }
  }, [])

  useEffect(() => {
    fetch("/api/tipos-veiculo")
      .then((resposta) => {
        if (!resposta.ok) throw new Error("Falha ao carregar tipos de veículo")
        return resposta.json()
      })
      .then((dados) => {
        if (Array.isArray(dados)) setTiposVeiculo(dados)
      })
      .catch((error) => {
        console.error("Erro ao carregar tipos de veículo:", error)
        setErro("Não foi possível carregar os tipos de veículo. Recarregue a página.")
      })
  }, [])

  useEffect(() => {
    const url = foto?.previewUrl
    return () => {
      if (url) URL.revokeObjectURL(url)
    }
  }, [foto?.previewUrl])

  useEffect(() => {
    if (!foto || tipoVeiculoId || tiposVeiculo.length === 0) return
    const carro = tiposVeiculo.find((tipo) => tipo.nm_tipo.toLowerCase().includes("carro"))
    if (carro) setTipoVeiculoId(String(carro.id))
  }, [foto, tipoVeiculoId, tiposVeiculo])

  const obterTipoPadraoId = () => {
    const carro = tiposVeiculo.find((tipo) => tipo.nm_tipo.toLowerCase().includes("carro"))
    return carro ? String(carro.id) : ""
  }

  const analisarFoto = async (arquivo: File) => {
    const analiseId = ++analiseIdRef.current
    setEtapa("processando")
    setResultadoOcr(null)
    setErro(null)

    const tipoPadrao = obterTipoPadraoId()
    if (tipoPadrao) setTipoVeiculoId(tipoPadrao)

    try {
      const worker = workerRef.current ?? (await (workerPromiseRef.current ?? Promise.resolve(null)))
      if (analiseId !== analiseIdRef.current) return

      if (!worker) {
        setResultadoOcr("indisponivel")
        setEtapa("confirmacao")
        return
      }

      const placaDetectada = await reconhecerPlacaNaFoto(worker, arquivo)
      if (analiseId !== analiseIdRef.current) return

      if (placaDetectada) {
        setPlaca(placaDetectada)
        setResultadoOcr("encontrada")

        try {
          const resposta = await fetch(`/api/consultar-veiculo?placa=${placaDetectada}`)
          if (resposta.ok) {
            const info = await resposta.json()
            if (analiseId !== analiseIdRef.current) return
            if (info?.cadastrado && info?.tipoVeiculoId) {
              setTipoVeiculoId(String(info.tipoVeiculoId))
            }
          }
        } catch (error) {
          console.error("Erro ao consultar veículo cadastrado:", error)
        }
      } else {
        setPlaca("")
        setResultadoOcr("nao-encontrada")
      }

      setEtapa("confirmacao")
    } catch (error) {
      console.error("Erro ao analisar a foto:", error)
      if (analiseId !== analiseIdRef.current) return
      setPlaca("")
      setResultadoOcr("nao-encontrada")
      setEtapa("confirmacao")
    }
  }

  const selecionarFoto = (arquivo: File) => {
    if (timerResetRef.current) {
      clearTimeout(timerResetRef.current)
      timerResetRef.current = null
    }
    setPlaca("")
    setTipoVeiculoId("")
    setResultadoOcr(null)
    setFotoSalva(true)
    setErro(null)
    setMensagemStatus("")
    const previewUrl = URL.createObjectURL(arquivo)
    setFoto({ arquivo, previewUrl })
    void analisarFoto(arquivo)
  }

  const removerFoto = () => {
    analiseIdRef.current += 1
    if (timerResetRef.current) {
      clearTimeout(timerResetRef.current)
      timerResetRef.current = null
    }
    setFoto(null)
    setEtapa("selecao")
    setPlaca("")
    setTipoVeiculoId("")
    setResultadoOcr(null)
    setFotoSalva(true)
    setErro(null)
    setMensagemStatus("")
  }

  const registrarEntrada = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!foto || etapa === "registrando" || etapa === "imprimindo") return

    const placaNormalizada = normalizarPlaca(placa)
    if (!placaValida(placaNormalizada)) {
      setErro("Informe uma placa válida no formato ABC1234 ou ABC1D23.")
      placaInputRef.current?.focus()
      return
    }
    if (!tipoVeiculoId) {
      setErro("Selecione o tipo de veículo para continuar.")
      return
    }

    setErro(null)
    setEtapa("registrando")

    try {
      const formulario = new FormData()
      formulario.append("placa", placaNormalizada)
      formulario.append("tipoVeiculoId", String(tipoVeiculoId))
      formulario.append("foto", await prepararFotoParaEnvio(foto.arquivo), "foto-veiculo.jpg")

      const resposta = await fetch("/api/entrada", {
        method: "POST",
        body: formulario,
      })
      const dados = await resposta.json()

      if (!resposta.ok) {
        throw new Error(dados?.error || "Erro ao registrar a entrada")
      }

      const salvouFoto = Boolean(dados?.fotoSalva)
      setFotoSalva(salvouFoto)

      const tipoSelecionado = tiposVeiculo.find((tipo) => String(tipo.id) === tipoVeiculoId)
      const ticketData = {
        ticketNumber: dados.ticket.nr_ticket,
        plate: dados.ticket.nr_placa,
        vehicleType: tipoSelecionado?.nm_tipo || "Carro",
        entryTime: new Date(dados.ticket.dt_entrada),
      }

      setMensagemStatus(`Entrada ${ticketData.ticketNumber} registrada. Imprimindo ticket...`)
      setEtapa("imprimindo")
      await printTicketAuto(ticketData)

      setMensagemStatus(
        salvouFoto
          ? `Entrada ${ticketData.ticketNumber} registrada com sucesso!`
          : `Entrada ${ticketData.ticketNumber} registrada, mas não foi possível salvar a foto.`,
      )
      setEtapa("concluido")
      timerResetRef.current = setTimeout(() => {
        removerFoto()
      }, salvouFoto ? 2500 : 6000)
    } catch (error) {
      console.error("Erro ao registrar entrada:", error)
      setErro(error instanceof Error ? error.message : "Erro ao registrar a entrada")
      setEtapa("confirmacao")
    }
  }

  const bloqueado = etapa === "registrando" || etapa === "imprimindo" || etapa === "concluido"
  const processando = etapa === "processando"
  const exibindoConfirmacao = etapa === "confirmacao" || etapa === "registrando" || etapa === "imprimindo"
  const exibindoStatus = (etapa === "registrando" || etapa === "imprimindo" || etapa === "concluido") && mensagemStatus

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col">
      <AppHeader title="Entrada Automática" />

      <main className="flex-1 p-4 md:p-8 pb-20 md:pb-8">
        <div className="max-w-3xl mx-auto">
          <header className="mb-6 text-center">
            <h2 className="text-2xl font-bold text-gray-900">Entrada Automática</h2>
            <p className="mt-1 text-gray-600">Tire ou anexe uma foto para identificar a placa e registrar a entrada</p>
          </header>

          {exibindoStatus && (
            <div
              role="status"
              aria-live="polite"
              className={`mb-4 flex items-center gap-3 rounded-lg border p-4 ${
                etapa === "registrando"
                  ? "border-blue-200 bg-blue-50 text-blue-700"
                  : etapa === "imprimindo"
                    ? "border-yellow-200 bg-yellow-50 text-yellow-700"
                    : fotoSalva
                      ? "border-green-200 bg-green-50 text-green-700"
                      : "border-amber-200 bg-amber-50 text-amber-800"
              }`}
            >
              {etapa === "registrando" && <Loader2 className="h-5 w-5 flex-shrink-0 animate-spin" />}
              {etapa === "imprimindo" && <Printer className="h-5 w-5 flex-shrink-0 animate-pulse" />}
              {etapa === "concluido" && fotoSalva && <Check className="h-5 w-5 flex-shrink-0" />}
              {etapa === "concluido" && !fotoSalva && <AlertCircle className="h-5 w-5 flex-shrink-0" />}
              <span className="font-medium">{mensagemStatus}</span>
            </div>
          )}

          {erro && (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-4 text-red-700"
            >
              <AlertCircle className="mt-0.5 h-5 w-5 flex-shrink-0" />
              <span>{erro}</span>
            </div>
          )}

          <Card className="mb-6 overflow-hidden rounded-2xl border-gray-200 shadow-lg">
            <CardContent className="p-4 md:p-6">
              <FotoEntrada
                foto={foto}
                onSelecionar={selecionarFoto}
                onRemover={removerFoto}
                desabilitado={bloqueado}
                permitirTroca={!bloqueado}
              />

              {processando && (
                <div
                  role="status"
                  aria-live="polite"
                  className="mt-4 flex items-center justify-center gap-2 rounded-xl bg-blue-50 px-4 py-3 text-sm font-medium text-blue-700"
                >
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Analisando a foto e procurando a placa...
                </div>
              )}

              {exibindoConfirmacao && (
                <form onSubmit={registrarEntrada} className="mt-5 space-y-4" aria-busy={etapa === "registrando"}>
                  {resultadoOcr === "encontrada" ? (
                    <div className="flex items-start gap-2 rounded-xl border border-green-200 bg-green-50 p-3 text-sm text-green-800">
                      <Check className="mt-0.5 h-4 w-4 flex-shrink-0" />
                      <p>Placa lida automaticamente na foto. Confira o número e o tipo do veículo antes de registrar.</p>
                    </div>
                  ) : resultadoOcr ? (
                    <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                      <Info className="mt-0.5 h-4 w-4 flex-shrink-0" />
                      <p>
                        {resultadoOcr === "nao-encontrada"
                          ? "Não foi possível ler a placa nessa foto. Digite a placa manualmente ou troque a foto."
                          : "A leitura automática não está disponível neste momento. Digite a placa manualmente."}
                      </p>
                    </div>
                  ) : null}

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="placa">Placa do veículo</Label>
                      <Input
                        ref={placaInputRef}
                        id="placa"
                        placeholder="ABC1D23"
                        value={placa}
                        onChange={(event) => {
                          setPlaca(normalizarPlaca(event.target.value))
                          if (erro) setErro(null)
                        }}
                        className="font-mono text-lg uppercase tracking-widest"
                        autoComplete="off"
                        autoCapitalize="characters"
                        spellCheck={false}
                        maxLength={7}
                        required
                        disabled={etapa === "registrando" || etapa === "imprimindo"}
                        aria-describedby="placa-ajuda"
                      />
                      <p id="placa-ajuda" className="text-xs text-gray-500">
                        Formatos aceitos: ABC1234 (antigo) ou ABC1D23 (Mercosul).
                      </p>
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="tipo-veiculo">Tipo de veículo</Label>
                      <Select
                        value={tipoVeiculoId}
                        onValueChange={(valor) => {
                          setTipoVeiculoId(valor)
                          if (erro) setErro(null)
                        }}
                        disabled={etapa === "registrando" || etapa === "imprimindo"}
                      >
                        <SelectTrigger id="tipo-veiculo">
                          <SelectValue placeholder="Selecione o tipo" />
                        </SelectTrigger>
                        <SelectContent>
                          {tiposVeiculo.map((tipo) => (
                            <SelectItem key={tipo.id} value={String(tipo.id)}>
                              {tipo.nm_tipo}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <Button
                    type="submit"
                    size="lg"
                    disabled={etapa === "registrando" || etapa === "imprimindo"}
                    className="w-full gap-2 bg-black text-white hover:bg-gray-800 disabled:bg-gray-400"
                  >
                    {etapa === "registrando" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Printer className="h-4 w-4" />
                    )}
                    {etapa === "registrando" ? "Registrando entrada..." : "Registrar entrada e imprimir ticket"}
                  </Button>
                </form>
              )}
            </CardContent>
          </Card>

          {etapa === "selecao" && (
            <Card className="rounded-xl border-gray-200">
              <CardContent className="p-6">
                <h3 className="mb-4 font-semibold text-gray-900">Como funciona</h3>
                <ol className="space-y-3 text-gray-600">
                  <li className="flex gap-3">
                    <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-yellow-400 text-sm font-bold text-black">
                      1
                    </span>
                    <span>Tire uma foto do veículo na hora ou anexe uma foto da placa.</span>
                  </li>
                  <li className="flex gap-3">
                    <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-yellow-400 text-sm font-bold text-black">
                      2
                    </span>
                    <span>A placa é lida automaticamente a partir da foto. Confira e corrija se for preciso.</span>
                  </li>
                  <li className="flex gap-3">
                    <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-yellow-400 text-sm font-bold text-black">
                      3
                    </span>
                    <span>
                      Confirme o tipo do veículo e registre a entrada. A foto fica salva junto ao ticket, que é impresso
                      automaticamente em seguida.
                    </span>
                  </li>
                </ol>
              </CardContent>
            </Card>
          )}
        </div>
      </main>

      <QuickNav />
    </div>
  )
}
