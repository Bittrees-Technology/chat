import { Buffer as NamedBuffer } from 'node:buffer';
import buffer from 'buffer/';
import browserProcess from 'node:process';
import util from 'node:util';
import { Readable } from 'stream';
import { EventEmitter } from 'node:events';
const emitter = new EventEmitter();
const events = [];
emitter.on('message', value => events.push(value));
emitter.emit('message', 'chat');
const stream = new Readable({ read() {} });
stream.push('hello'); stream.push(null);
globalThis.chatShimProbe = {
  text: Buffer.from('Chat ✓').toString('utf8'),
  namedBufferMatches: NamedBuffer === Buffer && buffer.Buffer === Buffer,
  processMatches: browserProcess === process && process.browser === true,
  globalMatches: global === globalThis,
  formatted: util.format('%s %d', events[0], 2),
  stream: stream.read().toString(),
  nextTick: false,
};
process.nextTick(() => { globalThis.chatShimProbe.nextTick = true; });
