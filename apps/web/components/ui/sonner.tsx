"use client";

import { Toaster as Sonner, ToasterProps } from "sonner";
import { AlertTriangle, Check, Info, Loader2, X } from "lucide-react";

/** A candy bubble holding the toast's icon, coloured by `--toast-accent` */
function Bubble({ children }: { children: React.ReactNode }) {
  return (
    <span className="toast-bubble flex size-8 items-center justify-center rounded-full bg-(--toast-accent) text-black">
      {children}
    </span>
  );
}

// The site is dark only. Toasts follow the buttons: pills and cards with
// candy accents, round letters, and a bouncy entrance (see globals.css)
const Toaster = ({ ...props }: ToasterProps) => {
  return (
    <Sonner
      theme="dark"
      className="toaster group"
      icons={{
        success: (
          <Bubble>
            <Check className="size-4.5" strokeWidth={3.5} />
          </Bubble>
        ),
        error: (
          <Bubble>
            <X className="size-4.5" strokeWidth={3.5} />
          </Bubble>
        ),
        warning: (
          <Bubble>
            <AlertTriangle className="size-4.5" strokeWidth={3} />
          </Bubble>
        ),
        info: (
          <Bubble>
            <Info className="size-4.5" strokeWidth={3} />
          </Bubble>
        ),
        loading: (
          <Bubble>
            <Loader2 className="size-4.5 animate-spin" strokeWidth={3} />
          </Bubble>
        ),
      }}
      toastOptions={{
        classNames: {
          toast:
            "group toast font-sans [--toast-accent:var(--allo-yellow)] data-[type=success]:[--toast-accent:var(--allo-green)] data-[type=error]:[--toast-accent:var(--allo-pink)] data-[type=warning]:[--toast-accent:var(--allo-orange)] data-[type=info]:[--toast-accent:var(--allo-sky)] gap-3! rounded-[28px]! border-0! bg-card! p-3! pr-4! text-foreground! shadow-2xl! shadow-black/50! ring-1! ring-white/10!",
          icon: "size-8! m-0!",
          title: "font-round text-[15px]! font-bold!",
          description: "group-[.toast]:text-muted-foreground font-medium!",
          actionButton:
            "rond-hover group-[.toast]:h-9! group-[.toast]:rounded-full! group-[.toast]:bg-primary! group-[.toast]:px-4! group-[.toast]:text-[13px]! group-[.toast]:font-bold! group-[.toast]:text-primary-foreground! hover:brightness-105 active:scale-95 transition-[transform,filter]",
          cancelButton:
            "group-[.toast]:h-9! group-[.toast]:rounded-full! group-[.toast]:bg-white/10! group-[.toast]:px-4! group-[.toast]:font-bold! group-[.toast]:text-foreground!",
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
