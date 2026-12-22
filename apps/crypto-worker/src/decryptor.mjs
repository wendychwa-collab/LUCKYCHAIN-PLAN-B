import { createSoftHsmDecryptor } from "./softhsm.mjs";

// Stable decryptor contract for the Worker. Phase 1 deliberately supports
// SoftHSM2 only. A future PKCS#11 provider can be added behind this factory
// without changing manifest verification, queue processing, or release logic.
export function createDecryptor(config = {}) {
  const backend = String(process.env.KEY_BACKEND || "softhsm").toLowerCase();
  if (backend === "softhsm") return createSoftHsmDecryptor(config);
  throw new Error("Unsupported key backend: " + backend + ". Phase 1 supports softhsm only.");
}
