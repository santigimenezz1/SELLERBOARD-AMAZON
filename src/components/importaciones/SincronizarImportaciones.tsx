"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Spinner } from "@/components/Spinner";

/** Looks in Amazon for new shipments from China and adds them as imports. */
export function SincronizarImportaciones() {
  const router = useRouter();
  const [estado, setEstado] = useState<{ tipo: "idle" | "cargando" } | { tipo: "ok"; nuevas: number } | { tipo: "error"; msg: string }>({ tipo: "idle" });

  async function sincronizar() {
    setEstado({ tipo: "cargando" });
    try {
      const res = await fetch("/api/importaciones/sincronizar", { method: "POST" });
      const body = (await res.json().catch(() => ({}))) as { error?: string; nuevas?: number };
      if (!res.ok) throw new Error(body.error ?? `Error ${res.status}`);
      setEstado({ tipo: "ok", nuevas: body.nuevas ?? 0 });
      router.refresh();
    } catch (e) {
      setEstado({ tipo: "error", msg: e instanceof Error ? e.message : "Error" });
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      <button
        onClick={sincronizar}
        disabled={estado.tipo === "cargando"}
        className="inline-flex h-9 items-center gap-2 rounded-lg border border-white/[0.1] px-3.5 text-sm text-ink-300 hover:border-white/[0.2] hover:text-ink-100 disabled:cursor-wait disabled:opacity-60"
      >
        {estado.tipo === "cargando" ? <Spinner tamano="sm" /> : <span aria-hidden>↻</span>}
        {estado.tipo === "cargando" ? "Buscando importaciones…" : "Sincronizar"}
      </button>
      <span aria-live="polite" className="text-xs">
        {estado.tipo === "ok" && (
          <span className={estado.nuevas ? "text-success" : "text-ink-400"}>
            {estado.nuevas === 0 ? "No hay importaciones nuevas" : estado.nuevas === 1 ? "1 importación nueva" : `${estado.nuevas} importaciones nuevas`}
          </span>
        )}
        {estado.tipo === "error" && <span className="text-danger">{estado.msg}</span>}
      </span>
    </div>
  );
}
