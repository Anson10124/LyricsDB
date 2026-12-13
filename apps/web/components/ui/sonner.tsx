"use client";

import { Toaster as Sonner, ToasterProps } from "sonner";

// The site is dark only
const Toaster = ({ ...props }: ToasterProps) => {
  return (
    <Sonner
      theme="dark"
      className="toaster group"
      toastOptions={{
        classNames: {
          toast:
            "group toast font-sans group-[.toaster]:rounded-(--site-card-r) group-[.toaster]:border-0 group-[.toaster]:bg-popover group-[.toaster]:text-foreground group-[.toaster]:shadow-2xl group-[.toaster]:shadow-black/50 group-[.toaster]:ring-1 group-[.toaster]:ring-white/8",
          title: "font-bold",
          description: "group-[.toast]:text-muted-foreground",
          icon: "group-[.toast]:text-allo-green",
          actionButton:
            "group-[.toast]:rounded-full! group-[.toast]:bg-primary! group-[.toast]:px-3.5! group-[.toast]:font-bold! group-[.toast]:text-primary-foreground!",
          cancelButton:
            "group-[.toast]:rounded-full! group-[.toast]:bg-muted group-[.toast]:text-muted-foreground",
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
