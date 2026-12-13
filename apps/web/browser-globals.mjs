// Runtime providers shared by the development optimizer and production bundler.
// This imports no Node crypto implementation and does not replace Web Crypto.
import { Buffer } from 'buffer/';
import process from 'process/browser.js';
const global = globalThis;
export { Buffer, process, global };
