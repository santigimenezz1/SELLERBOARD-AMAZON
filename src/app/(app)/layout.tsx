import { requireUser } from "@/lib/auth/session";
import { Logo } from "@/components/Logo";
import { LogoutButton } from "@/components/LogoutButton";
import { MenuMovil, Nav } from "@/components/Nav";
// import { ContadorConsumo } from "@/components/ContadorConsumo";
import { resumenEstadoCuenta } from "@/lib/datos/estadoCuenta";
import { listarSuscripciones } from "@/lib/datos/suscripciones";
import { CON_SUSCRIPCIONES, porVencer } from "@/lib/datos/suscripcionesCalc";
import { diaMadrid } from "@/lib/datos/fechas";
import { RefrescoAutomatico } from "@/components/RefrescoAutomatico";
import { RenovarSesion } from "@/components/RenovarSesion";
import { Chat } from "@/components/chat/Chat";

/** «Pregunta a tu app» hidden for now: set to true to show the data chat again. */
const CON_CHAT = false;

// Every page here depends on the signed-in user and live data: never pre-render them at build time. Without this
// the build tries to, and each attempt loads the whole order history from Firestore (thousands of reads per build
// or deploy) before giving up on the session cookie.
export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const user = await requireUser();
  // A guest (accesos.ts): the owner's sections show empty (demo); no data chat, nothing of the owner's.
  const invitado = user.rol === "invitado";
  // Colours the «Estado de la cuenta» menu item (from memory after the first load).
  const estadoCuenta = invitado ? null : await resumenEstadoCuenta().catch(() => null);
  // Orange dot on «Suscripciones» while a payment is close (from memory after the first load).
  const avisosSuscripciones = !invitado && CON_SUSCRIPCIONES ? porVencer(await listarSuscripciones().catch(() => []), diaMadrid(new Date())).length : 0;

  return (
    <div className="flex min-h-full flex-1 flex-col">
      <header className="sticky top-0 z-30 border-b border-white/[0.05] bg-ink-950/70 backdrop-blur-xl">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex h-16 items-center justify-between gap-3">
            <Logo />
            <div className="flex shrink-0 items-center gap-2 sm:gap-3">
              {/* TEMPORARY: Firestore usage while testing the free-plan consumption. Hidden: next to the full menu it no
                  longer fits in the header (max 1280 px). Uncomment it and its import to show it again. */}
              {/* <ContadorConsumo /> */}
              <LogoutButton />
              {/* Under 1280 px: a hamburger opens the menu. */}
              <MenuMovil estadoCuenta={estadoCuenta} avisosSuscripciones={avisosSuscripciones} email={user.email ?? null} />
            </div>
          </div>
          {/* From 1280 px up: the full menu on its own row under the logo, in one line. */}
          <Nav estadoCuenta={estadoCuenta} avisosSuscripciones={avisosSuscripciones} />
        </div>
      </header>
      {!invitado && <RefrescoAutomatico />}
      <RenovarSesion />
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6 lg:px-8">{children}</main>
      {/* «Pregunta a tu app»: the data chat, on every page (not for guests: it reads the owner's data). */}
      {CON_CHAT && !invitado && <Chat />}
    </div>
  );
}
