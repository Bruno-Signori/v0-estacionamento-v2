"use client"

import { useEffect, useRef, useState, type FormEvent } from "react"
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
import { normalizarPlaca, placaValida } from "@/lib/placa"

interface TipoVeiculo {
  id: number
  nm_tipo: string
}

interface TicketCriado {
  nr_ticket: string
  nr_placa: string
  dt_entrada: string
  id_tipo_veiculo: number
}

type Etapa = "selecao" | "processando" | "confirmacao" | "registrando" | "imprimindo" | "concluido"

type AvisoLeitura = "nao-encontrada" | "entrada-ativa" | "indisponivel" | null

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
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9))
    if (blob) return blob
  } catch (error) {
    console.error("Erro ao preparar a foto para envio:", error)
  }
  return arquivo
}

export default function EntradaAutomaticaPage() {
  const [foto, setFoto] = useState<FotoSelecionada | null>(null)
  const [etapa, setEtapa] = useState<Etapa>("selecao")
  const [placa, setPlaca] = useState("")
  const [tipoVeiculoId, setTipoVeiculoId] = useState("")
  const [tiposVeiculo, setTiposVeiculo] = useState<TipoVeiculo[]>([])
  const [avisoLeitura, setAvisoLeitura] = useState<AvisoLeitura>(null)
  const [fotoSalva, setFotoSalva] = useState(false)
  const [fotoUrl, setFotoUrl] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [mensagemStatus, setMensagemStatus] = useState("")

  const analiseIdRef = useRef(0)
  const timerResetRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const placaInputRef = useRef<HTMLInputElement>(null)
  const arquivoPreparadoRef = useRef<Blob | null>(null)

  const { printTicketAuto } = usePrint()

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

  const consultarTipoDoVeiculo = async (placaConsultada: string, analiseId: number) => {
    try {
      const resposta = await fetch(`/api/consultar-veiculo?placa=${encodeURIComponent(placaConsultada)}`)
      if (!resposta.ok) return
      const info = await resposta.json()
      if (analiseId !== analiseIdRef.current) return
      if (info?.cadastrado && info?.tipoVeiculoId) {
        setTipoVeiculoId(String(info.tipoVeiculoId))
      }
    } catch (error) {
      console.error("Erro ao consultar veículo cadastrado:", error)
    }
  }

  const finalizarEntrada = async (ticket: TicketCriado, salvouFoto: boolean) => {
    const tipo = tiposVeiculo.find((item) => item.id === ticket.id_tipo_veiculo)
    const ticketData = {
      ticketNumber: ticket.nr_ticket,
      plate: ticket.nr_placa,
      vehicleType: tipo?.nm_tipo || "Carro",
      entryTime: new Date(ticket.dt_entrada),
    }

    setFotoSalva(salvouFoto)
    setMensagemStatus(`Entrada ${ticketData.ticketNumber} registrada. Imprimindo ticket...`)
    setEtapa("imprimindo")
    await printTicketAuto(ticketData)

    setMensagemStatus(
      salvouFoto
        ? `Entrada ${ticketData.ticketNumber} registrada com sucesso!`
        : `Entrada ${ticketData.ticketNumber} registrada, mas não foi possível salvar a foto.`,
    )
    setEtapa("concluido")
    timerResetRef.current = setTimeout(
      () => {
        removerFoto()
      },
      salvouFoto ? 2500 : 6000,
    )
  }

  const processarFotoAutomatica = async (arquivo: File) => {
    const analiseId = ++analiseIdRef.current
    setEtapa("processando")
    setAvisoLeitura(null)
    setErro(null)

    const tipoPadrao = obterTipoPadraoId()
    if (tipoPadrao) setTipoVeiculoId(tipoPadrao)

    try {
      const preparada = await prepararFotoParaEnvio(arquivo)
      if (analiseId !== analiseIdRef.current) return
      arquivoPreparadoRef.current = preparada

      const formulario = new FormData()
      formulario.append("foto", preparada, "foto-veiculo.jpg")

      const resposta = await fetch("/api/entrada-automatica", {
        method: "POST",
        body: formulario,
      })
      const dados = await resposta.json().catch(() => null)
      if (analiseId !== analiseIdRef.current) return

      if (resposta.ok && dados?.ticket) {
        setFotoUrl(typeof dados.fotoUrl === "string" ? dados.fotoUrl : null)
        await finalizarEntrada(dados.ticket, Boolean(dados.fotoSalva))
        return
      }

      const salvouFoto = Boolean(dados?.fotoSalva)
      const urlSalva = typeof dados?.fotoUrl === "string" ? dados.fotoUrl : null
      const placaLida = dados?.placaLida ? normalizarPlaca(String(dados.placaLida)) : ""

      setFotoSalva(salvouFoto)
      setFotoUrl(urlSalva)
      setPlaca(placaLida)
      if (tipoPadrao) setTipoVeiculoId(tipoPadrao)

      if (dados?.codigo === "PLACA_NAO_LIDA") {
        setAvisoLeitura("nao-encontrada")
      } else if (dados?.codigo === "ENTRADA_ATIVA") {
        setAvisoLeitura("entrada-ativa")
      } else if (dados?.codigo === "IA_INDISPONIVEL") {
        setAvisoLeitura("indisponivel")
      } else {
        setAvisoLeitura("indisponivel")
        if (dados?.error) setErro(String(dados.error))
      }

      if (placaLida && placaValida(placaLida)) {
        void consultarTipoDoVeiculo(placaLida, analiseId)
      }

      setEtapa("confirmacao")
    } catch (error) {
      console.error("Erro ao processar a foto:", error)
      if (analiseId !== analiseIdRef.current) return
      setFotoSalva(false)
      setFotoUrl(null)
      setAvisoLeitura("indisponivel")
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
    setAvisoLeitura(null)
    setFotoSalva(false)
    setFotoUrl(null)
    setErro(null)
    setMensagemStatus("")
    arquivoPreparadoRef.current = null
    const previewUrl = URL.createObjectURL(arquivo)
    setFoto({ arquivo, previewUrl })
    void processarFotoAutomatica(arquivo)
  }

  const removerFoto = () => {
    analiseIdRef.current += 1
    if (timerResetRef.current) {
      clearTimeout(timerResetRef.current)
      timerResetRef.current = null
    }
    arquivoPreparadoRef.current = null
    setFoto(null)
    setEtapa("selecao")
    setPlaca("")
    setTipoVeiculoId("")
    setAvisoLeitura(null)
    setFotoSalva(false)
    setFotoUrl(null)
    setErro(null)
    setMensagemStatus("")
  }

  const registrarEntradaManual = async (event: FormEvent<HTMLFormElement>) => {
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

      if (fotoUrl) {
        formulario.append("fotoUrl", fotoUrl)
      } else {
        const preparada = arquivoPreparadoRef.current ?? (await prepararFotoParaEnvio(foto.arquivo))
        formulario.append("foto", preparada, "foto-veiculo.jpg")
      }

      const resposta = await fetch("/api/entrada", {
        method: "POST",
        body: formulario,
      })
      const dados = await resposta.json().catch(() => null)

      if (!resposta.ok || !dados?.ticket) {
        throw new Error(dados?.error || "Erro ao registrar a entrada")
      }

      await finalizarEntrada(dados.ticket, Boolean(dados.fotoSalva))
    } catch (error) {
      console.error("Erro ao registrar entrada:", error)
      setErro(error instanceof Error ? error.message : "Erro ao registrar a entrada")
      setEtapa("confirmacao")
    }
  }

  const bloqueado = etapa === "processando" || etapa === "registrando" || etapa === "imprimindo" || etapa === "concluido"
  const processando = etapa === "processando"
  const exibindoConfirmacao = etapa === "confirmacao" || etapa === "registrando"
  const exibindoStatus = (etapa === "registrando" || etapa === "imprimindo" || etapa === "concluido") && mensagemStatus

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col">
      <AppHeader title="Entrada Automática" />

      <main className="flex-1 p-4 md:p-8 pb-20 md:pb-8">
        <div className="max-w-3xl mx-auto">
          <header className="mb-6 text-center">
            <h2 className="text-2xl font-bold text-gray-900">Entrada Automática</h2>
            <p className="mt-1 text-gray-600">
              Tire uma foto do veículo inteiro: a IA lê a placa, salva a foto e registra a entrada na hora
            </p>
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
                fotoSalva={fotoSalva}
              />

              {processando && (
                <div
                  role="status"
                  aria-live="polite"
                  className="mt-4 flex items-center justify-center gap-2 rounded-xl bg-blue-50 px-4 py-3 text-sm font-medium text-blue-700"
                >
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Salvando a foto e lendo a placa com IA...
                </div>
              )}

              {exibindoConfirmacao && (
                <form onSubmit={registrarEntradaManual} className="mt-5 space-y-4" aria-busy={etapa === "registrando"}>
                  {avisoLeitura ? (
                    <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                      <Info className="mt-0.5 h-4 w-4 flex-shrink-0" />
                      <div className="space-y-1">
                        <p>
                          {avisoLeitura === "nao-encontrada"
                            ? "A IA não conseguiu ler a placa nessa foto. Digite a placa manualmente ou troque a foto."
                            : avisoLeitura === "entrada-ativa"
                              ? "Este veículo já possui uma entrada ativa. Se a placa foi lida incorretamente, corrija abaixo. Caso contrário, troque a foto."
                              : "Não foi possível concluir a leitura automática agora. Digite a placa manualmente para registrar a entrada."}
                        </p>
                        {fotoSalva && (
                          <p className="text-xs text-amber-700">
                            A foto já foi salva e será vinculada ao ticket ao registrar a entrada.
                          </p>
                        )}
                      </div>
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
                        disabled={etapa === "registrando"}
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
                        disabled={etapa === "registrando"}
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
                    disabled={etapa === "registrando"}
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
                    <span>Tire uma foto do veículo inteiro na hora ou anexe uma imagem. A foto é salva na hora.</span>
                  </li>
                  <li className="flex gap-3">
                    <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-yellow-400 text-sm font-bold text-black">
                      2
                    </span>
                    <span>
                      A IA identifica a placa na foto e registra a entrada automaticamente, vinculando a foto ao
                      ticket.
                    </span>
                  </li>
                  <li className="flex gap-3">
                    <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-yellow-400 text-sm font-bold text-black">
                      3
                    </span>
                    <span>
                      O ticket é impresso em seguida. Se a placa não for lida, você pode digitar manualmente ou trocar a
                      foto.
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
