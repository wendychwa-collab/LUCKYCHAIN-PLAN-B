import pkcs11js from "pkcs11js";
import { decodeRsaOaepSha256 } from "./rsa-oaep.mjs";

export function createSoftHsmDecryptor({ modulePath, pin, keyLabel, tokenLabel }) {
  if (!modulePath || !pin || !keyLabel || !tokenLabel) throw new Error("PKCS#11 module, token PIN, token label and key label are required");
  const pkcs11 = new pkcs11js.PKCS11();
  let initialized = false;
  let session;
  let privateKey;

  function open() {
    try {
      pkcs11.load(modulePath);
      pkcs11.C_Initialize();
      initialized = true;
      const slots = pkcs11.C_GetSlotList(true);
      const slot = slots.find((candidate) => String(pkcs11.C_GetTokenInfo(candidate).label || "").replace(/\0/g, "").trim() === tokenLabel);
      if (!slot) throw new Error("SoftHSM token not found: " + tokenLabel);
      const rawRsaInfo = pkcs11.C_GetMechanismInfo(slot, pkcs11js.CKM_RSA_X_509);
      if ((rawRsaInfo.flags & pkcs11js.CKF_DECRYPT) === 0) throw new Error("PKCS#11 token does not permit raw RSA decryption");
      session = pkcs11.C_OpenSession(slot, pkcs11js.CKF_SERIAL_SESSION);
      pkcs11.C_Login(session, pkcs11js.CKU_USER, pin);
      pkcs11.C_FindObjectsInit(session, [
        { type: pkcs11js.CKA_CLASS, value: pkcs11js.CKO_PRIVATE_KEY },
        { type: pkcs11js.CKA_LABEL, value: keyLabel }
      ]);
      const found = pkcs11.C_FindObjects(session, 2);
      pkcs11.C_FindObjectsFinal(session);
      if (found.length !== 1) throw new Error("Expected exactly one private key with label " + keyLabel + "; found " + found.length);
      privateKey = found[0];
    } catch (error) {
      close();
      throw error;
    }
  }

  function close() {
    try { if (session) pkcs11.C_Logout(session); } catch {}
    try { if (session) pkcs11.C_CloseSession(session); } catch {}
    try { if (initialized) pkcs11.C_Finalize(); } catch {}
    session = undefined;
    privateKey = undefined;
    initialized = false;
  }

  return {
    ready() {
      if (!session || !privateKey) open();
      return true;
    },
    decrypt(wrappedKey) {
      if (!session || !privateKey) open();
      // Keep the RSA private operation inside the token. SoftHSM 2.6.1
      // rejects CKM_RSA_PKCS_OAEP parameters, so request raw RSA (X.509)
      // from the token and decode the OAEP-SHA256 block in this process.
      try {
        pkcs11.C_DecryptInit(session, { mechanism: pkcs11js.CKM_RSA_X_509 }, privateKey);
      } catch (error) {
        throw new Error("PKCS#11 raw RSA C_DecryptInit failed (" + (error.method || "unknown method") + ", code " + (error.code ?? "unknown") + "): " + error.message, { cause: error });
      }
      try {
        const encodedMessage = pkcs11.C_Decrypt(session, Buffer.from(wrappedKey, "base64"), Buffer.alloc(4096));
        try { return decodeRsaOaepSha256(encodedMessage); }
        finally { encodedMessage.fill(0); }
      } catch (error) {
        throw new Error("PKCS#11 raw RSA decrypt or OAEP-SHA256 decoding failed: " + error.message, { cause: error });
      }
    },
    close
  };
}
