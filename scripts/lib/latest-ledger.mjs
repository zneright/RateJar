// Prints the latest Testnet ledger sequence (for allowance expirations).
import { rpc } from "@stellar/stellar-sdk";

const server = new rpc.Server(process.env.STELLAR_RPC_URL || "https://soroban-testnet.stellar.org");
const { sequence } = await server.getLatestLedger();
process.stdout.write(String(sequence));
