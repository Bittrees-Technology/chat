import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { privateKeyToAccount } from "viem/accounts";
import { keccak256, stringToHex } from "viem";
import { syncGrantMessage, syncWriteMessage, syncRevokeDeviceMessage, syncRevokeAllMessage } from "../../packages/core/src/syncAuth";
const account = privateKeyToAccount(`0x${"3".repeat(64)}`);
const device = privateKeyToAccount(`0x${"4".repeat(64)}`);
const service = "https://chirpy.example/api/usersync";
let handler; let records: Map<string,string>; let storageDown;
let storageFault = ""; let commitBeforeFailure = false;
function faultReply() {
  if (storageFault === "timeout") throw new DOMException("PRIVATE_PROVIDER_SENTINEL", "TimeoutError");
  if (storageFault === "generic") return new Response(JSON.stringify({error:"PRIVATE_PROVIDER_SENTINEL"}),{status:503});
  if (storageFault === "ambiguous") return new Response(JSON.stringify({error:"ERR DB capacity quota exceeded",result:[1]}));
  return new Response(JSON.stringify({error:"ERR DB capacity quota exceeded"}),{status:storageFault === "quota-2xx" ? 200 : 503});
}
beforeEach(async () => {
  vi.resetModules(); records = new Map(); storageDown = false; storageFault = ""; commitBeforeFailure = false;
  vi.stubEnv("KV_REST_API_URL", "https://kv.example"); vi.stubEnv("KV_REST_API_TOKEN", "test"); vi.stubEnv("CHIRPY_SYNC_SERVICE_URL", service);
  vi.stubGlobal("fetch", vi.fn(async (_url, options) => {
    if (storageDown) return { ok: false, status: 503 };
    const cmd = JSON.parse(options.body); let result;
    if (cmd[0] === "EVAL" && storageFault && !commitBeforeFailure) return faultReply();
    if (cmd[0] === "MGET") result = cmd.slice(1).map((key) => records.get(key) ?? null);
    else if (cmd[0] === "EVAL") {
      const count = Number(cmd[2]); const keys = cmd.slice(3, 3 + count); const args = cmd.slice(3 + count);
      if (count === 4) {
        expect(cmd[1]).toContain("redis.call('EXISTS', KEYS[3])");
        const epoch = Number(records.get(keys[1]) ?? 0);
        const current = JSON.parse(records.get(keys[3]) ?? records.get(keys[0]) ?? '{}'); const revision = current.revision ?? 0;
        if (epoch !== Number(args[2]) || records.has(keys[2])) result = [-1, epoch];
        else if ((records.get(keys[3]) ?? '') !== args[8] || !records.has(keys[3]) && (records.get(keys[0]) ?? '') !== args[4] || revision !== Number(args[0])) result = [0, revision];
        else if (Number(args[7]) < Number(args[6])) result = [-3, Number(args[6])];
        else { records.set(Number(args[7]) === 2 ? keys[3] : keys[0], args[1]); result = [1, revision + 1]; }
      } else {
        const epoch = Number(records.get(keys[0]) ?? 0);
        if (epoch !== Number(args[0])) result = [0, epoch];
        else if (count === 1) { records.set(keys[0], String(epoch + 1)); result = [1, epoch + 1]; }
        else { records.set(keys[1], '1'); result = [1, epoch]; }
      }
    } else throw new Error("Expected atomic EVAL or MGET");
    if (cmd[0] === "EVAL" && storageFault) return faultReply();
    return new Response(JSON.stringify({ result }));
  }));
  handler = (await import("../../api/usersync.js")).default;
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
async function grant(overrides = {}) {
  const value = { version: 2 as const, service, address: account.address, device: device.address, epoch: 0, issuedAt: Date.now(), expiresAt: Date.now() + 3_600_000, ...overrides };
  return { ...value, signature: await account.signMessage({ message: syncGrantMessage(value) }) };
}
async function write(blob = "encrypted", expectedRevision = 0, authorization?: any) {
  authorization ??= await grant();
  return { action: "write", address: account.address, authorization, blob, expectedRevision, signature: await device.signMessage({ message: syncWriteMessage(authorization, expectedRevision, keccak256(stringToHex(blob))) }) };
}
async function call(body = {}, method = "POST", extraHeaders = {}) {
  const res = { code: 0, body: null as any, setHeader() {}, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
  await handler({ method, headers: { "content-type": "application/json", ...extraHeaders }, query: { address: account.address }, body }, res); return res;
}
it("allows only one of two writes at a revision and rejects captured write replay", async () => {
  const first = await write("first"); const second = await write("second");
  const results = await Promise.all([call(first), call(second)]);
  expect(results.map((r) => r.code).sort()).toEqual([200,409]);
  expect((await call(first)).code).toBe(409);
  expect((await call(await write("merged", 1))).code).toBe(200);
});
it.each(["blob", "expectedRevision", "signature"])("rejects tampering with %s", async (field) => {
  const request = await write();
  request[field] = field === "blob" ? "modified" : field === "expectedRevision" ? 1 : await account.signMessage({ message: "wrong key" });
  expect((await call(request)).code).toBe(401);
  expect(records.size).toBe(0);
});
it.each([{ service: "https://other.example/api/usersync" }, { issuedAt: Date.now() - 10_000, expiresAt: Date.now() - 1 }, { expiresAt: Date.now() + 48 * 3_600_000 }, { address: device.address }])("rejects wrong-service, expired, overlong and wrong-wallet grants %#", async (overrides) => {
  expect((await call(await write("blob", 0, await grant(overrides)))).code).toBe(401);
  expect(records.size).toBe(0);
});
it("revokes one device grant and atomically rejects its later write", async () => {
  const authorization = await grant();
  const revoke = { action: "revoke-device", address: account.address, authorization, signature: await device.signMessage({ message: syncRevokeDeviceMessage(authorization) }) };
  expect((await call(revoke)).code).toBe(200);
  expect((await call(await write("denied", 0, authorization))).code).toBe(403);
});
it("revoke-all invalidates prior grants and cannot be replayed against a fresh epoch", async () => {
  const authorization = await grant(); const expiresAt = Date.now() + 60_000;
  const revoke = { action: "revoke-all", address: account.address, epoch: 0, expiresAt, signature: await account.signMessage({ message: syncRevokeAllMessage(service, account.address, 0, expiresAt) }) };
  expect((await call(revoke)).code).toBe(200);
  expect((await call(await write("denied", 0, authorization))).code).toBe(403);
  expect((await call(revoke)).code).toBe(409);
  expect((await call(await write("new", 0, await grant({ epoch: 1 })))).code).toBe(200);
});
it("rejects v1 signatures and uses server timestamps", async () => {
  expect((await call({ address: account.address, blob: "old", signature: await account.signMessage({ message: "Chirpy sync — authorize device writes (v1)" }) })).code).toBe(401);
  expect((await call({ ...await write(), updatedAt: 99999999999999 })).code).toBe(200);
  expect((await call({}, "GET")).body.updatedAt).toBeLessThan(99999999999999);
});
it("reports storage outages without treating them as empty records", async () => {
  storageDown = true;
  expect((await call({}, "GET")).code).toBe(503);
  expect((await call(await write())).code).toBe(503);
  expect(records.size).toBe(0);
});

it("allows configured native preflight but still requires signed writes", async () => {
  vi.stubEnv("CHIRPY_SYNC_ALLOWED_ORIGINS", "tauri://localhost");
  expect((await call({}, "OPTIONS", { origin: "tauri://localhost", "access-control-request-method": "POST", "access-control-request-headers": "content-type" })).code).toBe(204);
  expect(fetch).not.toHaveBeenCalled();
  expect((await call({ address: account.address, action: "write" }, "POST", { origin: "tauri://localhost" })).code).toBe(401);
  expect(records.size).toBe(0);
  expect((await call(await write(), "POST", { origin: "tauri://localhost" })).code).toBe(200);
  expect((await call(await write("blocked", 1), "POST", { origin: "https://evil.test" })).code).toBe(403);
});

it("adds migration origins without replacing existing native access or changing signed identity", async () => {
  vi.stubEnv("CHIRPY_SYNC_ALLOWED_ORIGINS", "tauri://localhost");
  vi.stubEnv("CHIRPY_SYNC_MIGRATION_ORIGINS", "https://chat.example");
  for (const origin of ["tauri://localhost", "https://chat.example", "https://chirpy.example"]) {
    expect((await call({}, "OPTIONS", { origin, "access-control-request-method": "POST" })).code).toBe(204);
  }
  expect((await call({}, "GET", { origin: "https://chat.example" })).body.service).toBe(service);
  expect((await call({ address: account.address, action: "write" }, "POST", { origin: "https://chat.example" })).code).toBe(401);
  expect((await call(await write("wrong", 0, await grant({ service: "https://chat.example/api/usersync" })), "POST", { origin: "https://chat.example" })).code).toBe(401);
  expect((await call(await write(), "POST", { origin: "https://chat.example.evil.test" })).code).toBe(403);
  expect(records.size).toBe(0);
  expect((await call(await write(), "POST", { origin: "https://chat.example" })).code).toBe(200);
  vi.stubEnv("CHIRPY_SYNC_MIGRATION_ORIGINS", "");
  expect((await call({}, "GET", { origin: "https://chat.example" })).code).toBe(403);
  expect((await call({}, "GET", { origin: "tauri://localhost" })).code).toBe(200);
});

it("rejects malformed migration configuration before accessing storage", async () => {
  vi.stubEnv("CHIRPY_SYNC_MIGRATION_ORIGINS", "*");
  expect((await call({}, "GET")).code).toBe(503);
  expect(fetch).not.toHaveBeenCalled();
});

const upgradedBlob = () => JSON.stringify({version:1,algorithm:'AES-GCM',kdf:'HKDF-SHA-256',address:account.address,iv:Buffer.alloc(12).toString('base64'),ciphertext:Buffer.alloc(16).toString('base64'),updatedAt:1,payloadVersion:2});
it('advertises supported formats while preserving legacy writes, then rejects a downgrade even with a fresh valid signature',async()=>{
  expect((await call({},'GET')).body).toMatchObject({minPayloadVersion:1,payloadVersions:[1,2],authVersion:2});
  expect((await call(await write('legacy'))).code).toBe(200);
  const upgraded = await call(await write(upgradedBlob(),1)); expect(upgraded.code).toBe(200); expect(upgraded.body.minPayloadVersion).toBe(2);
  expect((await call({},'GET')).body).toMatchObject({minPayloadVersion:2,revision:2,blob:upgradedBlob()});
  const old=await call(await write('legacy would resurrect deletion',2));expect(old.code).toBe(426);expect(old.body.minPayloadVersion).toBe(2);
  expect((await call({},'GET')).body).toMatchObject({minPayloadVersion:2,revision:2,blob:upgradedBlob()});
});
it('the marker is signed and an unsigned request hint cannot upgrade the store',async()=>{
  const request=await write(upgradedBlob());request.blob=request.blob.replace('"payloadVersion":2','"payloadVersion":1');expect((await call(request)).code).toBe(401);
  expect((await call({...await write('legacy'),payloadVersion:2,minPayloadVersion:2})).code).toBe(200);
  expect((await call({},'GET')).body.minPayloadVersion).toBe(1);
});
it('does not advance the floor for stale, malformed, unsupported or revoked upgrade requests',async()=>{
  expect((await call(await write('legacy'))).code).toBe(200);
  expect((await call(await write(upgradedBlob(),0))).code).toBe(409);
  expect((await call(await write(upgradedBlob().replace('"payloadVersion":2','"payloadVersion":3'),1))).code).toBe(400);
  const authorization=await grant();expect((await call({action:'revoke-device',address:account.address,authorization,signature:await device.signMessage({message:syncRevokeDeviceMessage(authorization)})})).code).toBe(200);
  expect((await call(await write(upgradedBlob(),1,authorization))).code).toBe(403);
  expect((await call({},'GET')).body).toMatchObject({minPayloadVersion:1,revision:1,blob:'legacy'});
});
it('preserves unknown/corrupt stored records on reads and authenticated writes',async()=>{
  const key='chirpy:usersync:'+account.address.toLowerCase(),raw='{"blob":"legacy","updatedAt":0,"revision":0,"minPayloadVersion":99}';records.set(key,raw);
  expect((await call({},'GET')).code).toBe(503);expect((await call(await write())).code).toBe(503);expect(records.get(key)).toBe(raw);
});

it.each([1,2])('preserves signing-address spelling during v%s upgrade or later writes',async version=>{
 const owner=account.address.toLowerCase(),legacyKey=`chirpy:usersync:${owner}`,upgradedKey=`chirpy:usersync:payload-v2:${owner}`;
 const envelope={version:1,algorithm:'AES-GCM',kdf:'HKDF-SHA-256',address:account.address,iv:Buffer.alloc(12).toString('base64'),ciphertext:Buffer.alloc(16).toString('base64'),updatedAt:1,...(version===2?{payloadVersion:2}:{})};
 const original=JSON.stringify({blob:JSON.stringify(envelope),revision:3,updatedAt:1,...(version===2?{minPayloadVersion:2}:{})});
 records.set(version===2?upgradedKey:legacyKey,original);
 const before=[...records];
 const normalized=JSON.stringify({...envelope,payloadVersion:2,address:owner});
 const denied=await call(await write(normalized,3));expect(denied.code).toBe(426);expect([...records]).toEqual(before);
 const retained=JSON.stringify({...envelope,payloadVersion:2});
 expect((await call(await write(retained,3))).code).toBe(200);
 expect(JSON.parse(JSON.parse(records.get(upgradedKey)!).blob).address).toBe(account.address);
 expect(JSON.parse(records.get(upgradedKey)!).revision).toBe(4);
 if(version===1)expect(records.get(legacyKey)).toBe(original);
});

async function diagnosticMutation(operation: string) {
  if (operation === "save") return write();
  if (operation === "revoke-one") {
    const authorization = await grant();
    return {action:"revoke-device",address:account.address,authorization,signature:await device.signMessage({message:syncRevokeDeviceMessage(authorization)})};
  }
  const value = {action:"revoke-all",address:account.address,epoch:0,expiresAt:Date.now()+60000};
  return {...value,signature:await account.signMessage({message:syncRevokeAllMessage(service,value.address,value.epoch,value.expiresAt)})};
}
const failureCases = ["save","revoke-one","revoke-all"].flatMap(operation =>
  ["quota-http","quota-2xx","generic","timeout","ambiguous"].map(fault=>({operation,fault})));
it.each(failureCases)("reports only sanitized $operation/$fault storage evidence",async({operation,fault})=>{
  const info=vi.spyOn(console,"info").mockImplementation(()=>{});
  try {
    storageFault=fault;
    const request=await diagnosticMutation(operation);
    expect((await call({},"GET")).code).toBe(200);
    const response=await call(request);
    expect(response.code).toBe(503);
    expect(response.body).toEqual({error:"Sync storage is temporarily unavailable. Your local data is unchanged."});
    const entries=info.mock.calls.map(args=>JSON.parse(String(args[0])));
    const evidence=entries.find(x=>x.event==="sync.storage.failure");
    expect(evidence).toMatchObject({mode:operation,result:fault.startsWith("quota-")?"capacity-quota":"unknown",outcome:"unconfirmed"});
    const logs=JSON.stringify(entries);
    for(const sentinel of [account.address,account.address.toLowerCase(),device.address,request.signature,"PRIVATE_PROVIDER_SENTINEL","chirpy:usersync:","ERR DB capacity quota exceeded"]) expect(logs).not.toContain(sentinel);
    expect(records.size).toBe(0);
  } finally {info.mockRestore();}
});
it.each(["save","revoke-one","revoke-all"].flatMap(operation=>["timeout","quota-2xx"].map(fault=>({operation,fault}))))("keeps committed $operation/$fault unconfirmed until exact readback",async({operation,fault})=>{
  const info=vi.spyOn(console,"info").mockImplementation(()=>{});
  try {
    const request=await diagnosticMutation(operation);storageFault=fault;commitBeforeFailure=true;
    expect((await call(request)).code).toBe(503);
    expect(records.size).toBeGreaterThan(0);
    expect(info.mock.calls.map(args=>JSON.parse(String(args[0]))).find(x=>x.event==="sync.storage.failure")).toMatchObject({mode:operation,outcome:"unconfirmed"});
    storageFault="";commitBeforeFailure=false;
    const read=await call({},"GET");expect(read.code).toBe(200);
    if(operation==="save")expect(read.body).toMatchObject({blob:request.blob,revision:1});
    else if(operation==="revoke-all")expect(read.body.epoch).toBe(1);
    else {expect(read.body.epoch).toBe(0);expect([...records.keys()].some(k=>k.includes(":revoked:"))).toBe(true);}
    expect((await call(request)).code).toBe(operation==="revoke-one"?200:409);
  } finally {info.mockRestore();}
});
