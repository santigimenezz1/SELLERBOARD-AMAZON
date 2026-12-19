/**
 * Runs once when the server starts. In production it checks the buyer messages every minute (one light Gmail list
 * call when nothing is new), so their Telegram notice comes within a minute instead of waiting for the 5-minute sync.
 * Not in local development: that server shares the database and would notify too.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NODE_ENV !== "production") return;
  const g = globalThis as unknown as { __relojMensajes?: ReturnType<typeof setInterval> };
  if (g.__relojMensajes) return;
  const { actualizarMensajes } = await import("@/lib/datos/mensajes");
  g.__relojMensajes = setInterval(() => {
    actualizarMensajes().catch((e) => console.error("[mensajes cada minuto]", e));
  }, 60_000);
}
