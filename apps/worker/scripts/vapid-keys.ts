import { generateVapidKeys } from "../src/notifier/pusher.js";

/*
 * Prints a VAPID key pair for web push. Run once:
 *   - both lines go into apps/worker/.env (deployed as function secrets);
 *   - VAPID_PUBLIC_KEY also goes to the web app, which subscribes browsers with it.
 * Changing the keys later invalidates every subscription: everyone has to turn alerts on again.
 */
const keys = generateVapidKeys();
console.log(`# Web push keys, created ${new Date().toISOString()}`);
console.log(`VAPID_PUBLIC_KEY=${keys.publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${keys.privateKey}`);
