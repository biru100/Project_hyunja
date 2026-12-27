// Read only from an interactive console, without echo, arguments or environment variables.
export async function readPassword(prompt) {
  const input = process.stdin;
  if (!input.isTTY) throw Error('터미널에서 실행해 주세요.');
  input.setRawMode(true);
  input.setEncoding('utf8');
  let value = '';
  try {
    console.log(prompt);
    for await (const chunk of input.iterator({destroyOnReturn:false})) {
      for (const c of chunk) {
        if (c==='\u0003') throw Error('입력을 취소했습니다.');
        if (c==='\r' || c==='\n') return value;
        if (c==='\b' || c==='\x7f') value = [...value].slice(0,-1).join('');
        else if (c>=' ') value += c;
        if (value.length>128) throw Error('비밀번호가 너무 깁니다.');
      }
    }
    throw Error('입력이 중단됐습니다.');
  } finally {
    input.setRawMode(false);
    input.pause();
  }
}
