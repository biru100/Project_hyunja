// A short-lived worker releases the Argon2 memory before the simulation starts.
import {roomVerifier,roomProof} from '/src/room-access.js';
self.onmessage = async ({data:{password,challenge}})=>{
  try {
    const salt = challenge ? challenge.salt : crypto.randomUUID().replaceAll('-','');
    if (!/^[a-f0-9]{32}$/.test(salt)) throw Error();
    const hash = await self.hashwasm.argon2id({
      password,salt:Uint8Array.from(salt.match(/../g),byte=>parseInt(byte,16)),
      parallelism:1,memorySize:65536,iterations:3,hashLength:32,outputType:'hex'
    });
    const record = await roomVerifier({version:1,salt,hash});
    // Only the authenticated owner sets a new verifier during a password change.
    self.postMessage(challenge ? await roomProof(record,'/api/rtc',challenge.nonce) : record);
  } catch { self.postMessage(null); }
};
