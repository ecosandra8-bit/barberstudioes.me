// Customer accounts (Netlify Identity) for the static pages.
// Rebuild after changing this file:
//   npx esbuild tools/identity/account.src.js --bundle --minify --format=iife --target=es2019 --outfile=public/assets/account.js
import {
  getUser,
  login,
  signup,
  logout,
  handleAuthCallback,
  requestPasswordRecovery,
  updateUser,
  refreshSession,
  onAuthChange,
  AuthError,
  MissingIdentityError,
} from "@netlify/identity";

/** Make sure the nf_jwt cookie holds a valid token before calling the API. */
async function ensureSession() {
  const user = await getUser();
  if (!user) return null;
  try { await refreshSession(); } catch (e) {}
  return user;
}

/** Translate Identity errors to friendly Montenegrin messages. */
function message(err) {
  if (err instanceof MissingIdentityError) return "Prijava trenutno nije dostupna. Pokušajte kasnije.";
  const status = err && err.status;
  const raw = String((err && err.message) || "").toLowerCase();
  if (raw.includes("email not confirmed")) return "Prvo potvrdite email adresu — provjerite inbox (i spam folder).";
  if (raw.includes("already registered") || raw.includes("already exists")) return "Nalog sa ovom email adresom već postoji. Prijavite se.";
  if (raw.includes("password") && (raw.includes("short") || raw.includes("least") || raw.includes("weak"))) return "Lozinka je prekratka (najmanje 8 znakova).";
  if (raw.includes("invalid") && raw.includes("email")) return "Unesite ispravnu email adresu.";
  if (status === 401 || status === 400 || raw.includes("no user found") || raw.includes("invalid_grant")) return "Pogrešan email ili lozinka.";
  if (status === 403) return "Registracija novih naloga trenutno nije moguća.";
  if (status === 422) return "Provjerite email i lozinku (lozinka najmanje 8 znakova).";
  if (status === 429) return "Previše pokušaja. Sačekajte nekoliko minuta i pokušajte ponovo.";
  if (raw.includes("failed to fetch") || raw.includes("network")) return "Nema veze sa serverom. Provjerite internet i pokušajte ponovo.";
  return "Došlo je do greške. Pokušajte ponovo.";
}

window.ESAuth = {
  getUser,
  ensureSession,
  login,
  signup,
  logout,
  handleAuthCallback,
  requestPasswordRecovery,
  updateUser,
  onAuthChange,
  AuthError,
  message,
};
document.dispatchEvent(new Event("esauth:ready"));
