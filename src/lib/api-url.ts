/**
 * Base URL of the FastAPI palette backend (backend/palette_api.py).
 * Trailing slashes are stripped so `${API_URL}/color-of-the-day` can never
 * become `...onrender.com//color-of-the-day` (double slash).
 */
const raw =
  (import.meta.env["VITE_PALETTE_API_URL"] as string | undefined) ||
  "http://localhost:8000";

export const API_URL = raw.trim().replace(/\/+$/, "");
