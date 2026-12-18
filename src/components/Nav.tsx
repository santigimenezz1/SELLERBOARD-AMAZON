"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

const ENLACES = [
  { href: "/", texto: "Panel" },
  { href: "/productos", texto: "Productos" },
  { href: "/stock", texto: "Stock" },
  { href: "/gastos", texto: "Gastos" },
  { href: "/tendencias", texto: "Tendencias" },
  { href: "/vine", texto: "Vine" },
  // Hidden for now (the page, its data and the weekly load stay as they are): uncomment to show it again.
  // { href: "/palabras-clave", texto: "Palabras clave" },
  { href: "/mensajes", texto: "Mensajes" },
  { href: "/analisis-h10", texto: "Análisis H10" },
  // Tickets live inside «Documentos».
  { href: "/documentos", texto: "Documentos" },
  // Hidden for now, see CON_SUSCRIPCIONES: uncomment to show it again.
  // { href: "/suscripciones", texto: "Suscripciones" },
  { href: "/variantes", texto: "Variantes" },
  { href: "/saldo-retirar", texto: "Saldo a retirar" },
  { href: "/pagos", texto: "Pagos" },
  { href: "/importaciones", texto: "Importaciones" },
  { href: "/pedidos-alibaba", texto: "Pedidos Alibaba" },
  { href: "/cuenta", texto: "Estado de la cuenta" },
] as const;

type Estado = "ok" | "mal" | null;
const esActivo = (href: string, ruta: string) => (href === "/" ? ruta === "/" : ruta.startsWith(href));

/** Orange dot of «Suscripciones» while a payment is within its warning days. */
function PuntoSuscripciones({ href, avisos }: { href: string; avisos: number }) {
  if (href !== "/suscripciones" || !avisos) return null;
  return <span aria-hidden title={avisos === 1 ? "1 pago próximo" : `${avisos} pagos próximos`} className="size-1.5 shrink-0 rounded-full bg-accent-500" />;
}

/**
 * The section just clicked, while it loads: a thin bar under it that shows only after 120 ms (fast changes don't
 * flicker). Must be inside the <Link>.
 */
function Cargando() {
  const { pending } = useLinkStatus();
  return (
    <span
      aria-hidden
      className={`pointer-events-none absolute inset-x-1.5 bottom-0 h-0.5 rounded-full bg-accent-500 transition-opacity delay-[120ms] duration-200 ${pending ? "animate-pulse opacity-100" : "opacity-0 delay-0"}`}
    />
  );
}

/** Green or red dot of «Estado de la cuenta»: every country at 200+ points, or any below. */
function Punto({ href, estadoCuenta }: { href: string; estadoCuenta: Estado }) {
  if (href !== "/cuenta" || !estadoCuenta) return null;
  return (
    <span
      aria-hidden
      title={estadoCuenta === "ok" ? "Todos los países en «Adecuado» (200 puntos o más)" : "Algún país por debajo de 200 puntos"}
      className={`size-1.5 shrink-0 rounded-full ${estadoCuenta === "ok" ? "bg-success" : "bg-danger"}`}
    />
  );
}

/**
 * The full menu, on its own row under the logo, in a single line with no scroll bar: only from 1280 px up, where
 * every section fits (narrower screens use the <MenuMovil> button).
 */
export function Nav({ estadoCuenta, avisosSuscripciones }: { estadoCuenta: Estado; avisosSuscripciones: number }) {
  const ruta = usePathname();
  return (
    <nav className="-mx-2 hidden flex-nowrap items-center justify-between gap-0.5 pb-2 xl:flex">
      {ENLACES.map((e) => {
        const activo = esActivo(e.href, ruta);
        return (
          <Link
            key={e.href}
            href={e.href}
            aria-current={activo ? "page" : undefined}
            className={`relative inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-1.5 text-[13px] transition-colors ${activo ? "bg-white/[0.07] text-ink-100" : "text-ink-400 hover:bg-white/[0.04] hover:text-ink-100"}`}
          >
            <Punto href={e.href} estadoCuenta={estadoCuenta} />
            <PuntoSuscripciones href={e.href} avisos={avisosSuscripciones} />
            {e.texto}
            <Cargando />
          </Link>
        );
      })}
    </nav>
  );
}

/** Hamburger button and the menu it opens under the header, under 1280 px (where the full menu doesn't fit in one line). */
export function MenuMovil({ estadoCuenta, avisosSuscripciones, email }: { estadoCuenta: Estado; avisosSuscripciones: number; email: string | null }) {
  const ruta = usePathname();
  const [abierto, setAbierto] = useState(false);
  const [rutaAbierta, setRutaAbierta] = useState(ruta);
  // Choosing a section closes it.
  if (abierto && rutaAbierta !== ruta) {
    setAbierto(false);
    setRutaAbierta(ruta);
  }

  useEffect(() => {
    if (!abierto) return;
    const tecla = (e: KeyboardEvent) => e.key === "Escape" && setAbierto(false);
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, [abierto]);

  return (
    <div className="xl:hidden">
      <button
        onClick={() => {
          setAbierto(!abierto);
          setRutaAbierta(ruta);
        }}
        aria-expanded={abierto}
        aria-controls="menu-movil"
        aria-label={abierto ? "Cerrar menú" : "Abrir menú"}
        className="flex size-9 items-center justify-center rounded-lg text-ink-300 transition-colors hover:bg-white/[0.06] hover:text-ink-100"
      >
        <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
          {abierto ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
        </svg>
      </button>

      {abierto && (
        <>
          {/* Tapping outside closes it. */}
          <div className="fixed inset-x-0 top-16 bottom-0 z-30 bg-ink-950/60 backdrop-blur-sm" onClick={() => setAbierto(false)} aria-hidden />
          <nav id="menu-movil" className="fixed inset-x-0 top-16 z-40 max-h-[calc(100dvh-4rem)] overflow-y-auto border-b border-white/[0.06] bg-ink-950 px-4 pt-2 pb-4 shadow-soft">
            <ul className="flex flex-col">
              {ENLACES.map((e) => {
                const activo = esActivo(e.href, ruta);
                return (
                  <li key={e.href}>
                    <Link
                      href={e.href}
                      onClick={() => setAbierto(false)}
                      aria-current={activo ? "page" : undefined}
                      className={`relative flex items-center gap-2.5 rounded-lg px-3 py-3 text-[15px] transition-colors ${activo ? "bg-white/[0.07] text-ink-100" : "text-ink-300 hover:bg-white/[0.04] hover:text-ink-100"}`}
                    >
                      <Punto href={e.href} estadoCuenta={estadoCuenta} />
                      <PuntoSuscripciones href={e.href} avisos={avisosSuscripciones} />
                      {e.texto}
                      <Cargando />
                    </Link>
                  </li>
                );
              })}
            </ul>
            {email && <p className="mt-2 truncate border-t border-white/[0.06] px-3 pt-3 text-xs text-ink-500">{email}</p>}
          </nav>
        </>
      )}
    </div>
  );
}
