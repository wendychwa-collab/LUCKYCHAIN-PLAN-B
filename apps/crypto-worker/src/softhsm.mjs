import pkcs11js from "pkcs11js";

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
      const mechanism = {
        mechanism: pkcs11js.CKM_RSA_PKCS_OAEP,
        parameter: {
          type: pkcs11js.CK_PARAMS_RSA_OAEP,
          hashAlg: pkcs11js.CKM_SHA256,
          mgf: pkcs11js.CKG_MGF1_SHA256,
          // CKZ_DATA_SPECIFIED is defined by PKCS#11 as 0x00000001.
          // pkcs11js does not export this constant, so use the specification value.
          source: 0x00000001,
          sourceData: null
        }
      };
      try {
        pkcs11.C_DecryptInit(session, mechanism, privateKey);
      } catch (error) {
        throw new Error("PKCS#11 C_DecryptInit failed (" + (error.method || "unknown method") + ", code " + (error.code ?? "unknown") + "): " + error.message, { cause: error });
      }
      try {
        return pkcs11.C_Decrypt(session, Buffer.from(wrappedKey, "base64"), Buffer.alloc(4096));
      } catch (error) {
        throw new Error("PKCS#11 C_Decrypt failed (" + (error.method || "unknown method") + ", code " + (error.code ?? "unknown") + "): " + error.message, { cause: error });
      }
    },
    close
  };
}
