// Wires config + store + executor + outbox + notifier into one gateway (used by server.mjs and sim.mjs).
import { join } from 'node:path';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { DATA_DIR, CONFIG_DIR, loadOrCreateSecret } from './config.mjs';
import { createStore } from './store.mjs';
import { createGateway } from './gateway.mjs';
import { createFakeExecutor, createSolanaExecutor } from './executor.mjs';
import { createOutbox, createNotifier, twilioConfig } from './outbox.mjs';
import { makeLogger } from './redact.mjs';
import { createApiClient } from './api-client.mjs';
import { createBillingLedger } from './billing.mjs';

export function buildApp({ dataDir = DATA_DIR, configDir = CONFIG_DIR, executorKind = process.env.PASAJE_SMS_EXECUTOR || 'fake', log = makeLogger(), clock, api = createApiClient() } = {}) {
  const masterKey = loadOrCreateSecret('master.key', { envVar: 'PASAJE_SMS_MASTER_KEY', dir: configDir });
  const store = createStore({ file: join(dataDir, 'store.json'), masterKey });
  const executor = executorKind === 'solana' ? createSolanaExecutor() : createFakeExecutor({ clock });
  if (executor.kind === 'fake') { // demo chain state shared by sim.mjs and server.mjs (data dir, never git)
    const chainFile = join(dataDir, 'fake-chain.json');
    if (existsSync(chainFile)) executor.load(JSON.parse(readFileSync(chainFile, 'utf8')));
    executor.persist = () => writeFileSync(chainFile, JSON.stringify(executor.snapshot()), { mode: 0o600 });
    const pay = executor.payFare.bind(executor);
    executor.payFare = async (a) => { try { return await pay(a); } finally { executor.persist(); } };
  }
  const outbox = createOutbox({ log, twilio: twilioConfig(process.env, configDir) });
  const notifier = createNotifier({ log, clock });
  const gateway = createGateway({ store, executor, outbox, notifier, api, log, clock });
  const billing = createBillingLedger({ file: join(dataDir, 'provider-commissions.jsonl'), log });
  return { store, executor, outbox, notifier, gateway, billing, api, log, billingSecret: () => loadOrCreateSecret('aggregator-billing.secret', { envVar: 'AGG_BILLING_SECRET', dir: configDir }), webhookSecret: () => loadOrCreateSecret('webhook.secret', { envVar: 'SMS_WEBHOOK_SECRET', dir: configDir }), enrollToken: () => loadOrCreateSecret('enroll.token', { envVar: 'PASAJE_SMS_ENROLL_TOKEN', dir: configDir }) };
}
