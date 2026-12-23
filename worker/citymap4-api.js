// citymap4 실거래가 중계 서버 (Cloudflare Worker)
// 공공데이터포털 인증키는 이 파일에 적지 않고, Cloudflare의 비밀 값 DATA_GO_KR_KEY(일반 인증키 Decoding)로 넣습니다.
//   /trade?lawd=41135&ym=202611  아파트 매매 실거래가 (상세)
//   /rent?lawd=41135&ym=202611   아파트 전월세 실거래가
//   /offi-trade, /offi-rent       오피스텔 매매·전월세
//   /rh-trade, /rh-rent           연립다세대(빌라) 매매·전월세
//   /sh-trade, /sh-rent           단독·다가구 매매·전월세
//   /silv                         아파트 분양권·입주권 전매
//   /bld?sigungu=41135&bjdong=10300&page=1   건축물대장 표제부(건물별 층수·용도·이름), 한 번에 1000건
//   /subway?station=수내           서울시 실시간 지하철 도착정보 (비밀 값 SEOUL_KEY가 있을 때만)
//   /parcel?bbox=127.105,37.375,127.110,37.379  브이월드 연속지적도 필지 경계 (경도·위도 범위, 한 번에 약 2 km 안쪽)
// lawd: 법정동 시군구 코드 5자리(41135 = 성남시 분당구), ym: 계약 연월. 실거래가는 6시간, 지적도는 7일 동안 저장해 두고 다시 씁니다.
// 브이월드 키는 비밀 값 VWORLD_KEY로 넣습니다. 키를 발급받을 때 등록한 주소(www.citymap4.com)로 요청합니다.
const ALLOW = ['https://www.citymap4.com', 'https://citymap4.com', 'https://jhlim2270.github.io'];
const SRC = {
  trade: 'https://apis.data.go.kr/1613000/RTMSDataSvcAptTradeDev/getRTMSDataSvcAptTradeDev',
  rent: 'https://apis.data.go.kr/1613000/RTMSDataSvcAptRent/getRTMSDataSvcAptRent',
  'offi-trade': 'https://apis.data.go.kr/1613000/RTMSDataSvcOffiTrade/getRTMSDataSvcOffiTrade',
  'offi-rent': 'https://apis.data.go.kr/1613000/RTMSDataSvcOffiRent/getRTMSDataSvcOffiRent',
  'rh-trade': 'https://apis.data.go.kr/1613000/RTMSDataSvcRHTrade/getRTMSDataSvcRHTrade',
  'rh-rent': 'https://apis.data.go.kr/1613000/RTMSDataSvcRHRent/getRTMSDataSvcRHRent',
  'sh-trade': 'https://apis.data.go.kr/1613000/RTMSDataSvcSHTrade/getRTMSDataSvcSHTrade',
  'sh-rent': 'https://apis.data.go.kr/1613000/RTMSDataSvcSHRent/getRTMSDataSvcSHRent',
  silv: 'https://apis.data.go.kr/1613000/RTMSDataSvcSilvTrade/getRTMSDataSvcSilvTrade',
};
const isRent = (k) => /rent$/.test(k);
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
    if (kind === 'parcel') return parcel(url, env, ctx, json, origin, req.cf);
    if (kind === 'bld') return bld(url, env, ctx, json, origin);
    if (kind === 'subway') return subway(url, env, json);
    const lawd = url.searchParams.get('lawd') || '41135', ym = url.searchParams.get('ym') || '';
    if (!SRC[kind]) return json({ error: '주소는 ' + Object.keys(SRC).map((k) => '/' + k).join(', ') + ' 중 하나입니다. 예: /trade?lawd=41135&ym=202611' }, 404);
    if (!/^\d{5}$/.test(lawd) || !/^\d{6}$/.test(ym)) return json({ error: 'lawd(5자리 숫자)와 ym(예: 202611)을 넣어 주세요' }, 400);
    if (!env.DATA_GO_KR_KEY) return json({ error: 'Cloudflare에 비밀 값 DATA_GO_KR_KEY가 없습니다' }, 500);

    const cache = caches.default, ck = new Request('https://cache.citymap4/v3/' + kind + '/' + lawd + '/' + ym);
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
          apt: tag(x, 'aptNm') || tag(x, 'offiNm') || tag(x, 'mhouseNm'), umd: tag(x, 'umdNm'), jibun: tag(x, 'jibun'),
          type: tag(x, 'houseType'), land: num(tag(x, 'landAr') || tag(x, 'plottageAr')),
          area: num(tag(x, 'excluUseAr') || tag(x, 'totalFloorAr')), floor: num(tag(x, 'floor')), built: num(tag(x, 'buildYear')),
          date: tag(x, 'dealYear') + '-' + tag(x, 'dealMonth').padStart(2, '0') + '-' + tag(x, 'dealDay').padStart(2, '0'),
          road: tag(x, 'roadNm') || tag(x, 'roadnm'), rbon: tag(x, 'roadNmBonbun') || tag(x, 'roadnmbonbun'),
        };
        if (!isRent(kind))
          items.push({ ...base, price: num(tag(x, 'dealAmount')), aptDong: tag(x, 'aptDong'), cancelled: !!tag(x, 'cdealType'), via: tag(x, 'dealingGbn'), own: tag(x, 'ownershipGbn') });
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

