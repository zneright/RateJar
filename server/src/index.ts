import { config, contractsConfigured } from "./config.js";
import { restoreDatabase, startDatabaseBackups } from "./dbBackup.js";
import { installRpcRetry } from "./rpcRetry.js";

// Ride out a busy public Testnet RPC instead of failing the first request.
installRpcRetry();

// On a host without a disk, bring back the last database snapshot before the
// database (and everything that uses it) is opened.
const restored = await restoreDatabase();
if (restored !== "off") console.log(`[backup] database: ${restored}`);

const [{ createApp }, { startBackgroundJobs }, { db }] = await Promise.all([
  import("./app.js"),
  import("./keeper.js"),
  import("./db.js"),
]);

const app = createApp();

app.listen(config.port, () => {
  console.log(`RateJar server on http://localhost:${config.port}`);
  if (!contractsConfigured()) {
    console.log("Contracts not configured yet: run scripts/deploy-testnet.sh (keeper and relay stay off).");
  }
  if (config.enableDemoControls) {
    console.log("Demo controls ENABLED: simulated FX spikes, stale feed and receipt tampering are available.");
  }
  startBackgroundJobs();
  startDatabaseBackups(db);
});
