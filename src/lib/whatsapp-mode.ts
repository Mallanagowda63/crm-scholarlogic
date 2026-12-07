"use client";

import { useSyncExternalStore } from "react";

import { whatsappUrl, WHATSAPP_TAB } from "@/lib/phone";

/**
 * Where WhatsApp links open, chosen per browser in the account menu:
 *  - "app": the WhatsApp desktop app. No browser tab at all, so nothing piles up.
 *  - "web": WhatsApp Web. The site doesn't let a tab be reused, so each chat opens a new tab.
 */
export type WhatsAppMode = "app" | "web";

const KEY = "crm-whatsapp-opens";
const EVENT = "crm-whatsapp-mode";

function read(): WhatsAppMode {
  try {
    return window.localStorage.getItem(KEY) === "web" ? "web" : "app";
  } catch {
    return "app";
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function useWhatsAppMode(): WhatsAppMode {
  return useSyncExternalStore(subscribe, read, () => "app");
}

export function setWhatsAppMode(mode: WhatsAppMode) {
  try {
    window.localStorage.setItem(KEY, mode);
  } catch {
    // Storage blocked: the choice lasts until the page reloads.
  }
  window.dispatchEvent(new Event(EVENT));
}

/** The href and target for a WhatsApp link in the chosen mode. */
export function whatsappLink(mode: WhatsAppMode, phone: string, text?: string) {
  if (mode === "web") return { href: whatsappUrl(phone, text), target: WHATSAPP_TAB };
  const app = `whatsapp://send?phone=${phone.replace(/\D/g, "")}`;
  return { href: text ? `${app}&text=${encodeURIComponent(text)}` : app, target: undefined };
}

/** A WhatsApp link that follows the chosen mode. */
export function useWhatsAppLink() {
  const mode = useWhatsAppMode();
  return (phone: string, text?: string) => whatsappLink(mode, phone, text);
}