// 브이월드 2D 데이터 API: 연속지적도(LP_PA_CBND_BUBUN)를 경도·위도 범위로 받아 필지 번호, 지번, 경계만 돌려줍니다.
async function parcel(url, env, ctx, json, origin, cf) {
  const req_colo = () => (cf && cf.colo) || '';
  const b = (url.searchParams.get('bbox') || '').split(',').map(Number);
  if (b.length !== 4 || b.some(Number.isNaN) || b[2] <= b[0] || b[3] <= b[1] || b[2] - b[0] > 0.025 || b[3] - b[1] > 0.02)
    return json({ error: 'bbox=최소경도,최소위도,최대경도,최대위도 (가로 0.025도, 세로 0.02도 이내)' }, 400);
  if (!env.VWORLD_KEY) return json({ error: 'Cloudflare에 비밀 값 VWORLD_KEY가 없습니다' }, 500);
  const box = b.map((v) => v.toFixed(5)).join(',');
  const cache = caches.default, ck = new Request('https://cache.citymap4/parcel/' + box);
  const hit = await cache.match(ck);
  if (hit) { const r = new Response(hit.body, hit); for (const [k, v] of Object.entries(cors(origin))) r.headers.set(k, v); return r; }
  const feats = [];
  let lastErr = null;
  for (const domain of ['https://www.citymap4.com', 'www.citymap4.com']) {
    feats.length = 0; lastErr = null;
    for (let page = 1; page <= 10; page++) {
      const q = 'https://api.vworld.kr/req/data?service=data&version=2.0&request=GetFeature&format=json&errorformat=json&size=1000&page=' + page +
        '&data=LP_PA_CBND_BUBUN&geometry=true&attribute=true&crs=EPSG:4326&geomFilter=BOX(' + box + ')&key=' + encodeURIComponent(env.VWORLD_KEY) + '&domain=' + encodeURIComponent(domain);
      let j, res, txt = '';
      try { res = await fetch(q, { headers: { Referer: 'https://www.citymap4.com/' } }); txt = await res.text(); j = JSON.parse(txt); }
      catch (e) { lastErr = { msg: '브이월드 응답을 읽지 못했습니다', detail: e && e.message, status: res && res.status, body: txt.slice(0, 300) }; break; }
      const r = j && j.response;
      if (!r || r.status === 'ERROR') { lastErr = { code: r && r.error && r.error.code, msg: r && r.error && r.error.text }; break; }
      if (r.status === 'NOT_FOUND') break;
      for (const f of (r.result && r.result.featureCollection && r.result.featureCollection.features) || [])
        feats.push({ pnu: f.properties.pnu, jibun: f.properties.jibun, addr: f.properties.addr, geom: f.geometry });
      const total = +(r.page && r.page.total) || 1;
      if (page >= total) break;
    }
    if (!lastErr) break;
  }
  if (lastErr) return json({ error: '브이월드가 오류를 돌려줬습니다', ...lastErr, colo: req_colo(url) }, 502);
  const out = json({ bbox: box, count: feats.length, features: feats }, 200, { 'Cache-Control': 'public, max-age=604800' });
  ctx.waitUntil(cache.put(ck, out.clone()));
  return out;
}


