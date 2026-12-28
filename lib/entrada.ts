import { supabase } from "@/lib/supabase"
import { removerFotoDoTicket, salvarFotoDoTicket } from "@/lib/fotos-ticket"
import { normalizarPlaca, placaValida } from "@/lib/placa"
import type { Ticket } from "@/types/supabase"

function obterDataHoraBrasil(): string {
  const agora = new Date()
  const horarioBrasil = new Date(agora.toLocaleString("en-US", { timeZone: "America/Sao_Paulo" }))
  const ano = horarioBrasil.getFullYear()
  const mes = String(horarioBrasil.getMonth() + 1).padStart(2, "0")
  const dia = String(horarioBrasil.getDate()).padStart(2, "0")
  const hora = String(horarioBrasil.getHours()).padStart(2, "0")
  const minuto = String(horarioBrasil.getMinutes()).padStart(2, "0")
  const segundo = String(horarioBrasil.getSeconds()).padStart(2, "0")
  const milissegundo = String(horarioBrasil.getMilliseconds()).padStart(3, "0")
  return `${ano}-${mes}-${dia}T${hora}:${minuto}:${segundo}.${milissegundo}-03:00`
}

function obterPrefixoDia(): string {
  const agora = new Date()
  const horarioBrasil = new Date(agora.toLocaleString("en-US", { timeZone: "America/Sao_Paulo" }))
  const ano = String(horarioBrasil.getFullYear()).slice(-2)
  const mes = String(horarioBrasil.getMonth() + 1).padStart(2, "0")
  const dia = String(horarioBrasil.getDate()).padStart(2, "0")
  return `${ano}${mes}${dia}`
}

async function gerarNumeroTicketDiario(): Promise<string> {
  const prefixoDia = obterPrefixoDia()
  const { data: ultimosTickets, error } = await supabase
    .from("ticket")
    .select("nr_ticket")
    .like("nr_ticket", `${prefixoDia}%`)
    .order("nr_ticket", { ascending: false })
    .limit(1)

  if (error) {
    console.error("Erro ao buscar último ticket do dia:", error)
  }

  let proximoSequencial = 1
  if (ultimosTickets && ultimosTickets.length > 0) {
    const ultimoTicket = ultimosTickets[0].nr_ticket
    const sequencialAtual = ultimoTicket.slice(-3)
    proximoSequencial = Number.parseInt(sequencialAtual, 10) + 1
  }

  if (proximoSequencial > 999) {
    throw new Error("Limite diário de tickets atingido (999)")
  }

  return `${prefixoDia}${proximoSequencial.toString().padStart(3, "0")}`
}

async function obterIdTipoCarro(): Promise<number | null> {
  const { data, error } = await supabase
    .from("tipo_veiculo")
    .select("id")
    .ilike("nm_tipo", "%carro%")
    .order("id", { ascending: true })
    .limit(1)
    .maybeSingle()

  if (error) {
    console.error("Erro ao buscar tipo de veículo padrão:", error)
    return null
  }

  return data?.id ?? null
}

export interface DadosRegistroEntrada {
  placa: string
  tipoVeiculoId?: number | null
  marca?: string
  modelo?: string
  cor?: string
  fotoArquivo?: { bytes: Uint8Array; mime: string } | null
  fotoUrl?: string | null
  modo?: "automatico" | "manual"
}

export type ResultadoRegistroEntrada =
  | { ok: true; ticket: Ticket; fotoSalva: boolean; avisoFoto: string | null }
  | { ok: false; status: number; codigo: string; error: string }

