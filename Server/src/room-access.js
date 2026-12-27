// A room proof cannot be used to sign in to the operator console.
// Both Node and the host browser derive the same scoped key from the Argon2id tag.
const bytes = hex => Uint8Array.from(hex.match(/../g),byte=>parseInt(byte,16));
async function mac(key,message) {
  const secret = await crypto.subtle.importKey('raw',bytes(key),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const result = await crypto.subtle.sign('HMAC',secret,new TextEncoder().encode(message));
  return Array.from(new Uint8Array(result),byte=>byte.toString(16).padStart(2,'0')).join('');
}

export async function roomVerifier({version,salt,hash}) {
  if (version!==1 || !/^[a-f0-9]{32}$/.test(salt) || !/^[a-f0-9]{64}$/.test(hash)) throw Error('Invalid operator record');
  return {salt,key:await mac(hash,'hyunja:room:v1')};
}

export async function roomProof(record,path,nonce) {
  if (!/^\d{13}-[a-f0-9]{32}$/.test(nonce)) throw Error('Invalid challenge');
  return {nonce,proof:await mac(record.key,path+':'+nonce)};
}
