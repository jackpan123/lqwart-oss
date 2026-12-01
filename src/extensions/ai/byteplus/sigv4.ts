/**
 * 火山引擎 / BytePlus 签名 v4(HMAC-SHA256)—— Vision(cv.*)与
 * VOD(vod.*)OpenAPI 的鉴权,与 ModelArk 的 Bearer API Key 是两套凭据。
 *
 * 算法按火山引擎公开签名机制实现(2026-10-16;OmniHuman 官方文档
 * docs.byteplus.com/en/docs/byteplus-vision/BytePlus_OmniHuman-1_API_Document-BP
 * 的 Authorization 形为
 *   HMAC-SHA256 Credential={AK}/{ShortDate}/{Region}/{Service}/request,
 *     SignedHeaders={…}, Signature={…}
 * 与火山引擎网关签名(v4 衍生)一致):
 *
 *   CanonicalRequest  = Method \n URI \n CanonicalQuery \n CanonicalHeaders
 *                       \n SignedHeaders \n Hex(SHA256(payload))
 *   StringToSign      = HMAC-SHA256 \n X-Date \n Scope \n Hex(SHA256(CR))
 *   kSigning          = HMAC(HMAC(HMAC(HMAC(SK, ShortDate), Region), Service),
 *                       "request")
 *   Signature         = Hex(HMAC(kSigning, StringToSign))
 *
 * 签名头:content-type;host;x-content-sha256;x-date(字典序)。
 * host 不进实际请求头(fetch 禁发 host),仅参与签名 —— 与网关重建一致。
 */
import { createHash, createHmac } from 'node:crypto';

export interface VolcCredentials {
  accessKey: string;
  secretKey: string;
}

export interface VolcSignedRequest {
  method: 'GET' | 'POST';
  host: string;
  /** 签名区,如 cn-north-1(国内)/ ap-southeast-1(BytePlus 国际)。 */
  region: string;
  /** 服务名:Vision = 'cv',VOD = 'vod'。 */
  service: string;
  /** 默认 '/'。 */
  path?: string;
  /** Action/Version 等公共参数走 query(火山 OpenAPI 惯例)。 */
  query: Record<string, string>;
  /** 已序列化请求体(JSON 串或 form 串);GET 省略。 */
  body?: string;
  contentType?: string;
}

const sha256Hex = (data: string): string =>
  createHash('sha256').update(data, 'utf8').digest('hex');

const hmacSha256 = (key: Buffer | string, data: string): Buffer =>
  createHmac('sha256', key).update(data, 'utf8').digest();

/** RFC3986 百分号编码(encodeURIComponent 漏网的 ! ' ( ) * 也编)。 */
const uriEncode = (value: string): string =>
  encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );

export async function volcSignedFetch(
  request: VolcSignedRequest,
  credentials: VolcCredentials,
  signal?: AbortSignal
): Promise<Response> {
  const xDate = new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
  const shortDate = xDate.slice(0, 8);
  const path = request.path ?? '/';
  const body = request.method === 'GET' ? '' : (request.body ?? '');
  const payloadHash = sha256Hex(body);

  const canonicalQuery = Object.entries(request.query)
    .map(([k, v]) => `${uriEncode(k)}=${uriEncode(v)}`)
    .sort()
    .join('&');

  const signed: Record<string, string> = {
    'content-type': request.contentType ?? 'application/json',
    host: request.host,
    'x-content-sha256': payloadHash,
    'x-date': xDate,
  };
  const signedKeys = Object.keys(signed).sort();
  const canonicalHeaders = signedKeys
    .map((k) => `${k}:${signed[k].trim()}\n`)
    .join('');
  const signedHeaders = signedKeys.join(';');

  const canonicalRequest = [
    request.method,
    path,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const scope = `${shortDate}/${request.region}/${request.service}/request`;
  const stringToSign = [
    'HMAC-SHA256',
    xDate,
    scope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(credentials.secretKey, shortDate);
  const kRegion = hmacSha256(kDate, request.region);
  const kService = hmacSha256(kRegion, request.service);
  const kSigning = hmacSha256(kService, 'request');
  const signature = createHmac('sha256', kSigning)
    .update(stringToSign, 'utf8')
    .digest('hex');

  const query = Object.entries(request.query)
    .map(([k, v]) => `${uriEncode(k)}=${uriEncode(v)}`)
    .join('&');

  return fetch(`https://${request.host}${path}?${query}`, {
    method: request.method,
    headers: {
      'content-type': signed['content-type'],
      'x-content-sha256': payloadHash,
      'x-date': xDate,
      authorization:
        `HMAC-SHA256 Credential=${credentials.accessKey}/${scope}, ` +
        `SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
    body: request.method === 'GET' ? undefined : body,
    signal,
  });
}
