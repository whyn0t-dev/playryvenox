import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs) {
  return twMerge(clsx(inputs));
}

// Kept for backward compatibility; prefer API_ROOT from lib/api.
export const API_URL = (process.env.REACT_APP_BACKEND_URL || "https://playryvenox.onrender.com").replace(/\/$/, "");