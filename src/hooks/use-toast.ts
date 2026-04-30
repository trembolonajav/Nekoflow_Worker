// Shim: redireciona o legacy use-toast (estilo radix) para sonner.
import { toast as sonnerToast } from "sonner";

type LegacyToast = {
  title?: string;
  description?: string;
  variant?: "default" | "destructive";
};

function call(arg: LegacyToast | string) {
  if (typeof arg === "string") return sonnerToast(arg);
  const { title, description, variant } = arg;
  const msg = title ?? description ?? "";
  const opts = title && description ? { description } : undefined;
  if (variant === "destructive") return sonnerToast.error(msg, opts);
  return sonnerToast(msg, opts);
}

export const toast = Object.assign(call, sonnerToast);
export const useToast = () => ({ toast, dismiss: sonnerToast.dismiss });