// 건축HUB 건축물대장 표제부: 법정동 하나의 건물을 1000건씩 돌려줍니다. 30일 동안 저장해 두고 다시 씁니다.
async function bld(url, env, ctx, json, origin) {
  const sg = url.searchParams.get('sigungu') || '41135', bj = url.searchParams.get('bjdong') || '', page = +(url.searchParams.get('page') || 1);
  if (!/^\d{5}$/.test(sg) || !/^\d{5}$/.test(bj) || !(page >= 1 && page <= 50)) return json({ error: 'sigungu(5자리), bjdong(5자리), page(1~50)를 넣어 주세요' }, 400);
  if (!env.DATA_GO_KR_KEY) return json({ error: 'Cloudflare에 비밀 값 DATA_GO_KR_KEY가 없습니다' }, 500);
  const cache = caches.default, ck = new Request('https://cache.citymap4/bld1/' + sg + '/' + bj + '/' + page);
  const hit = await cache.match(ck);
  if (hit) { const r = new Response(hit.body, hit); for (const [k, v] of Object.entries(cors(origin))) r.headers.set(k, v); return r; }
  const q = 'https://apis.data.go.kr/1613000/BldRgstHubService/getBrTitleInfo?serviceKey=' + encodeURIComponent(env.DATA_GO_KR_KEY) +
    '&sigunguCd=' + sg + '&bjdongCd=' + bj + '&numOfRows=1000&pageNo=' + page;
  const res = await fetch(q), txt = await res.text(), code = tag(txt, 'resultCode');
  if (!res.ok || (code && !/^0+$/.test(code)) || (!code && !/<items/.test(txt)))
    return json({ error: '공공데이터포털이 오류를 돌려줬습니다', code, msg: tag(txt, 'resultMsg') || tag(txt, 'returnAuthMsg') || String(res.status) }, 502);
  const items = [];
  for (const m of txt.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const x = m[1];
    items.push({ plat: tag(x, 'platGbCd'), bun: tag(x, 'bun'), ji: tag(x, 'ji'), name: tag(x, 'bldNm'), dong: tag(x, 'dongNm'),
      main: tag(x, 'mainAtchGbCdNm'), purps: tag(x, 'mainPurpsCdNm'), etc: tag(x, 'etcPurps'), grnd: num(tag(x, 'grndFlrCnt')), ugrnd: num(tag(x, 'ugrndFlrCnt')),
      heit: num(tag(x, 'heit')), area: num(tag(x, 'archArea')), hhld: num(tag(x, 'hhldCnt')), ho: num(tag(x, 'hoCnt')), use: tag(x, 'useAprDay'), road: tag(x, 'newPlatPlc') });
  }
  const out = json({ sigungu: sg, bjdong: bj, page, total: num(tag(txt, 'totalCount')) || 0, count: items.length, items }, 200, { 'Cache-Control': 'public, max-age=2592000' });
  ctx.waitUntil(cache.put(ck, out.clone()));
  return out;
}

// 역 실시간 도착: 서울 열린데이터광장 실시간 지하철 인증키를 비밀 값 SEOUL_KEY로 넣으면 켜집니다. 저장하지 않고 그대로 전달합니다.
async function subway(url, env, json) {
  const st = (url.searchParams.get('station') || '').trim();
  if (!st || st.length > 20) return json({ error: 'station(역 이름)을 넣어 주세요. 예: /subway?station=수내' }, 400);
  if (!env.SEOUL_KEY) return json({ error: 'Cloudflare에 비밀 값 SEOUL_KEY가 없습니다' }, 503);
  let j;
  try {
    const r = await fetch('http://swopenAPI.seoul.go.kr/api/subway/' + encodeURIComponent(env.SEOUL_KEY) + '/json/realtimeStationArrival/0/20/' + encodeURIComponent(st));
    j = await r.json();
  } catch (e) { return json({ error: '서울시 서버 응답을 읽지 못했습니다' }, 502); }
  return json(j, 200, { 'Cache-Control': 'no-store' });
}
