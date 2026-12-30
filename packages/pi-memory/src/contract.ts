/** Require a concept ID relative to the memory bundle. */
export function memoryIdMustStayInsideBundle() {
  return {
    code: "CONTRACT_MEMORY_ID_ESCAPE",
    fields: ["id"],
    why: "Concept IDs are relative to the memory bundle. Absolute paths and parent traversal are invalid.",
    violated: ({ id }: Record<string, unknown>) =>
      typeof id === "string" && (
        id.startsWith("/") || id.startsWith("~/") || /^[A-Za-z]:[\\/]/.test(id) ||
        id.split(/[\\/]/).includes("..")
      ),
    message: (args: Record<string, unknown>) =>
      `id=${String(args.id)} is not a bundle-relative concept ID. Use a relative ID such as concepts/xxx` +
      ` without a leading / or .. component. Leave all other fields unchanged and retry.`,
  };
}
