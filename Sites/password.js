export function derive(password,challenge) {
  return new Promise((resolve,reject)=>{
    if (!password || new TextEncoder().encode(password).length>128)
      return reject(Error('비밀번호를 확인해 주세요.'));
    const worker = new Worker('/password-worker.js',{type:'module'});
    const timer = setTimeout(()=>finish(),20000);
    function finish(value) {
      clearTimeout(timer);
      worker.terminate();
      if (value) resolve(value);
      else reject(Error('이 기기에서 비밀번호를 확인하지 못했습니다. 브라우저를 업데이트해 주세요.'));
    }
    worker.onerror = ()=>finish();
    worker.onmessage = ({data})=>finish(data);
    worker.postMessage({password,challenge});
  });
}
