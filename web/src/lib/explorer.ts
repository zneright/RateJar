// Stellar Expert link builders (no SDK import, so pages stay light).

export const TESTNET = {
  rpcUrl: "https://soroban-testnet.stellar.org",
  networkPassphrase: "Test SDF Network ; September 2015",
  explorerBase: "https://stellar.expert/explorer/testnet",
} as const;

export const explorer = {
  tx: (hash: string) => `${TESTNET.explorerBase}/tx/${hash}`,
  contract: (id: string) => `${TESTNET.explorerBase}/contract/${id}`,
  account: (id: string) => `${TESTNET.explorerBase}/account/${id}`,
};

/** True when this browser can create a passkey (WebAuthn with a platform authenticator). */
export async function passkeySupported(): Promise<boolean> {
  if (typeof window === "undefined" || !window.PublicKeyCredential) return false;
  try {
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

/** The passkey wallet module (Stellar SDK + smart-account-kit), loaded on first use. */
export const loadWallet = () => import("./stellar");
