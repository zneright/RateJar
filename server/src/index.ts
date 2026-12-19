import { createApp } from "./app.js";
import { config, contractsConfigured } from "./config.js";
import { startBackgroundJobs } from "./keeper.js";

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
});
