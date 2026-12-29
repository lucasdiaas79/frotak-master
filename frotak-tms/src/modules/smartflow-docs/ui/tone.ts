import type { DocTone } from "@/modules/smartflow-docs/domain/microstatus";

// Mesmos tons da Central de Fretes (TONE_CLASS da GestaoFrotaPage), com vermelho para rejeicao.
export const DOC_TONE_CLASS: Record<DocTone, string> = {
  danger: "border-destructive/35 bg-destructive/10 text-destructive",
  warning: "border-warning/30 bg-warning/10 text-warning",
  info: "border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300",
  success: "border-success/25 bg-success/10 text-success",
  muted: "border-border bg-muted/50 text-muted-foreground",
};

export const DOC_TONE_DOT: Record<DocTone, string> = {
  danger: "bg-destructive",
  warning: "bg-warning",
  info: "bg-blue-500",
  success: "bg-success",
  muted: "bg-muted-foreground/40",
};
