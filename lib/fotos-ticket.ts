import { createClient } from "@supabase/supabase-js"

export const BUCKET_FOTOS_TICKETS = "fotos-tickets"
export const TAMANHO_MAXIMO_FOTO_BYTES = 10 * 1024 * 1024

const EXTENSAO_POR_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
}

export function detectarMimeDaImagem(bytes: Uint8Array): string | null {
  if (bytes.length < 12) return null

  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg"
  }

  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "image/png"
  }

  const riff = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3])
  const webp = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11])
  if (riff === "RIFF" && webp === "WEBP") {
    return "image/webp"
  }

  return null
}

function criarClienteStorage() {
  const supabaseUrl = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!supabaseUrl || !serviceRoleKey) {
    console.error("[foto-ticket] Credenciais de storage ausentes para salvar a foto do ticket")
    return null
  }

  return createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

export interface FotoSalva {
  url: string
  caminho: string
}

async function enviarFotoParaBucket(
  prefixoPasta: string,
  bytes: Uint8Array,
  mime: string,
): Promise<FotoSalva | null> {
  const extensao = EXTENSAO_POR_MIME[mime]
  const cliente = criarClienteStorage()
  if (!extensao || !cliente) return null

  const agora = new Date()
  const ano = agora.getUTCFullYear()
  const mes = String(agora.getUTCMonth() + 1).padStart(2, "0")
  const caminho = `${prefixoPasta}/${ano}/${mes}/${crypto.randomUUID()}.${extensao}`

  const { error } = await cliente.storage.from(BUCKET_FOTOS_TICKETS).upload(caminho, bytes, {
    contentType: mime,
    upsert: false,
  })

  if (error) {
    console.error("[foto-ticket] Erro ao enviar a foto para o storage:", error)
    return null
  }

  const { data } = cliente.storage.from(BUCKET_FOTOS_TICKETS).getPublicUrl(caminho)
  return { url: data.publicUrl, caminho }
}

export function salvarFotoDoTicket(numeroTicket: string, bytes: Uint8Array, mime: string) {
  const ticketSeguro = numeroTicket.replace(/[^A-Za-z0-9_-]/g, "")
  return enviarFotoParaBucket(`tickets/${ticketSeguro}`, bytes, mime)
}

export function salvarFotoDaEntrada(bytes: Uint8Array, mime: string) {
  return enviarFotoParaBucket("entradas", bytes, mime)
}

export function obterCaminhoDaFotoSalva(url: string): string | null {
  const supabaseUrl = (process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").replace(/\/$/, "")
  const prefixo = supabaseUrl ? `${supabaseUrl}/storage/v1/object/public/${BUCKET_FOTOS_TICKETS}/` : ""

  if (!prefixo || !url.startsWith(prefixo)) return null

  const caminho = decodeURIComponent(url.slice(prefixo.length).split("?")[0])
  if (!caminho || caminho.includes("..") || caminho.startsWith("/")) return null

  return caminho
}

export async function removerFotoDoTicket(caminho: string): Promise<void> {
  const cliente = criarClienteStorage()
  if (!cliente) return

  const { error } = await cliente.storage.from(BUCKET_FOTOS_TICKETS).remove([caminho])
  if (error) {
    console.error("[foto-ticket] Erro ao remover foto órfã do storage:", error)
  }
}
