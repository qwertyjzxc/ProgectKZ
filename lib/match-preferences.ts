"use client";

import { useSyncExternalStore } from "react";

export const thresholds = [60, 75, 90] as const;
type Preferences = { threshold: number; alerts: boolean };
type ProfileId = number | undefined;
const defaults: Preferences = { threshold: 60, alerts: true };
const changeEvent = "crm:match-preferences";

function storageKey(id: ProfileId) {
  return "crm:matches:" + id;
}

function snapshot(id: ProfileId) {
  try {
    return id ? localStorage.getItem(storageKey(id)) : null;
  } catch {
    return null;
  }
}

function parse(raw: string | null): Preferences {
  if (!raw) return defaults;
  try {
    const value = JSON.parse(raw);
    return {
      threshold: thresholds.includes(value.threshold) ? value.threshold : defaults.threshold,
      alerts: value.alerts !== false,
    };
  } catch {
    return defaults;
  }
}

function subscribe(refresh: () => void) {
  window.addEventListener("storage", refresh);
  window.addEventListener(changeEvent, refresh);
  return () => {
    window.removeEventListener("storage", refresh);
    window.removeEventListener(changeEvent, refresh);
  };
}

export function useMatchPreferences(id: ProfileId) {
  return parse(useSyncExternalStore(subscribe, () => snapshot(id), () => null));
}

export function saveMatchPreferences(id: number, preferences: Preferences) {
  localStorage.setItem(storageKey(id), JSON.stringify(preferences));
  window.dispatchEvent(new Event(changeEvent));
}
