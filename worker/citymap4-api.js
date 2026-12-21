// citymap4 실거래가 중계 서버 (Cloudflare Worker)
// 공공데이터포털 인증키는 이 파일에 적지 않고, Cloudflare의 비밀 값 DATA_GO_KR_KEY(일반 인증키 Decoding)로 넣습니다.
//   /trade?lawd=41135&ym=202611  아파트 매매 실거래가 (상세)
//   /rent?lawd=41135&ym=202611   아파트 전월세 실거래가
// lawd: 법정동 시군구 코드 5자리(41135 = 성남시 분당구), ym: 계약 연월. 결과는 6시간 동안 저장해 두고 다시 씁니다.
const ALLOW = ['https://www.citymap4.com', 'https://citymap4.com', 'https://jhlim2270.github.io'];
const SRC = {
  trade: 'https://apis.data.go.kr/1613000/RTMSDataSvcAptTradeDev/getRTMSDataSvcAptTradeDev',
  rent: 'https://apis.data.go.kr/1613000/RTMSDataSvcAptRent/getRTMSDataSvcAptRent',
};
const cors = (origin) => ({ 'Access-Control-Allow-Origin': ALLOW.includes(origin) ? origin : ALLOW[0], Vary: 'Origin' });
const tag = (x, n) => { const m = x.match(new RegExp('<' + n + '>([^<]*)</' + n + '>')); return m ? m[1].trim() : ''; };
const num = (s) => { const v = parseFloat(String(s).replace(/,/g, '')); return Number.isNaN(v) ? null : v; };

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url), origin = req.headers.get('Origin') || '';
    if (req.method === 'OPTIONS')
      return new Response(null, { headers: { ...cors(origin), 'Access-Control-Allow-Methods': 'GET', 'Access-Control-Max-Age': '86400' } });
    const json = (o, status = 200, extra = {}) =>
      new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors(origin), ...extra } });

    const kind = url.pathname.replace(/^\/+|\/+$/g, '');
    const lawd = url.searchParams.get('lawd') || '41135', ym = url.searchParams.get('ym') || '';
    if (!SRC[kind]) return json({ error: '주소는 /trade 또는 /rent 입니다. 예: /trade?lawd=41135&ym=202611' }, 404);
    if (!/^\d{5}$/.test(lawd) || !/^\d{6}$/.test(ym)) return json({ error: 'lawd(5자리 숫자)와 ym(예: 202611)을 넣어 주세요' }, 400);
    if (!env.DATA_GO_KR_KEY) return json({ error: 'Cloudflare에 비밀 값 DATA_GO_KR_KEY가 없습니다' }, 500);

    const cache = caches.default, ck = new Request('https://cache.citymap4/' + kind + '/' + lawd + '/' + ym);
    const hit = await cache.match(ck);
    if (hit) { const r = new Response(hit.body, hit); for (const [k, v] of Object.entries(cors(origin))) r.headers.set(k, v); return r; }

    const items = [];
    let total = 0;
    for (let page = 1; page <= 10; page++) {
      const q = SRC[kind] + '?serviceKey=' + encodeURIComponent(env.DATA_GO_KR_KEY) + '&LAWD_CD=' + lawd + '&DEAL_YMD=' + ym + '&numOfRows=1000&pageNo=' + page;
      const res = await fetch(q), txt = await res.text(), code = tag(txt, 'resultCode');
      if (!res.ok || (code && !/^0+$/.test(code)) || (!code && !/<items/.test(txt)))
        return json({ error: '공공데이터포털이 오류를 돌려줬습니다', code, msg: tag(txt, 'resultMsg') || tag(txt, 'returnAuthMsg') || String(res.status) }, 502);
      total = num(tag(txt, 'totalCount')) || 0;
      for (const m of txt.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
        const x = m[1];
        const base = {
          apt: tag(x, 'aptNm'), umd: tag(x, 'umdNm'), jibun: tag(x, 'jibun'),
          area: num(tag(x, 'excluUseAr')), floor: num(tag(x, 'floor')), built: num(tag(x, 'buildYear')),
          date: tag(x, 'dealYear') + '-' + tag(x, 'dealMonth').padStart(2, '0') + '-' + tag(x, 'dealDay').padStart(2, '0'),
        };
        if (kind === 'trade')
          items.push({ ...base, price: num(tag(x, 'dealAmount')), aptDong: tag(x, 'aptDong'), cancelled: !!tag(x, 'cdealType'), via: tag(x, 'dealingGbn') });
        else
          items.push({ ...base, deposit: num(tag(x, 'deposit')), monthly: num(tag(x, 'monthlyRent')), contract: tag(x, 'contractType') });
      }
      if (items.length >= total) break;
    }
    const out = json({ kind, lawd, ym, count: items.length, unit: '만원', items }, 200, { 'Cache-Control': 'public, max-age=21600' });
    ctx.waitUntil(cache.put(ck, out.clone()));
    return out;
  },
};
