"use client";

/** Marca o desmarca todas las casillas `tutor` del formulario que la contiene. */
export function SeleccionarTodos() {
  return (
    <label className="inline-flex items-center gap-2 text-[13px] text-[#404040]">
      <input
        type="checkbox"
        className="size-4 accent-brand"
        onChange={(e) => {
          const form = e.currentTarget.form;
          form
            ?.querySelectorAll<HTMLInputElement>('input[name="tutor"]')
            .forEach((c) => (c.checked = e.currentTarget.checked));
        }}
      />
      Seleccionar todos
    </label>
  );
}
