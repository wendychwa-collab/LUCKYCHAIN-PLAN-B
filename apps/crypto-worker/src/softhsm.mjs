import pkcs11js from "pkcs11js";

export function createSoftHsmDecryptor({ modulePath, pin, keyLabel }) {
  if (!modulePath || !pin || !keyLabel) throw new Error("PKCS#11 module, token PIN and key label are required");
  const pkcs11 = new pkcs11js.PKCS11();
  let initialized = false;
  let session;
  let privateKey;

  function open() {
    pkcs11.load(modulePath);
    pkcs11.C_Initialize();
    initialized = true;
    const slots = pkcs11.C_GetSlotList(true);
    if (!slots.length) throw new Error("No initialized SoftHSM token was found");
    session = pkcs11.C_OpenSession(slots[0], pkcs11js.CKF_SERIAL_SESSION);
    pkcs11.C_Login(session, pkcs11js.CKU_USER, pin);
    pkcs11.C_FindObjectsInit(session, [
      { type: pkcs11js.CKA_CLASS, value: pkcs11js.CKO_PRIVATE_KEY },
      { type: pkcs11js.CKA_LABEL, value: Buffer.from(keyLabel, "utf8") }
    ]);
    const found = pkcs11.C_FindObjects(session, 2);
    pkcs11.C_FindObjectsFinal(session);
    if (found.length !== 1) throw new Error("Expected exactly one private key with label " + keyLabel + "; found " + found.length);
    privateKey = found[0];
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
    decrypt(wrappedKey) {
      if (!session || !privateKey) open();
      const mechanism = {
        mechanism: pkcs11js.CKM_RSA_PKCS_OAEP,
        params: {
          hashAlg: pkcs11js.CKM_SHA256,
          mgf: pkcs11js.CKG_MGF1_SHA256,
          source: pkcs11js.CKZ_DATA_SPECIFIED,
          sourceData: Buffer.alloc(0)
        }
      };
      pkcs11.C_DecryptInit(session, mechanism, privateKey);
      return pkcs11.C_Decrypt(session, Buffer.from(wrappedKey, "base64"));
    },
    close
  };
}
