import { generateVaultKeys } from "../src/index.js";

/*
 * Prints a fresh key pair. Run once, then:
 *   - CREDENTIALS_PRIVATE_KEY goes into apps/worker/.env (deployed as a Neon Function secret).
 *   - CREDENTIALS_PUBLIC_KEY goes to the web app. It can seal passwords but never read them.
 * Never commit the private key. Losing it means every student has to sign in again.
 */
const keys = generateVaultKeys();
console.log(`# Vault key ${keys.keyId}, created ${new Date().toISOString()}`);
console.log(`CREDENTIALS_PUBLIC_KEY=${keys.publicKey}`);
console.log(`CREDENTIALS_PRIVATE_KEY=${keys.privateKey}`);