export async function registrarEntrada(dados: DadosRegistroEntrada): Promise<ResultadoRegistroEntrada> {
  const placaFormatada = normalizarPlaca(dados.placa ?? "")
  if (!placaValida(placaFormatada)) {
    return {
      ok: false,
      status: 400,
      codigo: "PLACA_INVALIDA",
      error: "Informe uma placa válida no formato ABC1234 ou ABC1D23.",
    }
  }

  const { marca, modelo, cor, fotoArquivo } = dados

  const { data: ticketAtivo } = await supabase
    .from("ticket")
    .select("id")
    .eq("nr_placa", placaFormatada)
    .is("dt_saida", null)
    .maybeSingle()

  if (ticketAtivo) {
    return { ok: false, status: 409, codigo: "ENTRADA_ATIVA", error: "Veículo já possui entrada ativa" }
  }

  const { data: veiculoExistente } = await supabase
    .from("veiculo")
    .select("*")
    .eq("nr_placa", placaFormatada)
    .maybeSingle()

  const tipoInformado =
    dados.tipoVeiculoId !== null && dados.tipoVeiculoId !== undefined && Number.isFinite(dados.tipoVeiculoId)
      ? Number(dados.tipoVeiculoId)
      : null

  const tipoVeiculoId =
    tipoInformado ?? veiculoExistente?.id_tipo_veiculo ?? (await obterIdTipoCarro())

  if (!tipoVeiculoId) {
    return {
      ok: false,
      status: 400,
      codigo: "TIPO_NAO_ENCONTRADO",
      error: "Não foi possível definir o tipo de veículo. Selecione o tipo manualmente.",
    }
  }

  let idVeiculo: number

  if (!veiculoExistente) {
    const dadosVeiculo: Record<string, unknown> = {
      nr_placa: placaFormatada,
      id_tipo_veiculo: tipoVeiculoId,
      fl_mensalista: false,
    }

    if (marca || modelo) dadosVeiculo.nm_modelo = [marca, modelo].filter(Boolean).join(" ")
    if (cor) dadosVeiculo.nm_cor = cor

    const { data: veiculoCriado, error: criacaoError } = await supabase
      .from("veiculo")
      .insert(dadosVeiculo)
      .select()
      .single()

    if (criacaoError || !veiculoCriado) {
      console.error("Erro ao criar veículo:", criacaoError)
      return { ok: false, status: 500, codigo: "ERRO_VEICULO", error: "Falha ao criar veículo" }
    }

    idVeiculo = veiculoCriado.id
  } else {
    idVeiculo = veiculoExistente.id

    const atualizacoes: Record<string, unknown> = {}

    if (tipoInformado !== null && veiculoExistente.id_tipo_veiculo !== tipoInformado) {
      atualizacoes.id_tipo_veiculo = tipoInformado
    }
    if ((marca || modelo) && !veiculoExistente.nm_modelo) {
      atualizacoes.nm_modelo = [marca, modelo].filter(Boolean).join(" ")
    }
    if (cor && !veiculoExistente.nm_cor) {
      atualizacoes.nm_cor = cor
    }

    if (Object.keys(atualizacoes).length > 0) {
      await supabase.from("veiculo").update(atualizacoes).eq("id", idVeiculo)
    }
  }

  const numeroTicket = await gerarNumeroTicketDiario()
  const dataEntrada = obterDataHoraBrasil()

  const { data: ticketCriado, error: ticketError } = await supabase
    .from("ticket")
    .insert({
      nr_ticket: numeroTicket,
      id_veiculo: idVeiculo,
      nr_placa: placaFormatada,
      id_tipo_veiculo: tipoVeiculoId,
      dt_entrada: dataEntrada,
      fl_pago: false,
      ds_foto_url: dados.fotoUrl ?? null,
    })
    .select()
    .single()

  if (ticketError || !ticketCriado) {
    console.error("Erro ao criar ticket:", ticketError)
    return { ok: false, status: 500, codigo: "ERRO_TICKET", error: "Falha ao criar ticket" }
  }

  let ticketFinal = ticketCriado
  let falhaAoSalvarFoto = false

  if (fotoArquivo) {
    const enviada = await salvarFotoDoTicket(numeroTicket, fotoArquivo.bytes, fotoArquivo.mime)

    if (enviada) {
      const { data: ticketComFoto, error: fotoError } = await supabase
        .from("ticket")
        .update({ ds_foto_url: enviada.url })
        .eq("id", ticketCriado.id)
        .select()
        .single()

      if (fotoError || !ticketComFoto) {
        console.error("Erro ao vincular foto ao ticket:", fotoError)
        falhaAoSalvarFoto = true
        await removerFotoDoTicket(enviada.caminho)
      } else {
        ticketFinal = ticketComFoto
      }
    } else {
      falhaAoSalvarFoto = true
    }
  }

  const fotoSalva = Boolean(ticketFinal.ds_foto_url)

  try {
    await supabase.from("historico_operacao").insert({
      tp_operacao: "entrada",
      id_ticket: ticketCriado.id,
      ds_detalhes: {
        placa: placaFormatada,
        tipo_veiculo: tipoVeiculoId,
        ticket: numeroTicket,
        data_entrada: dataEntrada,
        marca,
        modelo,
        cor,
        modo: dados.modo ?? (marca || modelo ? "automatico" : "manual"),
        foto_url: ticketFinal.ds_foto_url ?? null,
      },
    })
  } catch (error) {
    console.error("Erro ao registrar histórico:", error)
  }

  return {
    ok: true,
    ticket: ticketFinal,
    fotoSalva,
    avisoFoto: falhaAoSalvarFoto ? "A entrada foi registrada, mas não foi possível salvar a foto." : null,
  }
}
